"""Frozen per-person projections and versioned change commands."""
import copy
import os
from collections import defaultdict
from decimal import Decimal
from datetime import datetime, timezone
from uuid import NAMESPACE_URL,uuid5
from fastapi import Request
from . import storage as db
from .auth import actor
from .domain import fail


def current_execution(c, project, version=None):
    active = project.get('activePlanVersionId')
    if project['status'] == 'ARCHIVED' or not active:
        return None
    if version and version['id'] != active and (
        version.get('baseVersionId') != active or version['status'] not in ('DRAFT', 'ON_REVIEW', 'APPROVED')
    ):
        return None
    poll = db.find(c, 'tracker_poll', project['id'])
    return poll['data'].get('execution', []) if poll else None


def signature(v,x):
    d=next(d for d in v['demands'] if d['id']==x['demandId'])
    i=next(i for i in v['items'] if i['id']==d['planItemId'])
    return (i['logicalItemId'],d['roleCode'],d['gradeCode'],d['periodStart'],d['periodEnd'],x['employeeId'],x['date'],x['hours'])


def preserve_confirmations(base,v):
    valid={signature(base,x) for x in base['allocations'] if x['status']=='CONFIRMED'}
    for x in v['allocations']:
        if x['status']!='CANCELLED' and signature(v,x) in valid:x['status']='CONFIRMED'


def version_diff(base,v):
    old={x['logicalItemId']:x for x in (base or {}).get('items',[])};new={x['logicalItemId']:x for x in v['items']}
    works=[]
    for key in sorted(old.keys()|new.keys()):
        a,b=old.get(key),new.get(key)
        fields=[k for k in ['name','description','type','start','finish','plannedHours'] if a and b and a.get(k)!=b.get(k)]
        if not a or not b or fields:works.append(dict(logicalItemId=key,name=(b or a)['name'],operation='ADD' if not a else 'RETIRE' if not b else 'UPDATE',fields=fields,before=a,after=b))
    def sigs(plan):return {signature(plan,x) for x in plan['allocations'] if x['status']!='CANCELLED'} if plan else set()
    oa,na=sigs(base),sigs(v)
    return dict(works=works,assignmentsAdded=[list(x) for x in na-oa],assignmentsRemoved=[list(x) for x in oa-na],
                finishBefore=max((x['finish'] for x in old.values()),default=None),finishAfter=max((x['finish'] for x in new.values()),default=None))


def tracker_groups(plan):
    """Keep parent allocations separate from their children's work."""
    items = {item['id']: item for item in plan['items']}
    assigned = {x['demandId'] for x in plan['allocations'] if x['status'] != 'CANCELLED'}
    allocated = {d['planItemId'] for d in plan['demands'] if d['id'] in assigned}
    groups = defaultdict(list)
    for work in items.values():
        if work['type'] != 'FEATURE' and work['id'] not in allocated:
            continue
        parent = work if work['type'] == 'EPIC' else items.get(work['parentItemId'])
        while parent and parent['type'] != 'EPIC':
            parent = items.get(parent['parentItemId'])
        groups[parent['id'] if parent else None].append(work)
    for item in items.values():
        if item['type'] == 'EPIC':
            yield item, groups[item['id']]
    if groups[None]:
        works = groups[None]
        yield dict(logicalItemId=str(uuid5(NAMESPACE_URL, plan['projectId'] + '/ungrouped-features')),
                   name='Работы без эпика', start=min(w['start'] for w in works),
                   finish=max(w['finish'] for w in works)), works


