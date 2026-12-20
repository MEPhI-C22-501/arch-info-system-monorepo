from uuid import uuid4

import httpx
import pytest

from server import storage as db, worker
from server.domain import forecast_finish
from server.reference_manager import SNAPSHOT_ID
from server.seed import stable
from test_application import PID, PORT, VID, activate, call, draft, plan


def test_resource_manager_bootstraps_real_capacity(client, monkeypatch):
    monkeypatch.setenv('HR_MODE', 'real')
    employee = 'employees/1004'
    data = {'portfolioId': PORT, 'employeeId': employee, 'date': '2026-10-12',
            'calendarCode': 'ru-project', 'timeZone': 'Europe/Moscow', 'nominalHours': 8,
            'absenceHours': 2, 'availableHours': 6, 'status': 'CONFIRMED'}
    call(client, 'POST', 'availability', data, role='R-04', expected=403)
    from server.auth import Actor
    monkeypatch.setattr('server.runtime.actor', lambda _: Actor('resource', {'R-04'}, set(), {PORT}, set(), {employee}))
    call(client, 'POST', 'availability', data, role='R-04', expected=422)
    with db.engine.begin() as c:
        db.put(c, 'hr_snapshot', {'id': SNAPSHOT_ID, 'readTime': db.now(), 'fetchedAt': db.now()}, 'technical')
        db.put(c, 'employee', {'id': employee, 'source': 'ReferenceManager', 'eligibleForAssignment': True}, 'technical')
    key = str(uuid4())
    created = call(client, 'POST', 'availability', data, role='R-04', key=key, expected=201)
    assert call(client, 'POST', 'availability', data, role='R-04', key=key, expected=201) == created
    call(client, 'POST', 'availability', data, role='R-04', expected=409)
    assert employee in {row['id'] for row in call(client, 'GET', 'resource-options?projectId='+PID)['employees']}


def test_money_budget_freezes_and_mismatched_currencies_are_incomparable(client):
    body = {'baselineBudget': 18500.01, 'currencyCode': 'RUB'}
    path = f'versions/{VID}/money-baseline'
    current = plan(client)
    call(client, 'PUT', path, body, role='R-03', revision=current['revision'], expected=403)
    result = call(client, 'PUT', path, body, revision=current['revision'])
    assert result['contentRevision'] == current['contentRevision'] + 1
    active = activate(client)
    assert active['baselineBudget'] == body['baselineBudget']
    call(client, 'PUT', path, body, revision=active['revision'], expected=409)
    forecast_path = f'versions/{VID}/forecasts'
    first = call(client, 'POST', forecast_path, {'contentRevision': active['contentRevision']}, expected=202)
    result = call(client, 'GET', 'forecasts/'+first['resultId'])
    assert result['actualHours'] == 12
    assert result['budgetAdjustment'] == 1499.99
    call(client, 'PUT', f'versions/{VID}/forecast-inputs', {'etc': 8, 'rate': 50, 'currencyCode': 'EUR'})
    second = call(client, 'POST', forecast_path, {'contentRevision': active['contentRevision']}, expected=202)
    result = call(client, 'GET', 'forecasts/'+second['resultId'])
    assert result['budgetAdjustment'] is None
    assert 'BASELINE_CURRENCY_MISMATCH' in result['missingInputs']


def test_finish_requires_future_confirmed_capacity(client):
    active = activate(client)
    with db.engine.connect() as c:
        availability = {(r['data']['employeeId'], r['data']['date']):r['data'] for r in db.all_rows(c, 'availability')}
    assert forecast_finish(active, 6, '2026-10-04', availability, []) == '2026-10-09'
    assert forecast_finish(active, 7, '2026-10-04', availability, []) is None
    assert forecast_finish(active, 6, '2026-10-05', availability, []) is None
    assert forecast_finish(active, 6, '2026-10-04', availability, [active['allocations'][0]]) is None


def test_tracker_title_follows_project_even_when_snapshot_digest_is_unchanged(client):
    import json
    activate(client)
    project = call(client, 'GET', f'projects/{PID}')
    root = dict(id=str(uuid4()), type='PROJECT', externalId=PID, title=project['name'], version=7)
    writes = []

    def handle(request):
        if request.method == 'GET':
            return httpx.Response(200, json=dict(items=[root], page=1, totalPages=1, total=1))
        assert request.method == 'PUT' and request.url.path.endswith(f'/projects/{PID}/title')
        writes.append(json.loads(request.content))
        return httpx.Response(409 if len(writes) == 1 else 204)

    with httpx.Client(transport=httpx.MockTransport(handle)) as tt:
        def poll():
            worker.refresh_project_facts(tt, 'https://tracker.example.test/api/v1', {}, PID, PORT)
        poll()
        assert not writes
        with db.engine.begin() as c:
            data = db.find(c, 'project', PID)['data']
            db.put(c, 'project', {**data, 'name': 'Project 555'}, PORT, PID)
        poll()
        poll()
        assert writes == [{'title': 'Project 555', 'version': 7}] * 2
        root.update(title='Project 555', version=8)
        poll()
        root.update(title='Historical', planningRetired=True)
        poll()
        assert len(writes) == 2


