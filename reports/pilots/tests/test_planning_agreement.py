"""Planning System export batch as agreed in issue #147 (INT-05/INT-08, D-05)."""
import copy
import json
import sys
import threading
import unittest
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from adapters import Client, Rejected, export_key, export_slot, planning
from db import Database
from etl import complete_planning_requests, load, pending_planning_requests, planning_extract
from maintenance import reconcile

KINDS = ['plan', 'demand', 'availability', 'allocation', 'forecast']


def portfolio_rows(prefix, demands):
    """Rows shaped like Planning createExport: demand/allocation are repeated
    inside plan.data and as top-level rows."""
    item = {'id': prefix + '-item', 'logicalItemId': prefix + '-logical', 'parentItemId': None, 'type': 'TASK',
            'name': 'Work', 'start': '2026-10-05', 'finish': '2026-10-16', 'plannedHours': 80}
    demand = [{'id': d, 'planItemId': item['id'], 'roleCode': 'backend', 'gradeCode': 'middle',
               'periodStart': '2026-10-05', 'periodEnd': '2026-10-09', 'hours': 40} for d in demands]
    allocation = [{'id': d + '-alloc', 'demandId': d, 'employeeId': '17', 'date': '2026-10-06',
                   'hours': 8, 'status': 'CONFIRMED'} for d in demands]
    plan = {'id': prefix + '-plan', 'projectId': prefix + '-project', 'name': 'Plan', 'planningMode': 'ANNUAL',
            'horizonStart': '2026-10-01', 'horizonEnd': '2026-12-31', 'items': [item], 'dependencies': [],
            'demands': demand, 'allocations': allocation, 'versionNumber': 1, 'revision': 1, 'contentRevision': 1,
            'reviewRound': 1, 'kind': 'PLAN', 'baseVersionId': None, 'status': 'ACTIVE', 'dataAsOf': None}
    rows = [{'entityType': 'plan', 'entityId': plan['id'], 'data': plan}]
    rows += [{'entityType': 'demand', 'entityId': d['id'], 'data': d} for d in demand]
    rows += [{'entityType': 'allocation', 'entityId': a['id'], 'data': a} for a in allocation]
    return rows


