"""Durable publication delivery. Mock receipts are always marked as mock."""
import copy
import hashlib
import json
import logging
import os
import time
from urllib.parse import urlsplit

import httpx
from sqlalchemy import select
from . import storage as db

log=logging.getLogger('planning.worker')

def tt_payload(plan):
    """Candidate D-01 mapping: PS FEATURE -> planned TT TASK. Must be approved."""
    epics=[]
    for item in plan['items']:
        if item['type']!='EPIC':continue
        tasks=[{'externalId':x['logicalItemId'],'title':x['name'],'startDate':x['start'],'dueDate':x['finish'],'plannedHours':x['plannedHours']}
               for x in plan['items'] if x['type']=='FEATURE' and x['parentItemId']==item['id']]
        epics.append({'externalId':item['logicalItemId'],'title':item['name'],'startDate':item['start'],'dueDate':item['finish'],'tasks':tasks})
    return {'version':plan['versionNumber'],'title':plan['name'],'startDate':plan['horizonStart'],'dueDate':plan['horizonEnd'],'epics':epics}


def tracker_assignees(c, plan):
    demand_items = {d['id']: d['planItemId'] for d in plan['demands']}
    employees_by_item = {}
    for allocation in plan['allocations']:
        if allocation['status'] == 'CONFIRMED':
            employees_by_item.setdefault(demand_items[allocation['demandId']], set()).add(allocation['employeeId'])
    bindings = {}
    for item in plan['items']:
        employees = employees_by_item.get(item['id'], set())
        if item['type'] != 'FEATURE' or len(employees) != 1:
            continue
        employee = db.find(c, 'employee', next(iter(employees)))
        subject = employee['data'].get('accountSubject') if employee else None
        if subject:
            bindings[item['logicalItemId']] = {'assigneeId': subject}
    return bindings

def tracker_url(value):
    url = urlsplit(value)
    local_http = (os.environ.get('APP_ENV') == 'development'
                  and os.environ.get('TT_LOCAL_HTTP') == 'true'
                  and url.hostname in {'task-tracker-backend', 'keycloak', 'localhost', '127.0.0.1', '::1'})
    if (not url.hostname or url.username or url.password or url.query or url.fragment
            or not (url.scheme == 'https' or (url.scheme == 'http' and local_http))):
        raise RuntimeError('TT TLS required')
    return value.rstrip('/')


def tracker_token(client):
    if not os.environ.get('TT_TOKEN_URL'):
        return os.environ['TT_TOKEN']
    response = client.post(tracker_url(os.environ['TT_TOKEN_URL']), data={
        'grant_type': 'client_credentials',
        'client_id': os.environ['TT_CLIENT_ID'],
        'client_secret': os.environ['TT_CLIENT_SECRET'],
    })
    response.raise_for_status()
    return response.json()['access_token']


def tracker_iterations(project_id, items):
    if not os.getenv('TT_BASE_URL') or os.getenv('INTEGRATION_MODE') == 'mock':
        return None
    try:
        base = tracker_url(os.environ['TT_BASE_URL'])
        with httpx.Client(timeout=5, follow_redirects=False) as client:
            response = client.get(f'{base}/planning/projects/{project_id}/iterations',
                                  headers={'Authorization': 'Bearer ' + tracker_token(client)})
            response.raise_for_status()
            parents = {item['id']: item for item in items}
            releases = {}
            for item in items:
                ancestor = item
                while ancestor['type'] != 'RELEASE' and ancestor['parentItemId']:
                    ancestor = parents[ancestor['parentItemId']]
                if ancestor['type'] == 'RELEASE':
                    releases[item['logicalItemId']] = ancestor['logicalItemId']
            with db.engine.connect() as c:
                for binding in db.all_rows(c,'task_binding',project=project_id):
                    b=binding['data'];releases[b['externalId']]=releases.get(b['logicalItemId'])

            def release_id(row):
                candidates = {releases.get(logical_id) for logical_id in row.get('plannedWorkExternalIds', [])}
                return candidates.pop() if len(candidates) == 1 else None

            return [{
                'externalIterationId': row['id'], 'releaseLogicalItemId': release_id(row), 'source': 'TaskTracker',
                'sourceRevision': row['sourceRevision'], 'name': row['name'],
                'start': row['startDate'], 'finish': row['endDate'], 'dataAsOf': row['dataAsOf'],
            } for row in response.json()]
    except (httpx.HTTPError, KeyError, RuntimeError, TypeError, ValueError):
        log.warning('Task Tracker iterations unavailable project=%s', project_id)
        return None