def test_tracker_poll_corrects_and_marks_missing_without_replaying_old_data(client):
    path = 'https://tracker.example.test/api/v1'
    task = {'id': str(uuid4()), 'type': 'TASK', 'externalId': stable('logical-feature'),
            'updatedAt': db.now(), 'status': 'Open', 'version': 5, 'actualHours': 8}
    snapshot = [task]
    response_status = 200

    def handle(request):
        return httpx.Response(response_status, json={'items': snapshot, 'page': 1,
                                                    'totalPages': int(bool(snapshot)), 'total': len(snapshot)})

    def refresh():
        with httpx.Client(transport=httpx.MockTransport(handle)) as tt:
            worker.refresh_project_facts(tt, path, {}, PID, PORT)
        with db.engine.connect() as c:
            return next(row['data'] for row in db.all_rows(c, 'task', project=PID)
                        if row['data']['externalTaskId'] == task['id'])

    assert refresh()['actualHours'] == 8
    correction = {**task, 'version': 6, 'actualHours': 3}
    snapshot[:] = [correction]
    assert refresh()['actualHours'] == 3
    snapshot.clear()
    response_status = 503
    with pytest.raises(httpx.HTTPStatusError):
        refresh()
    response_status = 200
    assert refresh()['isDeleted']
    snapshot[:] = [task]
    assert refresh()['isDeleted']
    snapshot[:] = [correction]
    restored = refresh()
    assert not restored['isDeleted'] and restored['actualHours'] == 3


def test_archive_retries_retirement_above_published_version(client, monkeypatch):
    active = activate(client)
    with db.engine.begin() as c:
        pub = db.all_rows(c, 'publication', project=PID)[0]['data']
        db.put(c, 'publication', {**pub, 'integrationMode':'real', 'status':'SUCCEEDED'}, PORT, PID)
    project = call(client, 'GET', 'projects/'+PID)
    call(client, 'POST', f'projects/{PID}/archive', {'reason':'Завершено'}, role='R-01', revision=project['revision'])
    receipt = {'externalProjectId':PID, 'version':active['versionNumber']+1, 'status':'already-applied'}
    attempts = []

    def retire(command):
        assert command['versionNumber'] == receipt['version']
        attempts.append(command['versionNumber'])
        if len(attempts) == 1:
            raise httpx.ReadTimeout('test')
        return receipt

    monkeypatch.setattr(worker, 'retire_tracker', retire)
    monkeypatch.setattr(worker.time, 'time', lambda: 10)
    worker.tick()
    worker.tick()
    assert len(attempts) == 1
    monkeypatch.setattr(worker.time, 'time', lambda: 15)
    worker.tick()
    with db.engine.connect() as c:
        retired = db.find(c, 'tracker_retirement', PID)['data']
    assert retired['status'] == 'SUCCEEDED' and retired['receipt'] == receipt
    assert call(client, 'GET', f'versions/{VID}') == active


def test_exchange_displays_local_and_planned_work_without_counting_subtasks_twice(client):
    def item(kind, title, hours):
        return dict(id=str(uuid4()), type=kind, title=title, version=1, updatedAt=db.now(),
                    status='Open', priority='High', assigneeId='member', plannedHours=8, actualHours=hours)

    task = item('TASK', 'Local', 4)
    planned = dict(item('TASK', 'Planned', 2), externalId=stable('logical-feature'))
    rows = [item('PROJECT', 'Project', 7), item('EPIC', 'Epic', 7), task, planned,
            item('BUG', 'Bug', 1), dict(item('SUBTASK', 'Step', 4), parentId=task['id'])]

    def handle(request):
        assert request.url.path.endswith('/snapshot')
        return httpx.Response(200, json=dict(items=rows, total=len(rows), page=1, totalPages=1))

    def refresh():
        with httpx.Client(transport=httpx.MockTransport(handle)) as tt:
            worker.refresh_project_facts(tt, 'https://tracker.example.test/api/v1', {}, PID, PORT)
        result = call(client, 'GET', 'projects/'+PID+'/synchronization')
        assert [r['type'] for r in result['containers']] == ['PROJECT', 'EPIC']
        assert all(r['type'] in ('TASK','BUG','SUBTASK') for r in result['tasks'])
        return {r['taskId']: r for r in result['containers'] + result['tasks']}

    assert len(refresh()) == 6
    with db.engine.connect() as c:
        facts = [r['data'] for r in db.all_rows(c, 'task', project=PID) if 'tracker' in r['data']]
        assert sum(t['actualHours'] for t in facts) == 7
    task.update(version=2, status='Done', priority='Low', plannedHours=5, assigneeId=None)
    rows.remove(planned)
    result = refresh()
    assert planned['id'] not in result
    assert all(result[task['id']][key] == task[key] for key in ('status', 'priority', 'plannedHours', 'assigneeId'))


