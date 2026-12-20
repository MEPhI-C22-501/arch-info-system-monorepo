import copy
from uuid import uuid4
from server import storage as db
from server.change_management import projection
from server.auth import DEMO_PORTFOLIO as PORT, DEMO_PROJECT as PID
from server.seed import stable
from test_application import call,activate,VID,draft


def test_change_command_reuses_draft_preserves_baseline_and_confirmations(client):
    old=activate(client)
    a=call(client,'POST',f'projects/{PID}/changes',{})
    b=call(client,'POST',f'projects/{PID}/changes',{})
    assert a['id']==b['id'] and a['status']=='DRAFT'
    assert a['allocations'][0]['status']=='CONFIRMED'
    assert a['items'][0]['id']!=old['items'][0]['id']
    assert a['items'][0]['logicalItemId']==old['items'][0]['logicalItemId']
    assert call(client,'GET',f'versions/{VID}')==old
    diff=call(client,'GET',f'projects/{PID}/changes')
    assert diff['diff']['works']==[] and diff['diff']['assignmentsAdded']==[]
    call(client,'POST',f'versions/{a["id"]}/discard',{},revision=a['revision'])
    assert call(client,'GET',f'workspace?projectId={PID}')['versionId']==VID
    again=call(client,'POST',f'projects/{PID}/changes',{})
    assert again['versionNumber']==3


def test_person_projection_aggregates_days_and_preserves_task_ids(client):
    v=call(client,'GET',f'versions/{VID}')
    d=v['demands'][0];d['hours']=40;d['periodEnd']='2026-10-09'
    item=next(i for i in v['items'] if i['id']==d['planItemId']);item['finish']='2026-10-09';item['plannedHours']=40
    v['allocations']=[dict(id=str(uuid4()),demandId=d['id'],employeeId=e,date=day,hours=h,status='CONFIRMED') for e,day,h in [('employees/demo-1','2026-10-05',8),('employees/demo-1','2026-10-06',8),('employees/demo-1','2026-10-07',8),('employees/demo-2','2026-10-08',8),('employees/demo-2','2026-10-09',8)]]
    with db.engine.begin() as c:
        doc,bindings,counts=projection(c,v,PORT)
        tasks=doc['epics'][0]['tasks'];assert len(tasks)==2
        assert sorted(t['plannedHours']for t in tasks)==[16,24]
        for b in bindings:db.put(c,'task_binding',b,PORT,PID)
        doc2,_,_=projection(c,v,PORT);assert doc==doc2
        assert len({t['externalId']for t in tasks})==2


def test_replacement_retains_actual_and_transfers_only_remaining(client):
    v=call(client,'GET',f'versions/{VID}');v['items'][-2]['plannedHours']=16
    v['demands'][0]['hours']=16;v['allocations'][0].update(hours=16,status='CONFIRMED')
    with db.engine.begin() as c:
        doc,bindings,_=projection(c,v,PORT)
        for b in bindings:db.put(c,'task_binding',b,PORT,PID)
        external=doc['epics'][0]['tasks'][0]['externalId']
        db.put(c,'task',dict(id='real',logicalItemId=external,projectionId=external,actualHours=6,isDeleted=False),PORT,PID)
        v['allocations'][0]['employeeId']='employees/demo-2'
        changed,_,_=projection(c,v,PORT)
        task=changed['epics'][0]['tasks'][0]
        assert task['externalId']!=external and task['plannedHours']==10
        assert db.find(c,'task','real')['data']['actualHours']==6


def test_changes_scope_and_revision_guard(client):
    activate(client)
    call(client,'POST',f'projects/{PID}/changes',{},role='R-05',expected=403)
    v=call(client,'POST',f'projects/{PID}/changes',{})
    call(client,'POST',f'versions/{v["id"]}/discard',{},revision=v['revision']+1,expected=412)


def test_annual_scope_capacity_not_multiplied_and_initiative(client):
    call(client,'GET','annual-plan?year=2026',role='R-05',expected=403)
    a=call(client,'GET','annual-plan?year=2026',role='R-01')
    assert len(a['months'])==12
    assert sum(m['capacity']for m in a['months'])==76
    assert all(m['actual'] is None for m in a['months'])
    b=dict(portfolioId=PORT,code='ANNUAL-1',name='Годовая инициатива',managerSubject='demo-R-03',start='2027-01-11',finish='2027-03-31',roleCode='developer',gradeCode='middle',hours=40,priority=2)
    result=call(client,'POST','annual-plan/initiatives',b,role='R-01',expected=201)
    p=call(client,'GET','projects/'+result['projectId'])
    assert p['status']=='DRAFT'
    year=call(client,'GET','annual-plan?year=2027',role='R-01')
    assert year['projects'][0]['planned']==40
    assert round(sum(m['planned']for m in year['months']),2)==40