def projection(c,v,portfolio):
    pid=v['projectId'];demands={d['id']:d for d in v['demands']};people={r['id']:r['data'] for r in db.all_rows(c,'employee')}
    facts={r['data'].get('projectionId',r['data']['logicalItemId']):r['data'] for r in db.all_rows(c,'task',project=pid) if not r['data'].get('isDeleted')}
    pubs=sorted([r['data'] for r in db.all_rows(c,'publication',project=pid)],key=lambda p:p['plan']['versionNumber'])
    bindings={r['id']:r['data'] for r in db.all_rows(c,'task_binding',project=pid)}
    # Adopt old logical external ID for its original employee; never reassign their actuals.
    for pub in pubs:
        for item in pub['plan']['items']:
            logical=item['logicalItemId']
            if item['type']!='FEATURE' or pub.get('trackerDocument'):continue
            employees={a['employeeId'] for a in pub['plan']['allocations'] if a['status']=='CONFIRMED' and any(d['id']==a['demandId'] and d['planItemId']==item['id'] for d in pub['plan']['demands'])}
            if len(employees)==1:
                employee=next(iter(employees));key=str(uuid5(NAMESPACE_URL,pid+'/'+logical+'/'+employee))
                bindings.setdefault(key,dict(id=key,logicalItemId=logical,employeeId=employee,externalId=logical))
    # Replacement must use a recent authoritative TT snapshot, not an old cached total.
    current_pairs={(i['logicalItemId'],x['employeeId']) for x in v['allocations'] if x['status']!='CANCELLED' for i in v['items'] if any(d['id']==x['demandId'] and d['planItemId']==i['id'] for d in v['demands'])}
    replaced=any((b['logicalItemId'],b['employeeId']) not in current_pairs for b in bindings.values())
    if replaced and pubs and os.getenv('AUTH_MODE','oidc')!='demo':
        poll=db.find(c,'tracker_poll',pid)
        fresh=poll and (datetime.now(timezone.utc)-datetime.fromisoformat(poll['data']['readAt'].replace('Z','+00:00'))).total_seconds()<=120
        if not fresh:fail(409,'Перед заменой исполнителя дождитесь свежего факта Task Tracker (не старше 2 минут)')
    from .hour_budget import direct_hours
    own_hours = direct_hours(v)
    parents = {item['parentItemId'] for item in v['items']}
    epics=[];relations=[]
    for epic, works in tracker_groups(v):
        tasks=[]
        epic_owners = set()
        for work in works:
            grouped=defaultdict(list)
            for x in v['allocations']:
                if x['status']!='CANCELLED' and demands[x['demandId']]['planItemId']==work['id']:grouped[x['employeeId']].append(x)
            if not grouped:
                estimate = float(own_hours[work['id']]) if work['id'] in parents else work['plannedHours']
                tasks.append(dict(externalId=work['logicalItemId'],title=work['name'],startDate=work['start'],dueDate=work['finish'],plannedHours=estimate));continue
            removed=sum((Decimal(str(facts.get(b['externalId'],{}).get('actualHours',0))) for b in bindings.values() if b['logicalItemId']==work['logicalItemId'] and b['employeeId'] not in grouped),Decimal(0))
            assigned=sum((Decimal(str(x['hours'])) for rows in grouped.values() for x in rows),Decimal(0))
            amounts={e:sum((Decimal(str(x['hours'])) for x in rows),Decimal(0)) for e,rows in grouped.items()}
            offsets={e:min(amounts[e],Decimal(str(bindings.get(str(uuid5(NAMESPACE_URL,pid+'/'+work['logicalItemId']+'/'+e)),{}).get('absorbedActualHours',0)))) for e in grouped}
            previous_amounts=defaultdict(Decimal)
            if pubs:
                before=pubs[-1]['plan'];work_demands={d['id'] for d in before['demands'] if any(i['id']==d['planItemId'] and i['logicalItemId']==work['logicalItemId'] for i in before['items'])}
                for x in before['allocations']:
                    if x['status']!='CANCELLED' and x['demandId'] in work_demands:previous_amounts[x['employeeId']]+=Decimal(str(x['hours']))
            target=min(assigned,removed);carried=sum(offsets.values(),Decimal(0))
            if carried>target:
                offsets={e:(offsets[e]*target/carried).quantize(Decimal('.01')) for e in offsets}
            left=max(Decimal(0),target-sum(offsets.values(),Decimal(0)))
            # Charge consumed work to replacement/increased slots first. Unchanged colleagues keep their estimates.
            for weights in [{e:max(Decimal(0),amounts[e]-previous_amounts[e]) for e in grouped},{e:offsets[e] for e in grouped},amounts]:
                available={e:min(w,amounts[e]-offsets[e]) for e,w in weights.items() if w>0 and amounts[e]>offsets[e]}
                total=sum(available.values(),Decimal(0));take=min(left,total);used=Decimal(0)
                for index,(e,capacity) in enumerate(available.items()):
                    share=(take*capacity/total).quantize(Decimal('.01')) if total else Decimal(0)
                    if index==len(available)-1:share=take-used
                    offsets[e]+=share;used+=share
                left-=used
                if left<=0:break
            for index,(employee,rows) in enumerate(sorted(grouped.items())):
                key=str(uuid5(NAMESPACE_URL,pid+'/'+work['logicalItemId']+'/'+employee))
                binding=dict(bindings.get(key) or dict(id=key,logicalItemId=work['logicalItemId'],employeeId=employee,externalId=key),projectId=pid,workName=work['name']);relations.append(binding)
                subject=people.get(employee,{}).get('accountSubject')
                if not subject and os.getenv('AUTH_MODE')=='demo' and employee.startswith('employees/demo-'):
                    subject=str(uuid5(NAMESPACE_URL,employee))
                if not subject:fail(422,'У исполнителя '+employee+' нет учётной записи Task Tracker')
                if work['type'] == 'EPIC':
                    epic_owners.add(subject)
                binding['absorbedActualHours']=float(offsets[employee])
                share=amounts[employee]-offsets[employee]
                task=dict(externalId=binding['externalId'],title=work['name'],startDate=min(x['date'] for x in rows),dueDate=max(x['date'] for x in rows),plannedHours=float(share),assigneeId=subject)
                if 'description' in work:task['description']=work['description']
                if len(grouped)>1:task['title']+=' — '+people.get(employee,{}).get('displayName',employee)
                tasks.append(task)
        container = dict(externalId=epic['logicalItemId'],title=epic['name'],startDate=epic['start'],dueDate=epic['finish'],tasks=tasks)
        if len(epic_owners) == 1:
            container['assigneeId'] = next(iter(epic_owners))
        epics.append(container)
    project_name = db.find(c, 'project', pid)['data']['name']
    document=dict(version=v['versionNumber'],title=project_name,startDate=v['horizonStart'],dueDate=v['horizonEnd'],epics=epics)
    prior={}
    if pubs:
        from .worker import tt_payload
        p=pubs[-1];previous=p.get('trackerDocument') or tt_payload(p['plan'])
        prior={t['externalId']:{**t,**p.get('trackerBindings',{}).get(t['externalId'],{})} for e in previous['epics'] for t in e['tasks']}
    current={t['externalId']:t for e in epics for t in e['tasks']}
    counts=dict(created=len(current.keys()-prior.keys()),updated=sum(current[k]!=prior[k] for k in current.keys()&prior.keys()),retired=len(prior.keys()-current.keys()),unchanged=sum(current[k]==prior[k] for k in current.keys()&prior.keys()))
    return document,relations,counts