class Owner:
    """In-memory Planning System: POST requires Idempotency-Key and replays
    the stored batch for the same key; each new key materialises a batch."""

    def __init__(self):
        self.data = {'A': portfolio_rows('a', ['d1', 'd2']), 'B': portfolio_rows('b', ['d3'])}
        self.batches, self.keys, self.posts = {}, {}, 0
        self.clock = datetime(2026, 10, 25, 2, 0, tzinfo=timezone.utc)

    def request(self, path, params=None, body=None, idempotency_key=None):
        if body is not None:
            self.posts += 1
            if not idempotency_key:
                raise Rejected('SOURCE_HTTP_400')
            if idempotency_key in self.keys:
                return copy.deepcopy(self.batches[self.keys[idempotency_key]]['manifest'])
            self.clock += timedelta(minutes=1)
            rows = copy.deepcopy(self.data[body['portfolioId']])
            batch_id = 'batch-%d' % (len(self.batches) + 1)
            manifest = {'batchId': batch_id, 'portfolioId': body['portfolioId'], 'dataAsOf': self.clock.isoformat(),
                        'schemaVersion': '1.0.0', 'status': 'READY',
                        'expiresAt': (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat(),
                        'counts': [{'entityType': k, 'count': sum(r['entityType'] == k for r in rows)} for k in KINDS]}
            self.batches[batch_id] = {'manifest': manifest, 'rows': rows}
            self.keys[idempotency_key] = batch_id
            return copy.deepcopy(manifest)
        batch = self.batches[path.split('/')[4]]
        if path.endswith('/rows'):
            return {'batchId': batch['manifest']['batchId'], 'dataAsOf': batch['manifest']['dataAsOf'],
                    'items': copy.deepcopy(batch['rows']), 'nextCursor': None}
        return copy.deepcopy(batch['manifest'])


class PlanningAgreement(unittest.TestCase):
    def setUp(self):
        self.db = Database('sqlite::memory:')
        self.db.initialize()
        self.owner = Owner()

    def tearDown(self):
        self.db.close()

    def load(self, portfolio, slot):
        return load(self.db, 'planning', lambda: planning_extract(self.owner, portfolio, slot), scope=portfolio)

    def ids(self, table, column='id'):
        return {r[0] for r in self.db.execute(f'SELECT {column} FROM dwh.{table}')}

    def test_key_is_deterministic_per_portfolio_and_hour(self):
        self.assertEqual(export_key('A', '2026-10-25T02'), export_key('A', '2026-10-25T02'))
        self.assertNotEqual(export_key('A', '2026-10-25T02'), export_key('A', '2026-10-25T03'))
        self.assertNotEqual(export_key('A', '2026-10-25T02'), export_key('B', '2026-10-25T02'))
        self.assertEqual(export_slot(datetime(2026, 10, 25, 2, 59, tzinfo=timezone.utc)), '2026-10-25T02')

    def test_same_slot_reuses_batch_new_slot_creates_one(self):
        first = planning(self.owner, 'A', '2026-10-25T02')[0]['batchId']
        again = planning(self.owner, 'A', '2026-10-25T02')[0]['batchId']
        later = planning(self.owner, 'A', '2026-10-25T03')[0]['batchId']
        self.assertEqual(first, again)
        self.assertNotEqual(first, later)
        self.assertEqual(len(self.owner.batches), 2)

    def test_nested_arrays_do_not_double_hours_and_version_is_derived(self):
        self.load('A', '2026-10-25T02')
        self.assertEqual(self.ids('fact_demand'), {'d1', 'd2'})
        self.assertEqual(self.db.execute('SELECT SUM(required_hours) FROM dwh.fact_demand').fetchone()[0], 80)
        self.assertEqual(self.db.execute('SELECT SUM(allocated_hours) FROM dwh.fact_allocation').fetchone()[0], 16)
        versions = {r[0] for r in self.db.execute(
            'SELECT plan_version_id FROM dwh.fact_demand UNION SELECT plan_version_id FROM dwh.fact_allocation')}
        self.assertEqual(versions, {'a-plan'})

    def test_repeated_load_of_same_batch_is_idempotent(self):
        for _ in range(2):
            self.load('A', '2026-10-25T02')
        self.assertEqual(self.db.execute('SELECT SUM(required_hours) FROM dwh.fact_demand').fetchone()[0], 80)
        self.assertEqual(len(self.owner.batches), 1)

    def test_full_snapshot_closes_missing_entity_only_in_own_portfolio(self):
        self.load('A', '2026-10-25T02')
        self.load('B', '2026-10-25T02')
        self.owner.data['A'] = portfolio_rows('a', ['d1'])
        self.load('A', '2026-10-25T03')
        self.assertEqual(self.ids('fact_demand'), {'d1', 'd3'})
        self.assertEqual(self.ids('fact_allocation'), {'d1-alloc', 'd3-alloc'})
        statuses = [r[0] for r in self.db.execute(
            "SELECT status FROM etl.reconciliation WHERE source='planning'")]
        self.assertTrue(statuses and all(s.endswith('_MATCH') for s in statuses), statuses)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM etl.reload_request").fetchone()[0], 0)

    def test_order_is_checked_per_portfolio(self):
        self.load('A', '2026-10-25T02')
        self.load('B', '2026-10-25T02')  # newer dataAsOf than A
        self.load('A', '2026-10-25T02')  # replay of A in the same slot is accepted
        checkpoint = json.loads(self.db.execute(
            "SELECT value FROM etl.checkpoint WHERE source='planning:A'").fetchone()[0])
        self.assertEqual(checkpoint['batchId'], 'batch-1')
        newer = self.load('A', '2026-10-25T03')
        stale = copy.deepcopy(self.owner.batches['batch-1'])
        with self.assertRaisesRegex(Rejected, 'OUT_OF_ORDER'):
            load(self.db, 'planning', lambda: ({k: [] for k in KINDS}, 'batch-1',
                                               stale['manifest']['dataAsOf'], None), scope='A')
        self.assertEqual(newer['status'], 'LOADED')

    def test_signal_is_completed_only_by_newer_batch(self):
        self.load('A', '2026-10-25T02')
        loaded = self.db.execute("SELECT value FROM etl.checkpoint WHERE source='planning:A'").fetchone()[0]
        as_of = json.loads(loaded)['dataAsOf']
        with self.db.transaction():
            self.db.execute("INSERT INTO etl.reload_request VALUES ('planning','a-project',?,'PlanActivated','PENDING')",
                            ('2026-10-25T01:30:00+00:00',))
            self.db.execute("INSERT INTO etl.reload_request VALUES ('planning','b-project',?,'PlanActivated','PENDING')",
                            ('2026-10-25T01:30:00+00:00',))
        complete_planning_requests(self.db, as_of, pending_planning_requests(self.db))
        state = dict(self.db.execute("SELECT aggregate_id,status FROM etl.reload_request").fetchall())
        self.assertEqual(state, {'a-project': 'COMPLETED', 'b-project': 'PENDING'})
        with self.db.transaction():
            self.db.execute("UPDATE etl.reload_request SET requested_at='2030-01-01T00:00:00+00:00' WHERE aggregate_id='b-project'")
        self.load('B', '2026-10-25T02')
        complete_planning_requests(self.db, as_of, pending_planning_requests(self.db))
        self.assertEqual(self.db.execute(
            "SELECT status FROM etl.reload_request WHERE aggregate_id='b-project'").fetchone()[0], 'PENDING')

    def test_only_active_plan_version_counts_in_current_figures(self):
        old, new = portfolio_rows('v1', ['old']), portfolio_rows('v2', ['new'])
        old[0]['data'].update(status='SUPERSEDED', projectId='p-1')
        new[0]['data'].update(projectId='p-1', versionNumber=2)
        self.owner.data['A'] = old + new
        self.load('A', '2026-10-25T02')
        # Both versions stay in the DWH for history ...
        self.assertEqual(self.ids('fact_demand'), {'old', 'new'})
        # ... but current planned and allocated hours come from ACTIVE only.
        rows = self.db.execute("SELECT id,required_hours,allocated_hours FROM dwh.cube_resources "
                               "WHERE id LIKE 'demand:%' OR id LIKE 'allocation:%' ORDER BY id").fetchall()
        self.assertEqual(rows, [('allocation:new-alloc', None, 8), ('demand:new', 40, None)])
        from report_engine import Engine
        engine = Engine(self.db)
        status = {r['record']: r['planStatus'] for r in engine.planning_rows('demand')}
        self.assertEqual(status, {'old': 'SUPERSEDED', 'new': 'ACTIVE'})

    def test_foreign_portfolio_batch_rejected(self):
        class Foreign(Owner):
            def request(self, path, params=None, body=None, idempotency_key=None):
                result = super().request(path, params, body, idempotency_key)
                if 'counts' in result:
                    result['portfolioId'] = 'B'
                return result
        with self.assertRaisesRegex(Rejected, 'FOREIGN_BATCH'):
            planning(Foreign(), 'A', '2026-10-25T02')


class IdempotentHttpRetry(unittest.TestCase):
    """The real Client: POST /exports carries the key and is retried with it."""

    def test_post_retried_with_same_key_after_503(self):
        seen = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                self.rfile.read(int(self.headers['Content-Length']))
                seen.append(self.headers.get('Idempotency-Key'))
                status, body = (503, {}) if len(seen) == 1 else (202, {'batchId': 'b-1'})
                payload = json.dumps(body).encode()
                self.send_response(status)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            client = Client('http://127.0.0.1:%d' % server.server_port, allow_http=True, interval=0)
            with patch('adapters.time.sleep'):
                result = client.request('/api/v1/exports', body={'portfolioId': 'A'},
                                        idempotency_key=export_key('A', '2026-10-25T02'))
            self.assertEqual(result, {'batchId': 'b-1'})
            self.assertEqual(len(seen), 2)
            self.assertEqual(seen[0], seen[1])
            self.assertEqual(seen[0], export_key('A', '2026-10-25T02'))
        finally:
            server.shutdown()
            server.server_close()

    def test_post_without_key_is_not_retried(self):
        calls = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                self.rfile.read(int(self.headers['Content-Length']))
                calls.append(1)
                self.send_response(503)
                self.send_header('Content-Length', '0')
                self.end_headers()

        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            client = Client('http://127.0.0.1:%d' % server.server_port, allow_http=True, interval=0)
            with patch('adapters.time.sleep'), self.assertRaisesRegex(Rejected, 'SOURCE_HTTP_503'):
                client.request('/api/v1/exports', body={'portfolioId': 'A'})
            self.assertEqual(len(calls), 1)
        finally:
            server.shutdown()
            server.server_close()


class JointRun(unittest.TestCase):
    """What the joint T-INT-08 run with Planning relies on (issue #147)."""

    def setUp(self):
        self.db = Database('sqlite::memory:')
        self.db.initialize()
        self.owner = Owner()

    def tearDown(self):
        self.db.close()

    def test_small_page_size_reads_every_page_and_rejects_an_oversized_one(self):
        """T-INT-08 reads the fixture batch with pageSize=2 across several cursor pages."""
        owner, asked = self.owner, []
        whole = owner.request

        def paged(path, params=None, body=None, idempotency_key=None):
            result = whole(path, params, body, idempotency_key)
            if path.endswith('/rows'):
                size, start = params['pageSize'], int(params.get('cursor') or 0)
                asked.append(size)
                more = start + size < len(result['items'])
                result = dict(result, items=result['items'][start:start + (size if size > 1 else 3)],
                              nextCursor=str(start + size) if more else None)
            return result
        owner.request = paged
        entities = planning_extract(owner, 'A', '2026-10-25T02', page_size=2)[0]
        self.assertEqual(asked, [2, 2, 2])  # A has 5 rows: plan, two demands, two allocations
        self.assertEqual(sum(map(len, entities.values())), 5)
        with self.assertRaisesRegex(Rejected, 'INVALID_BATCH_PAGE'):
            planning(owner, 'A', '2026-10-25T02', page_size=1)
        with self.assertRaises(ValueError):
            planning(owner, 'A', '2026-10-25T02', page_size=201)

    def test_expired_batch_is_named_and_explained(self):
        """Planning answers 409 with message BATCH_EXPIRED; any other 409 stays an HTTP code."""
        bodies = {'/api/v1/exports/old': {'code': 'CONFLICT', 'message': 'BATCH_EXPIRED'},
                  '/api/v1/exports/busy': {'code': 'CONFLICT', 'message': 'Код проекта занят'}}

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                raw = json.dumps(bodies[self.path]).encode()
                self.send_response(409)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            client = Client('http://127.0.0.1:%d' % server.server_port, allow_http=True, interval=0)
            with self.assertRaisesRegex(Rejected, '^BATCH_EXPIRED$'):
                load(self.db, 'planning', lambda: (client.request('/api/v1/exports/old'), None, None, None), scope='A')
            with self.assertRaisesRegex(Rejected, '^SOURCE_HTTP_409$'):
                client.request('/api/v1/exports/busy')
        finally:
            server.shutdown()
            server.server_close()
        status, code = self.db.execute("SELECT status, error_code FROM etl.batch WHERE source='planning'").fetchone()
        self.assertEqual((status, code), ('REJECTED', 'BATCH_EXPIRED'))
        from reasons import explain
        self.assertIn('просрочена', explain(code, 'planning'))
        self.assertIn('Planning System', explain(code, 'planning'))


if __name__ == '__main__':
    unittest.main()


class LiveReports(unittest.TestCase):
    def test_manager_scope_roles_transfer_and_manual_override(self):
        from etl import live_load
        from product_service import Service
        from report_engine import Scope, Problem, TL, QA
        from test_product import claims, PM, ADMIN, QUERY, MEMBER_1

        db = Database('sqlite::memory:')
        self.addCleanup(db.close)
        db.initialize()
        owner = Owner()
        portfolios = [dict(portfolioId=p, revision='1', projects={p.lower()+'-project': {
            'name':'Project '+p, 'trackerId':'tt-'+p, 'managerSubject':ADMIN}}) for p in ['A','B']]

        class LiveOwner:
            def request(self, path, *args, **kwargs):
                if path == '/api/v1/reporting/revisions':
                    return {'items': portfolios}
                return owner.request(path, *args, **kwargs)

        def sync():
            return live_load(db, LiveOwner(), 'planning')['changed']

        at = datetime.now(timezone.utc).isoformat()
        for source, entity in [('tracker','work-items'), ('qa','defects')]:
            load(db, source, lambda: ({entity: []}, at, at, None))
        db.execute('INSERT INTO app.user_scope VALUES (?,?,?,?)', (ADMIN,PM,'tt-A',''))
        self.assertEqual(sync(), 2)
        pm = Service(db, claims(ADMIN,[PM]))
        for rid in ['R-01','R-06','R-08','R-10']:
            options = pm.route('POST',f'reports/{rid}/options',QUERY)[1]['items']
            self.assertEqual([o['id'] for o in options], ['tt-A','tt-B'])
        self.assertEqual(pm.route('GET','reports')[1]['activeProjectCount'], 2)
        for role in [TL,QA]:
            with self.assertRaises(Problem):
                Scope(db,claims(ADMIN,[role]),'R-08')
        # A transfer revokes only the automatic grant, including for direct queries.
        for p in portfolios:
            p['revision'] = '2'
            next(iter(p['projects'].values()))['managerSubject'] = MEMBER_1
        self.assertEqual(sync(), 2)
        self.assertEqual(Scope(db,claims(ADMIN,[PM]),'R-01').projects, {'tt-A'})
        self.assertEqual(Scope(db,claims(MEMBER_1,[PM]),'R-01').projects, {'tt-A','tt-B'})
        with self.assertRaises(Problem) as denied:
            pm.route('POST','reports/R-01/query',dict(QUERY,params=dict(QUERY['params'],projectIds=['tt-B'])))
        self.assertEqual(denied.exception.status,403)
        # Losing a portfolio and returning with the same digest must restore its grant.
        other = portfolios.pop()
        self.assertEqual(sync(), 0)
        self.assertEqual(Scope(db,claims(MEMBER_1,[PM]),'R-01').projects, {'tt-A'})
        portfolios.append(other)
        self.assertEqual(sync(), 1)
        self.assertEqual(Scope(db,claims(MEMBER_1,[PM]),'R-01').projects, {'tt-A','tt-B'})
        portfolios[1]['projects']['b-project'].pop('trackerId')
        portfolios[1]['revision'] = '3'
        self.assertEqual(sync(), 1)
        self.assertEqual(Scope(db,claims(MEMBER_1,[PM]),'R-01').projects, {'tt-A'})
        owner.data['A'] = []
        portfolios[0].update(revision='4', projects={})
        self.assertEqual(sync(), 1)
        with self.assertRaises(Problem):
            Scope(db,claims(MEMBER_1,[PM]),'R-01')
        self.assertEqual(db.execute('SELECT project_id FROM app.user_scope').fetchall(), [('tt-A',)])

    def test_multiple_portfolios_current_version_links_scope_and_archive(self):
        from etl import live_load
        from product_service import Service
        from test_product import claims, PM, ADMIN, QUERY

        db = Database('sqlite::memory:')
        self.addCleanup(db.close)
        db.initialize()
        owner = Owner()
        portfolios = [dict(portfolioId=p, revision='1', projects={p.lower()+'-project': {
            'name': 'Project '+p, 'trackerId': 'tt-'+p}}) for p in ['A', 'B']]
        historical = copy.deepcopy(owner.data['A'][0])
        historical['entityId'] = historical['data']['id'] = 'z-history'
        historical['data'].update(status='SUPERSEDED', items=[], demands=[], allocations=[])
        owner.data['A'].append(historical)

        class LiveOwner:
            def request(self, path, *args, **kwargs):
                if path == '/api/v1/reporting/revisions':
                    return {'items': portfolios}
                return owner.request(path, *args, **kwargs)

        def sync():
            return live_load(db, LiveOwner(), 'planning')['changed']

        self.assertEqual(sync(), 2)
        self.assertEqual(sync(), 0)
        self.assertEqual(owner.posts, 2)
        self.assertEqual(db.execute('SELECT COUNT(*) FROM dwh.plan_version').fetchone()[0], 3)
        at = datetime.now(timezone.utc).isoformat()
        load(db, 'tracker', lambda: ({'work-items': []}, at, at, None))
        analyst = Service(db, claims())
        self.assertEqual(analyst.route('GET','reports')[1]['activeProjectCount'], 2)
        db.execute("INSERT INTO app.user_scope VALUES (?,?,?,?)", (ADMIN,PM,'tt-A',''))
        scoped = Service(db, claims(ADMIN,[PM]))
        self.assertEqual(scoped.route('GET','reports')[1]['activeProjectCount'], 1)
        self.assertEqual(scoped.route('POST','reports/R-06/options',QUERY)[1]['items'],
                         [{'id':'tt-A','label':'Project A'}])
        original = owner.data['A']
        owner.data['A'] = []
        portfolios[0].update(revision='2', projects={})
        self.assertEqual(sync(), 1)
        self.assertEqual(scoped.route('GET','reports')[1]['activeProjectCount'], 0)
        self.assertEqual(analyst.route('GET','reports')[1]['activeProjectCount'], 1)
        self.assertEqual(sync(), 0)

        owner.data['A'] = original
        portfolios[0].update(revision='1', projects={'a-project': {'name':'Project A','trackerId':'tt-A'}})
        self.assertEqual(sync(), 1)
        self.assertEqual(analyst.route('GET','reports')[1]['activeProjectCount'], 2)