def test_legacy_task_identity_is_preserved_before_first_fact_poll(client):
    v=call(client,'GET',f'versions/{VID}')
    v['allocations'][0]['status']='CONFIRMED'
    with db.engine.begin() as c:
        db.put(c,'publication',dict(id=str(uuid4()),plan=v,status='SUCCEEDED'),PORT,PID)
        doc,bindings,_=projection(c,v,PORT)
    assert doc['epics'][0]['tasks'][0]['externalId']==v['items'][-2]['logicalItemId']
    assert bindings[0]['employeeId']==v['allocations'][0]['employeeId']


def test_three_people_and_cancelled_assignment_do_not_duplicate_tasks(client):
    v=call(client,'GET',f'versions/{VID}');d=v['demands'][0]
    v['allocations']=[dict(id=str(uuid4()),demandId=d['id'],employeeId=e,date='2026-10-05',hours=h,status='CONFIRMED') for e,h in [('employees/demo-1',16),('employees/demo-2',12),('employees/demo-3',8)]]
    v['allocations'].append(dict(v['allocations'][0],id=str(uuid4()),hours=100,status='CANCELLED'))
    with db.engine.begin() as c:
        doc,_,_=projection(c,v,PORT)
    assert sorted(t['plannedHours'] for t in doc['epics'][0]['tasks'])==[8,12,16]


def test_demand_change_invalidates_only_related_confirmations(client):
    activate(client)
    v=call(client,'POST',f'projects/{PID}/changes',{})
    data=draft(v);data['demands'][0]['hours']=7
    saved=call(client,'PUT',f'versions/{v["id"]}/draft',data,revision=v['revision'])
    assert saved['allocations'][0]['status']=='PROPOSED'


def test_standalone_feature_keeps_its_assignment_and_stable_tracker_parent(client):
    version = call(client, 'GET', f'versions/{VID}')
    feature = next(i for i in version['items'] if i['type'] == 'FEATURE')
    feature['parentItemId'] = None
    version['items'] = [feature]
    with db.engine.connect() as c:
        doc, bindings, _ = projection(c, version, PORT)
        epic, = doc['epics']
        task, = epic['tasks']
        assert epic['title'] == 'Работы без эпика'
        assert task['title'] == feature['name'] and task['assigneeId']
        assert task['plannedHours'] == version['allocations'][0]['hours']
        assert bindings[0]['logicalItemId'] == feature['logicalItemId']
        version['versionNumber'] += 1
        later, _, _ = projection(c, version, PORT)
        assert later['epics'] == doc['epics']
        assert feature['parentItemId'] is None


def test_parent_and_milestone_assignments_keep_own_hours_and_employees(client):
    v = call(client, 'GET', f'versions/{VID}')
    data = draft(v)
    stage = dict(data['items'][0], id=str(uuid4()), logicalItemId=str(uuid4()), type='STAGE',
                 name='Stage', parentItemId=stable('release'))
    data['items'].append(stage)
    for item in data['items']:
        if item['type'] == 'FEATURE':
            continue
        demand = dict(data['demands'][0], id=str(uuid4()), planItemId=item['id'],
                      periodStart=item['start'], periodEnd=item['finish'], hours=1)
        data['demands'].append(demand)
        data['allocations'].append(dict(data['allocations'][0], id=str(uuid4()), demandId=demand['id'],
                                        date=item['start'], employeeId='employees/demo-2', hours=1))
    saved = call(client, 'PUT', f'versions/{VID}/draft', data, revision=v['revision'])
    assert {i['type']: i['plannedHours'] for i in saved['items']} == {
        'RELEASE': 10, 'STAGE': 1, 'EPIC': 7, 'FEATURE': 6, 'MILESTONE': 1}
    assert call(client, 'GET', f'versions/{VID}/hour-budget')['plannedHours'] == 10
    activate(client)
    with db.engine.connect() as c:
        doc = db.all_rows(c, 'publication', project=PID)[0]['data']['trackerDocument']
    tasks = [task for epic in doc['epics'] for task in epic['tasks']]
    assert len(tasks) == 5 and sum(task['plannedHours'] for task in tasks) == 10
    epic = next(e for e in doc['epics'] if e['externalId'] == stable('logical-epic'))
    assert epic['assigneeId'] != next(t['assigneeId'] for t in tasks if t['title'] == 'Интерфейс')
    milestone = next(t for t in tasks if t['title'] == 'Приёмка')
    assert milestone['startDate'] == milestone['dueDate'] == '2026-10-09'