def deliver(pub,transport=None):
    if os.environ.get('INTEGRATION_MODE','real')=='mock':
        if os.environ.get('APP_ENV')!='development':raise RuntimeError('Mock requires development')
        return 'mock:'+pub['id']
    if os.environ.get('TT_MAPPING_APPROVED')!='true':raise RuntimeError('D-01 mapping not approved')
    base = tracker_url(os.environ['TT_BASE_URL'])
    payload = copy.deepcopy(pub.get('trackerDocument')) or tt_payload(pub['plan'])
    bindings = pub.get('trackerBindings', {})
    payload.update(bindings.get(pub['projectId'], {}))
    if pub.get('trackerDocument'):bindings={}
    for epic in payload['epics']:
        epic.update(bindings.get(epic['externalId'], {}))
        for task in epic['tasks']:
            task.update(bindings.get(task['externalId'], {}))
    with httpx.Client(timeout=10, transport=transport, follow_redirects=False) as client:
        r=client.put(base+'/planning/projects/'+pub['projectId'],json=payload,headers={'Authorization':'Bearer '+tracker_token(client),'Idempotency-Key':pub['idempotencyKey']})
        r.raise_for_status();receipt=r.json()
    if receipt['externalProjectId']!=pub['projectId'] or receipt['version']!=pub['plan']['versionNumber'] or receipt['status'] not in {'applied','already-applied'}:
        raise RuntimeError('Unexpected TT receipt')
    return json.dumps(receipt,sort_keys=True)


def retire_tracker(retirement):
    base = tracker_url(os.environ['TT_BASE_URL'])
    with httpx.Client(timeout=10, follow_redirects=False) as client:
        reaction = client.delete(f'{base}/planning/projects/{retirement["projectId"]}',
                                 params={'version': retirement['versionNumber']},
                                 headers={'Authorization': 'Bearer ' + tracker_token(client)})
        if reaction.status_code == 404 and not retirement['hasConfirmedPublication']:
            return None  # The uncertain publication never created a projection.
        reaction.raise_for_status()
        receipt = reaction.json()
    if (receipt['externalProjectId'] != retirement['projectId'] or receipt['version'] != retirement['versionNumber']
            or receipt['status'] not in {'applied', 'already-applied', 'retired', 'already-retired'}):
        raise RuntimeError('Unexpected TT retirement receipt')
    return receipt


def refresh_tracker_facts():
    with db.engine.connect() as c:
        published = {
            row['project_id']: row['portfolio_id'] for row in db.all_rows(c, 'publication')
            if row['data']['status'] == 'SUCCEEDED' and row['data'].get('integrationMode') == 'real'
        }
    if not published:
        return
    base = tracker_url(os.environ['TT_BASE_URL'])
    with httpx.Client(timeout=10, follow_redirects=False) as client:
        headers = {'Authorization': 'Bearer ' + tracker_token(client)}
        for project_id, portfolio_id in published.items():
            try:
                refresh_project_facts(client, base, headers, project_id, portfolio_id)
            except (httpx.HTTPError, KeyError, TypeError, ValueError):
                log.warning('Task Tracker facts unavailable project=%s', project_id)