def install(app,command_tx):
    from .app import allowed,get,changed,read_json,version,project
    @app.get('/api/v1/projects/{projectId}/changes')
    def changes(req:Request):
        a=actor(req);allowed(a,['R-01','R-02','R-03'])
        with db.engine.begin() as c:
            p=project(c,req.path_params['projectId'],a);versions=sorted([r['data'] for r in db.all_rows(c,'plan',project=p['id'])],key=lambda v:v['versionNumber'])
            base=next((v for v in versions if v['id']==p.get('activePlanVersionId')),None);draft=next((v for v in reversed(versions) if v['status']=='DRAFT'),None)
            result=dict(activeVersion=base and base['versionNumber'],draftId=draft and draft['id'],versions=[{k:v.get(k) for k in ['id','versionNumber','status','name','baseVersionId']} for v in versions],diff=version_diff(base,draft) if draft else None)
            if draft or base:
                try:_,_,result['synchronization']=projection(c,draft or base,p['portfolioId'])
                except Exception as e:
                    if getattr(e,'status_code',0) not in (409,422):raise
                    result['synchronizationError']=str(e.detail)
            result['history']=[dict(action=r['action'],at=r['occurred_at'],subject=r['subject']) for r in c.execute(db.audit.select().where(db.audit.c.project_id==p['id']).order_by(db.audit.c.occurred_at)).mappings()][-40:]
            return result
    @app.post('/api/v1/projects/{projectId}/changes')
    async def open_changes(req:Request):
        a=actor(req);allowed(a,['R-02','R-03']);b=await read_json(req)
        with command_tx(req,a,b) as(c,cached,complete):
            if cached:return cached
            p=project(c,req.path_params['projectId'],a)
            if p['status']=='ARCHIVED' or not p.get('activePlanVersionId'):fail(409,'Нужен действующий план')
            existing=next((r['data'] for r in db.all_rows(c,'plan',project=p['id']) if r['data']['status']=='DRAFT'),None)
            if existing:return complete(existing,p['portfolioId'],p['id'])
            base=version(c,p['activePlanVersionId'],a);v=copy.deepcopy(base)
            ids={x['id']:db.uid() for x in v['items']};dem={x['id']:db.uid() for x in v['demands']}
            for x in v['items']:x.update(id=ids[x['id']],parentItemId=ids.get(x['parentItemId']))
            for x in v['demands']:x.update(id=dem[x['id']],planItemId=ids[x['planItemId']])
            for x in v['allocations']:x.update(id=db.uid(),demandId=dem[x['demandId']])
            for x in v['dependencies']:x.update(id=db.uid(),predecessorId=ids[x['predecessorId']],successorId=ids[x['successorId']])
            v.update(id=db.uid(),baseVersionId=base['id'],versionNumber=max(x['versionNumber'] for x in [r['data'] for r in db.all_rows(c,'plan',project=p['id'])])+1,status='DRAFT',revision=1,contentRevision=1,reviewRound=0,reviewers=[],decisions=[],name='Изменения '+base['name'])
            v.pop('resourceSnapshot',None);db.put(c,'plan',v,p['portfolioId'],p['id']);return complete(v,p['portfolioId'],p['id'])
    @app.post('/api/v1/versions/{versionId}/discard')
    async def discard(req:Request):
        a=actor(req);allowed(a,['R-02','R-03']);b=await read_json(req)
        with command_tx(req,a,b) as(c,cached,complete):
            if cached:return cached
            v=version(c,req.path_params['versionId'],a)
            if v['status']!='DRAFT' or not v.get('baseVersionId'):fail(409,'Отменить можно только черновые изменения')
            if req.headers.get('If-Match')!=f'"{v["revision"]}"':fail(412,'План изменился')
            v.update(status='ARCHIVED',discarded=True);changed(c,'plan',v,req,a)
            return complete({'discarded':v['id']},db.find(c,'project',v['projectId'])['portfolio_id'],v['projectId'])
    @app.get('/api/v1/projects/{projectId}/synchronization')
    def synchronization(req:Request):
        a=actor(req);allowed(a,['R-01','R-02','R-03','R-06'])
        with db.engine.begin() as c:
            p=get(c,'project',req.path_params['projectId'],a,['R-01','R-02','R-03','R-06'])
            if req.query_params.get('view') == 'execution':
                return {'execution': current_execution(c, p) or []}
            pubs=sorted([r['data'] for r in db.all_rows(c,'publication',project=p['id'])],key=lambda v:v['plan']['versionNumber'],reverse=True);pub=pubs[0] if pubs else None
            poll = db.find(c, 'tracker_poll', p['id'])
            facts = [r['data'] for r in db.all_rows(c, 'task', project=p['id']) if not r['data'].get('isDeleted')]
            bindings = {r['data']['externalId']: r['data'] for r in db.all_rows(c, 'task_binding', project=p['id'])}
            tasks = []
            for fact in facts:
                key = fact.get('projectionId', fact['logicalItemId'])
                binding = bindings.pop(key, {})
                row = fact.get('tracker', {})
                if not binding and not row:
                    continue
                tasks.append(dict({**row, **binding}, taskId=fact.get('externalTaskId'),
                                  actualHours=fact.get('actualHours'), retired=fact.get('projectionRetired',False),
                                  at=fact.get('sourceChangedAt')))
            tasks.extend(dict(b, taskId=None) for b in bindings.values())
            # Keep project/epic totals separate from the task list consumed by existing clients.
            containers = []
            for row in poll['data'].get('details', []) if poll else []:
                group = containers if row['type'] in ('PROJECT', 'EPIC') else tasks
                group.append(dict(row, taskId=row['id'], retired=row.get('planningRetired'), at=row['updatedAt']))
            order = {'PROJECT': 0, 'EPIC': 1, 'TASK': 2, 'BUG': 3, 'SUBTASK': 4}
            for group in (containers, tasks):
                group.sort(key=lambda t: (order.get(t.get('type'), 5), t.get('title', ''), t.get('taskId') or ''))
            return dict(projectId=p['id'],publication={k:pub.get(k) for k in ['id','status','attempts','lastError','deliveredAt','planVersionId']} if pub else None,tasks=tasks,containers=containers)
