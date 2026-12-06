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


def tracker_iterations(project_id):
    if not os.getenv('TT_BASE_URL') or os.getenv('INTEGRATION_MODE') == 'mock':
        return None
    try:
        base = tracker_url(os.environ['TT_BASE_URL'])
        with httpx.Client(timeout=5, follow_redirects=False) as client:
            response = client.get(f'{base}/planning/projects/{project_id}/iterations',
                                  headers={'Authorization': 'Bearer ' + tracker_token(client)})
            response.raise_for_status()
            return [{
                'externalIterationId': row['id'], 'releaseLogicalItemId': None, 'source': 'TaskTracker',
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
    payload = tt_payload(pub['plan'])
    bindings = pub.get('trackerBindings', {})
    payload.update(bindings.get(pub['projectId'], {}))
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
            rows, page = [], 1
            while True:
                response = client.get(f'{base}/planning/projects/{project_id}/facts',
                                      params={'page': page, 'pageSize': 100}, headers=headers)
                response.raise_for_status()
                data = response.json()
                rows.extend(data['items'])
                if page >= data['totalPages']:
                    break
                page += 1
            with db.engine.begin() as c:
                c.execute(select(db.schema_versions).with_for_update()).all()
                for row in rows:
                    if row['type'] != 'TASK' or not row.get('externalId'):
                        continue
                    identifier = hashlib.sha256(row['id'].encode()).hexdigest()[:32]
                    old = db.find(c, 'task', identifier)
                    if old and (old['project_id'] != project_id or old['data']['sourceRevision'] >= row['version']):
                        continue
                    db.put(c, 'task', {
                        'id': identifier, 'externalTaskId': row['id'], 'sourceRevision': row['version'],
                        'sourceChangedAt': row['updatedAt'], 'logicalItemId': row['externalId'],
                        'taskStatus': row['status'], 'actualHours': row['actualHours'],
                        'sourceRemainingHours': row.get('remainingHours'), 'remainingHours': None,
                        'isDeleted': False,
                    }, portfolio_id, project_id)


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
            if not p or p['data']['activePlanVersionId']!=pub['planVersionId']:
                pub.update(status='FAILED',lastError='SUPERSEDED');db.put(c,'publication',pub,row['portfolio_id'],row['project_id']);continue
            pub['attempts']+=1
            try:
                pub.update(externalReceipt=deliver(pub),status='SUCCEEDED',integrationMode=os.environ.get('INTEGRATION_MODE','real'),lastError=None)
            except Exception as exc:
                pub.update(status='FAILED' if pub['attempts']>=5 else 'PENDING',lastError=type(exc).__name__,nextAttempt=time.time()+min(2**pub['attempts'],60))
                log.warning('publication failed id=%s attempt=%s type=%s',pub['id'],pub['attempts'],type(exc).__name__)
            db.put(c,'publication',pub,row['portfolio_id'],row['project_id'])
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