def refresh_project_facts(client, base, headers, project_id, portfolio_id):
    with db.engine.connect() as c:
        prior = db.find(c, 'tracker_poll', project_id)
    rows, page, total = [], 1, None
    while True:
        response = client.get(f'{base}/planning/projects/{project_id}/facts',
                              params={'page': page, 'pageSize': 500}, headers=headers)
        response.raise_for_status()
        data = response.json()
        pagination = (data['total'], data['totalPages'])
        if data['page'] != page or (total is not None and pagination != total):
            raise ValueError('TT facts changed during pagination')
        total = pagination
        rows.extend(data['items'])
        if page >= data['totalPages']:
            break
        page += 1
    if len(rows) != total[0] or len(rows) != len({row['id'] for row in rows}):
        raise ValueError('Incomplete TT facts')

    complete_snapshot = total[1] <= 1  # TT uses one repeatable-read transaction per HTTP response.
    observed = {row['id'] for row in rows}
    with db.engine.begin() as c:
        c.execute(select(db.schema_versions).with_for_update()).all()
        binding_by_external={b['data']['externalId']:b['data'] for b in db.all_rows(c,'task_binding',project=project_id)}
        employee_by_subject={e['data'].get('accountSubject'):e['id'] for e in db.all_rows(c,'employee')}
        current = db.find(c, 'tracker_poll', project_id)
        if (current and current['revision']) != (prior and prior['revision']):
            return  # Another worker stored a snapshot while this request was in flight.
        for row in rows:
            if row['type'] != 'TASK' or not row.get('externalId'):
                continue
            identifier = hashlib.sha256(row['id'].encode()).hexdigest()[:32]
            old = db.find(c, 'task', identifier)
            if old:
                previous = old['data']
                if (old['project_id'] != project_id or previous['logicalItemId'] != row['externalId']
                        or previous['sourceRevision'] > row['version']):
                    continue
                if previous['sourceRevision'] == row['version']:
                    retired = row.get('planningRetired', False)
                    missing = previous.get('missingFromTrackerSnapshot', False)
                    if missing or previous.get('projectionRetired', False) != retired or previous.get('dailyActuals') != row.get('dailyActuals') or 'projectionId' not in previous:
                        db.put(c, 'task', {**previous, 'isDeleted': previous['isDeleted'] and not missing, 'missingFromTrackerSnapshot': False,
                                           'projectionRetired': retired,'dailyActuals':row.get('dailyActuals'),'projectionId':row['externalId'],
                                           'employeeId':binding_by_external.get(row['externalId'],{}).get('employeeId') or employee_by_subject.get(row.get('assigneeId')),
                                           'logicalWorkId':binding_by_external.get(row['externalId'],{}).get('logicalItemId',row['externalId'])},
                               portfolio_id, project_id)
                    continue
            db.put(c, 'task', {
                'id': identifier, 'externalTaskId': row['id'], 'sourceRevision': row['version'],
                'sourceChangedAt': row['updatedAt'], 'logicalItemId': row['externalId'],
                'taskStatus': row['status'], 'actualHours': row['actualHours'],
                'projectionId':row['externalId'],'dailyActuals':row.get('dailyActuals'),
                'employeeId':binding_by_external.get(row['externalId'],{}).get('employeeId') or employee_by_subject.get(row.get('assigneeId')),
                'logicalWorkId':binding_by_external.get(row['externalId'],{}).get('logicalItemId',row['externalId']),
                'sourceRemainingHours': row.get('remainingHours'), 'remainingHours': None,
                'isDeleted': False, 'projectionRetired': row.get('planningRetired', False),
            }, portfolio_id, project_id)
        if complete_snapshot:
            for record in db.all_rows(c, 'task', project=project_id):
                task = record['data']
                poll_id = hashlib.sha256(task['externalTaskId'].encode()).hexdigest()[:32]
                if record['id'] == poll_id and task['externalTaskId'] not in observed and not task['isDeleted']:
                    db.put(c, 'task', {**task, 'isDeleted': True, 'missingFromTrackerSnapshot': True},
                           portfolio_id, project_id)
        db.put(c, 'tracker_poll', {'id': project_id, 'readAt': db.now()}, portfolio_id, project_id)


def publish_activations(producer):
    with db.engine.begin() as c:
        c.execute(select(db.schema_versions).with_for_update()).all()
        pending = sorted(db.all_rows(c, 'outbox'), key=lambda row: row['data']['occurredAt'])
        for row in pending:
            signal = row['data']
            if signal['status'] != 'PENDING' or signal['eventType'] != 'PlanActivated':
                continue
            plan = signal
            if 'versionNumber' not in signal:
                plan = db.find(c, 'plan', signal['planVersionId'])['data']
            event = {
                'eventId': signal['id'], 'eventType': signal['eventType'],
                'occurredAt': signal['occurredAt'], 'producer': 'PlanningSystem',
                'schemaVersion': '1.0.0', 'correlationId': signal['id'],
                'projectId': signal['projectId'],
                'payload': {
                    'planVersionId': signal['planVersionId'],
                    'previousPlanVersionId': signal.get('previousPlanVersionId'),
                    'versionNumber': plan['versionNumber'], 'contentRevision': plan['contentRevision'],
                },
            }
            delivery = []
            producer.produce('dev.planning.signals.v1', key=signal['projectId'], value=json.dumps(event),
                             on_delivery=lambda error, _: delivery.append(error))
            if producer.flush(6) or delivery != [None]:
                raise RuntimeError('Planning signal delivery failed')
            db.put(c, 'outbox', {**signal, 'status': 'SENT'}, row['portfolio_id'], row['project_id'])
            break