def test_tracker_project_keeps_project_name_across_plan_versions(client):
    project = call(client, 'GET', f'projects/{PID}')
    first = activate(client)
    second = call(client, 'POST', f'projects/{PID}/changes', {})
    assert first['name'] != second['name'] and first['name'] != project['name']
    with db.engine.connect() as c:
        publication = db.all_rows(c, 'publication', project=PID)[0]['data']
        assert publication['plan']['name'] == first['name']
        assert publication['trackerDocument']['title'] == project['name']
        document, _, _ = projection(c, second, PORT)
        assert document['title'] == project['name']
        assert document['version'] == second['versionNumber']


def test_outage_and_worker_restart_retries_frozen_document(client,monkeypatch):
    import httpx
    from server import worker
    activate(client)
    observed=[]
    def unavailable(pub):
        observed.append(copy.deepcopy(pub['trackerDocument']))
        raise httpx.ConnectError('isolated outage')
    monkeypatch.setattr(worker,'deliver',unavailable)
    worker.tick()
    with db.engine.begin() as c:
        row=db.all_rows(c,'publication',project=PID)[0];pub=row['data']
        assert pub['status']=='PENDING' and pub['attempts']==1
        pub['nextAttempt']=0;db.put(c,'publication',pub,PORT,PID)
    def recovered(pub):
        observed.append(copy.deepcopy(pub['trackerDocument']))
        return {'status':'applied','version':pub['plan']['versionNumber']}
    monkeypatch.setattr(worker,'deliver',recovered)
    worker.tick();worker.tick()
    with db.engine.connect() as c:stored=db.all_rows(c,'publication',project=PID)[0]['data']
    assert stored['status']=='SUCCEEDED' and stored['attempts']==2 and stored['deliveredAt']
    assert len(observed)==2 and observed[0]==observed[1]


def test_multi_person_replacement_keeps_unchanged_colleague_estimates(client):
    v=call(client,'GET',f'versions/{VID}');d=v['demands'][0]
    v['allocations']=[dict(id=str(uuid4()),demandId=d['id'],employeeId=e,date='2026-10-05',hours=h,status='CONFIRMED') for e,h in [('employees/demo-1',16),('employees/demo-2',16),('employees/demo-3',8)]]
    with db.engine.begin() as c:
        doc,bindings,_=projection(c,v,PORT)
        for b in bindings:db.put(c,'task_binding',b,PORT,PID)
        old=next(b['externalId'] for b in bindings if b['employeeId']=='employees/demo-1')
        db.put(c,'task',dict(id='actual',logicalItemId=old,actualHours=8,isDeleted=False),PORT,PID)
        db.put(c,'publication',dict(id=str(uuid4()),plan=copy.deepcopy(v),trackerDocument=doc),PORT,PID)
        v['versionNumber']=2;v['allocations'][0]['employeeId']='employees/demo-4'
        changed,relations,_=projection(c,v,PORT)
        byid={b['externalId']:b['employeeId'] for b in relations}
        values={byid[t['externalId']]:t['plannedHours'] for t in changed['epics'][0]['tasks']}
        assert values=={'employees/demo-2':16,'employees/demo-3':8,'employees/demo-4':8}
        for b in relations:db.put(c,'task_binding',b,PORT,PID)
        db.put(c,'publication',dict(id=str(uuid4()),plan=copy.deepcopy(v),trackerDocument=changed),PORT,PID)
        again,_,_=projection(c,v,PORT)
        assert again==changed


def test_scoped_project_manager_can_cancel_work_in_change_draft(client):
    activate(client)
    v=call(client,'POST',f'projects/{PID}/changes',{},role='R-03')
    body=draft(v);removed=body['demands'][0]['planItemId']
    body['items']=[i for i in body['items'] if i['id']!=removed]
    body['demands']=[];body['allocations']=[]
    saved=call(client,'PUT',f'versions/{v["id"]}/draft',body,role='R-03',revision=v['revision'])
    assert saved['status']=='DRAFT' and saved['allocations']==[]
    assert len(call(client,'GET',f'versions/{VID}')['allocations'])==1