def test_live_owners_follow_logical_work_without_rewriting_plans(client):
    active = activate(client)
    draft_version = call(client, 'POST', f'projects/{PID}/changes', {})
    assert active['items'][1]['id'] != draft_version['items'][1]['id']
    feature = stable('logical-feature')
    with db.engine.begin() as c:
        binding = next(r['data'] for r in db.all_rows(c, 'task_binding', project=PID))
        db.put(c, 'employee', {'id': 'employees/15', 'accountSubject': 'irina'}, PORT)
        db.put(c, 'employee', {'id': 'employees/2', 'accountSubject': 'maria'}, PORT)

    def card(kind, external, subject, name, parent=None):
        return dict(id=str(uuid4()), type=kind, externalId=external, parentId=parent, title='LAB-02',
                    version=2, updatedAt=db.now(), status='В работе', priority='Высокий',
                    assigneeId=subject, assigneeName=name, plannedHours=6, actualHours=3)

    project = card('PROJECT', PID, None, None)
    epic = card('EPIC', stable('logical-epic'), 'irina', 'Ирина', project['id'])
    child = card('TASK', binding['externalId'], 'maria', 'Мария', epic['id'])
    local = card('BUG', None, None, None, epic['id'])
    local.update(startDate='2026-12-23', dueDate='2026-12-24')
    rows = [project, epic, child, local]

    def refresh():
        def handle(request):
            return httpx.Response(200, json=dict(items=rows, total=len(rows), page=1, totalPages=1))
        with httpx.Client(transport=httpx.MockTransport(handle)) as tt:
            worker.refresh_project_facts(tt, 'https://tracker.example.test/api/v1', {}, PID, PORT)
        result = call(client, 'GET', f'projects/{PID}/synchronization?view=execution')['execution']
        for original in (active, draft_version):
            current = call(client, 'GET', 'versions/'+original['id'])
            assert current['execution'] == result
            assert draft(current) == draft(original)
            assert current['revision'] == original['revision']
        return {r['workItemId']: r for r in result}

    snapshot = refresh()
    assert snapshot[epic['id']]['employeeId'] == 'employees/15'
    assert snapshot[child['id']]['logicalItemId'] == feature
    assert snapshot[child['id']]['employeeId'] == 'employees/2'
    assert snapshot[local['id']]['logicalItemId'] is None
    assert snapshot[local['id']]['startDate'] == local['startDate']
    assert snapshot[local['id']]['dueDate'] == local['dueDate']
    assert snapshot[local['id']]['assigneeId'] is None
    epic.update(version=3, assigneeName=None, assigneeId=None, plannedHours=8, priority='Низкий', status='Готово')
    latest = refresh()
    assert latest[child['id']] == snapshot[child['id']]
    assert latest[epic['id']]['employeeId'] is None
    assert latest[epic['id']]['plannedHours'] == 8
    epic.update(version=2, assigneeName='Ирина', assigneeId='irina')
    assert refresh() == latest
    child.update(version=3, assigneeId=None, assigneeName=None)
    assert refresh()[child['id']]['employeeId'] is None
    with db.engine.connect() as c:
        assert db.find(c, 'task_binding', binding['id'])['data'] == binding
        assert next(r['data'] for r in db.all_rows(c, 'task', project=PID)
                    if r['data']['externalTaskId'] == child['id'])['employeeId'] == binding['employeeId']
    child.update(version=4, planningRetired=True)
    rows.remove(local)
    assert set(refresh()) == {epic['id'], project['id']}
    call(client, 'GET', f'projects/{PID}/synchronization?view=execution', role='R-05', expected=403)