def kafka_producer():
    if not os.getenv('KAFKA_BOOTSTRAP_SERVERS'):
        return None
    from confluent_kafka import Producer

    return Producer({
        'bootstrap.servers': os.environ['KAFKA_BOOTSTRAP_SERVERS'],
        'security.protocol': 'SASL_SSL', 'ssl.ca.location': os.environ['KAFKA_CA'],
        'sasl.mechanism': 'PLAIN', 'sasl.username': 'planning',
        'sasl.password': os.environ['KAFKA_PASSWORD'],
        'acks': 'all', 'message.timeout.ms': 5000,
    })


def tick():
    with db.engine.begin() as c:
        c.execute(select(db.schema_versions).with_for_update()).all()
        for row in db.all_rows(c,'publication'):
            pub=copy.deepcopy(row['data'])
            if pub['status']!='PENDING' or pub.get('nextAttempt',0)>time.time():continue
            p=db.find(c,'project',pub['projectId'])
            if not p or p['data']['status']=='ARCHIVED' or p['data']['activePlanVersionId']!=pub['planVersionId']:
                pub.update(status='FAILED',lastError='SUPERSEDED');db.put(c,'publication',pub,row['portfolio_id'],row['project_id']);continue
            pub['attempts']+=1
            pub['integrationMode']=os.environ.get('INTEGRATION_MODE','real')
            try:
                pub.update(externalReceipt=deliver(pub),deliveredAt=db.now(),status='SUCCEEDED',integrationMode=os.environ.get('INTEGRATION_MODE','real'),lastError=None)
            except Exception as exc:
                pub.update(status='FAILED' if pub['attempts']>=5 else 'PENDING',lastError=type(exc).__name__,nextAttempt=time.time()+min(2**pub['attempts'],60))
                log.warning('publication failed id=%s attempt=%s type=%s',pub['id'],pub['attempts'],type(exc).__name__)
            db.put(c,'publication',pub,row['portfolio_id'],row['project_id'])
            db.put(c,'delivery_metric',dict(id=db.uid(),at=db.now(),failed=bool(pub.get('lastError'))),
                   row['portfolio_id'],row['project_id'])
        for row in db.all_rows(c, 'tracker_retirement'):
            retired = row['data']
            if retired['status'] != 'PENDING' or retired.get('nextAttempt', 0) > time.time():
                continue
            retired['attempts'] += 1
            try:
                retired.update(status='SUCCEEDED', receipt=retire_tracker(retired), lastError=None)
            except (httpx.HTTPError, KeyError, RuntimeError, TypeError, ValueError) as exc:
                retired.update(status='FAILED' if retired['attempts'] >= 5 else 'PENDING',
                               lastError=type(exc).__name__, nextAttempt=time.time()+min(2**retired['attempts'],60))
                log.warning('retirement failed project=%s attempt=%s type=%s', row['project_id'], retired['attempts'], type(exc).__name__)
            db.put(c, 'tracker_retirement', retired, row['portfolio_id'], row['project_id'])
        for row in db.all_rows(c,'operation'):
            op=copy.deepcopy(row['data'])
            if op['status']!='PENDING' or not op.get('resultId'):continue
            pub=db.find(c,'publication',op['resultId'])
            if pub and pub['data']['status'] in {'SUCCEEDED','FAILED'}:
                op.update(status=pub['data']['status'],errorCode=pub['data'].get('lastError'))
                db.put(c,'operation',op,row['portfolio_id'],row['project_id'])
        db.put(c,'worker_health',{'id':'worker','lastTick':db.now()},'technical')

if __name__=='__main__':
    logging.basicConfig(level=logging.INFO);db.migrate()
    producer = kafka_producer()
    next_refresh = 0
    next_facts = 0
    while True:
        if os.environ.get('RM_BASE_URL') and time.monotonic() >= next_refresh:
            from .reference_manager import ReferenceManagerClient, refresh_cache
            try:
                refresh_cache(ReferenceManagerClient.from_env())
            except Exception:
                log.warning('Reference Manager refresh failed; keeping previous snapshot')
            else:
                try:
                    from .staff import sync
                    with db.engine.begin() as c:
                        sync(c)
                except Exception:
                    log.exception('Automatic calendar update failed; retrying on next HR refresh')
            next_refresh = time.monotonic() + 900
        try:tick()
        except Exception:log.exception('worker tick failed')
        if producer is not None:
            try:
                publish_activations(producer)
            except Exception:
                log.warning('Planning activation signal remains queued')
        if os.environ.get('TT_FACTS_POLL') == 'true' and time.monotonic() >= next_facts:
            try:
                refresh_tracker_facts()
            except Exception:
                log.warning('Task Tracker facts refresh failed; keeping previous snapshot')
            next_facts = time.monotonic() + 30
        time.sleep(2)
