"""Independent report totals, role boundaries, export safety and durable delivery."""
import io
import json
import os
import sys
import time
import unittest
import uuid
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from db import Database
from demo import MEMBER_1, MEMBER_2
from product_fixture import business_fixture
from product_service import Service, tick
from product_store import audit, local_principal, remember
from report_engine import Engine, Scope, Problem, PM, TL, QA, MB, AN, AD, source_freshness
from etl import load, now, transform_time_logs
from delivery import encode, next_run

SUBJECTS={'member1':MEMBER_1,'member2':MEMBER_2}
ADMIN='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
QUERY={'params':{'periodFrom':'2026-10-01','periodTo':'2026-10-31'},'slice':['project']}


def claims(subject=ADMIN,roles=None):
    return {'sub':subject,'exp':int(time.time())+3600,'resource_access':{'reports':{'roles':roles if roles is not None else [AN,AD]}},'scope':''}


def seed(db):
    data=business_fixture(SUBJECTS)
    for source in ['tracker','planning','qa','reference']:
        entities=data[source];facts=transform_time_logs(entities['time-logs'],entities['work-items']) if source=='tracker' else None
        value=now();load(db,source,lambda e=entities,f=facts,s=value:(e,s,s,f))
    with db.transaction():
        for subject in SUBJECTS.values(): db.execute('INSERT INTO app.subject_binding VALUES (?,?) ON CONFLICT DO NOTHING',(subject,subject))
        for link in data['links']: db.execute('INSERT INTO app.entity_link VALUES (?,?,?)',link)
        for c in [claims(),claims(MEMBER_1,[MB]),claims(MEMBER_2,[MB])]: remember(db,c)
        from star import refresh
        refresh(db,now())
    return data


class Product(unittest.TestCase):
    def setUp(self):
        self.db=Database('sqlite::memory:');self.db.initialize();self.data=seed(self.db)
        self.admin=claims();self.member=claims(MEMBER_1,[MB]);self.service=Service(self.db,self.admin)

    def tearDown(self): self.db.close()

    def query(self,rid,query=None,c=None): return Engine(self.db).query(rid,c or self.admin,query or QUERY)

    def test_all_eleven_reports_independent_metric_values(self):
        result={f'R-{n:02d}':self.query(f'R-{n:02d}') for n in range(1,12)}
        self.assertEqual(result['R-01']['totals']['M-01'],11.25)
        self.assertEqual(result['R-02']['totals']['M-11'],12)
        self.assertEqual(result['R-03']['totals'],{'M-01':11.25,'M-02':10,'M-03':-1.25,'M-06':100,'taskCount':1})
        self.assertEqual(result['R-04']['totals']['M-05'],0)
        self.assertEqual(result['R-05']['totals']['M-12'],{'opened':1,'closed':1,'remaining':1})
        self.assertEqual(result['R-05']['totals']['M-13'],2)
        self.assertEqual(result['R-06']['totals']['M-04'],1.25)
        self.assertEqual(result['R-06']['totals']['M-07'],1.5625)
        self.assertEqual(result['R-06']['totals']['crossCheckFinish'],'2026-10-31')
        self.assertIsNone(result['R-06']['totals']['M-08'])
        self.assertNotIn('budgetVarianceMoney',result['R-06']['totals'])
        self.assertEqual(result['R-07']['totals']['M-14'],100)
        self.assertEqual(result['R-07']['totals']['M-15'],100)
        self.assertEqual(result['R-08']['totals']['M-12']['remaining'],1)
        self.assertIsNone(result['R-09']['totals']['M-16'])
        self.assertEqual(result['R-09']['totals']['M-17'],100)
        self.assertEqual(result['R-10']['totals']['M-18']['cycleMedian'],3)
        self.assertEqual(result['R-10']['totals']['M-19']['throughput'],{'2026-W40':1})
        self.assertEqual(result['R-11']['totals']['M-20'],{'errorPercent':12.5,'correctionCoefficient':1.125,'eligibleTasks':1})
        for value in result.values(): json.dumps(value,allow_nan=False)

    def test_admin_is_not_a_business_role_and_member_cannot_query_resources(self):
        for c,rid in [(claims(ADMIN,[AD]),'R-01'),(self.member,'R-02'),(self.member,'R-06')]:
            with self.assertRaises(Problem) as denied: self.query(rid,c=c)
            self.assertEqual(denied.exception.status,403)
        self.assertEqual(self.query('R-01',c=self.member)['totals']['M-01'],3.75)
        other=claims(MEMBER_2,[MB]);self.assertEqual(self.query('R-03',c=other)['rows'],[])

    def test_dimensions_carry_source_names_and_options_stay_in_scope(self):
        label=lambda rid,s:[r[s]['label'] for r in self.query(rid,dict(QUERY,slice=[s]))['rows']]
        self.assertEqual(label('R-01','project'),['Демо-проект «Отчётность»'])
        self.assertEqual(sorted(label('R-01','employee')),['Иванова Анна','Петров Игорь'])
        self.assertEqual(label('R-03','iteration'),['Synthetic iteration'])
        self.assertIn('Synthetic task, 2026-10-01',label('R-01','record'))
        options=lambda c,s:Service(self.db,c).route('POST','reports/R-01/options',{'params':QUERY['params'],'slice':[s]})[1]['items']
        self.assertEqual([o['label'] for o in options(self.admin,'employee')],['Иванова Анна','Петров Игорь'])
        self.assertEqual(options(self.member,'employee'),[{'id':MEMBER_1,'label':'Иванова Анна'}])
        for body in [{'params':QUERY['params'],'slice':['project','employee']},{'params':QUERY['params'],'slice':['project'],'path':[]}]:
            with self.assertRaises(Problem): self.service.route('POST','reports/R-01/options',body)
        with self.assertRaises(Problem) as denied: Service(self.db,self.member).route('POST','reports/R-02/options',{'params':QUERY['params'],'slice':['project']})
        self.assertEqual(denied.exception.status,403)
        with self.db.transaction(): _,job,_=self.service.route('POST','exports',{'reportId':'R-01','query':QUERY,'format':'csv'})
        self.assertEqual(self.service.route('GET','exports/'+job['exportId'])[1]['query'],QUERY)

    def test_etl_journal_for_analyst_and_admin_manual_load_for_admin_only(self):
        analyst=Service(self.db,claims(ADMIN,[AN]))
        status,batches,_=analyst.route('GET','etl/batches',params={'source':'task-tracker'})
        self.assertEqual(status,200);self.assertEqual(batches['total'],1)
        # Task and project, six time logs, iteration, two history entries, two statuses.
        self.assertEqual({k:batches['items'][0][k] for k in ['source','status','rows','error']},{'source':'task-tracker','status':'LOADED','rows':13,'error':None})
        self.assertEqual(analyst.route('GET','etl/batches',params={'status':'REJECTED'})[1]['items'],[])
        checks=analyst.route('GET','etl/reconciliations',params={'source':'task-tracker'})[1]['items']
        self.assertTrue(checks);self.assertTrue(all(c['mode']=='SOURCE' and c['result']=='MATCH' for c in checks))
        for c,call in [(self.member,('GET','etl/batches')),(claims(ADMIN,[AN]),('POST','etl/loads',{'source':'qa-system'}))]:
            with self.assertRaises(Problem) as denied: Service(self.db,c).route(*call)
            self.assertEqual(denied.exception.status,403)
        for bad in [{'source':'nowhere'},{'source':'qa-system','kind':'FULL'},[]]:
            with self.assertRaises(Problem): self.service.route('POST','etl/loads',bad)
        with self.db.transaction(): status,request,_=self.service.route('POST','etl/loads',{'source':'qa-system'})
        self.assertEqual((status,request['status'],request['reason']),(202,'PENDING','MANUAL_LOAD'))
        with self.assertRaises(Problem) as twice: self.service.route('POST','etl/loads',{'source':'qa-system'})
        self.assertEqual(twice.exception.status,409)
        self.assertEqual(analyst.route('GET','etl/loads')[1]['items'][0]['status'],'PENDING')
        from etl import complete_reload_requests
        complete_reload_requests(self.db,'qa',now())
        self.assertEqual(analyst.route('GET','etl/loads',params={'source':'qa-system'})[1]['items'][0]['status'],'COMPLETED')

    def test_defect_links_to_the_tracker_bug_by_external_defect_id(self):
        # Task Tracker, #159 10.11.2026: a bug from QA is WorkItemCreated with type BUG and externalDefectId.
        from star import refresh
        defect=self.data['qa']['defects'][0]['id']
        tracker=dict(self.data['tracker'])
        bug=dict(tracker['work-items'][0],id=str(uuid.uuid4()),type='BUG',title='Ошибка из QA',externalSource='qa-system',externalDefectId=defect)
        tracker['work-items']=tracker['work-items']+[bug]
        facts=transform_time_logs(tracker['time-logs'],tracker['work-items']);value=now()
        load(self.db,'tracker',lambda:(tracker,value,value,facts))
        with self.db.transaction(): refresh(self.db,now())
        linked=self.db.execute('SELECT COUNT(*) FROM dwh.dim_defect WHERE defect_id=? AND tt_work_item_id=?',(defect,bug['id'])).fetchone()[0]
        self.assertGreaterEqual(linked,1)

    def test_reference_codes_grade_and_dismissed_employee(self):
        # Reference Manager, #201: a dismissed employee stays (employment_state), grade comes from the
        # current assignment, project roles and grades are matched to Planning facts by their code.
        employees=[dict(self.data['reference']['employees'][0]),
                   {'id':9,'family_name':'Уволенная','given_name':'Ольга','org_unit_id':1,'grade_id':1,
                    'employment_state':'DISMISSED','dismissal_date':'2026-10-15','account_state':'DISABLED','is_deleted':False}]
        value=now();load(self.db,'reference',lambda:(dict(self.data['reference'],employees=employees),value,value,None))
        rows=dict(self.db.execute("SELECT employee_id,is_active FROM dwh.dim_employee WHERE is_current=1 AND employee_key<>-1").fetchall())
        self.assertEqual((rows['1'],rows['9']),(1,0))
        grade=self.db.execute("SELECT grade FROM dwh.dim_employee WHERE is_current=1 AND employee_id='1'").fetchone()[0]
        self.assertEqual(grade,'middle')
        linked=self.db.execute('SELECT COUNT(*) FROM dwh.fact_demand f JOIN dwh.dim_project_role r ON r.project_role_key=f.project_role_key '
                               "WHERE r.role_code='developer'").fetchone()[0]
        self.assertGreaterEqual(linked,1)
        roles={r['role']['label'] for r in self.query('R-02',dict(QUERY,slice=['role']))['rows']}
        self.assertIn('Разработчик',roles)

    def test_project_scope_mapping_and_drilldown_never_expand_access(self):
        project=self.data['tracker']['work-items'][0]['projectId']
        c=claims(ADMIN,[PM])
        with self.assertRaises(Problem): self.query('R-01',c=c)
        with self.db.transaction(): self.db.execute('INSERT INTO app.user_scope VALUES (?,?,?,?)',(ADMIN,PM,project,''))
        self.assertEqual(self.query('R-01',c=c)['totals']['M-01'],11.25)
        bad={'params':dict(QUERY['params'],projectIds=['foreign']),'slice':['project']}
        with self.assertRaises(Problem): self.query('R-01',bad,c)
        detail=dict(QUERY,path=[{'slice':'project','id':project}],slice=['record'])
        self.assertEqual(len(self.query('R-01',detail,c)['rows']),6)
        tl=claims(ADMIN,[TL])
        with self.db.transaction(): self.db.execute('INSERT INTO app.user_scope VALUES (?,?,?,?)',(ADMIN,TL,project,''))
        with self.assertRaises(Problem): self.query('R-11',dict(QUERY,slice=['employee']),tl)

    def test_unknown_mapping_history_and_source_do_not_become_zero(self):
        with self.db.transaction(): self.db.execute("DELETE FROM app.entity_link WHERE kind='planning-project'")
        value=self.query('R-06');self.assertIn('MISSING_MAPPING:planning-project',value['notes'])
        with self.db.transaction(): self.db.execute("DELETE FROM etl.source_state WHERE source='qa'")
        with self.assertRaises(Problem) as unknown: self.query('R-05')
        self.assertEqual(unknown.exception.code,'SOURCE_NOT_LOADED')

    def test_schema_validation_period_comparison_and_empty_data(self):
        for query in [dict(QUERY,slice=['SQL; DROP TABLE']),{'params':{}},dict(QUERY,path='bad'),dict(QUERY,params={'periodFrom':'2026-10-31','periodTo':'2026-10-01'})]:
            with self.assertRaises(Problem): self.query('R-01',query)
        result=self.query('R-01',dict(QUERY,compareWithPrevious=True))
        self.assertIsNone(result['comparison']['delta'])
        self.assertEqual(self.query('R-01',{'params':{'periodFrom':'2020-01-01','periodTo':'2020-01-02'}})['rows'],[])

    def test_planning_freshness_respects_daily_schedule_and_overdue_signals(self):
        current = datetime(2026, 12, 6, 12, tzinfo=timezone.utc)
        loaded = current - timedelta(hours=4)
        with self.db.transaction():
            self.db.execute("UPDATE etl.source_state SET data_as_of=?,loaded_at=? WHERE source='planning'", (loaded.isoformat(), loaded.isoformat()))
        fresh = source_freshness(self.db, 'planning', current)
        self.assertEqual((fresh['state'], fresh['thresholdSeconds']), ('FRESH', 86_400))
        from events import reload_request
        with self.db.transaction():
            reload_request(self.db, 'planning', '*', (current - timedelta(hours=2)).isoformat(), 'PLAN_ACTIVATED')
        self.assertEqual(source_freshness(self.db, 'planning', current)['state'], 'STALE')

    def test_object_export_authorization_integrity_and_expiration(self):
        with patch.dict(os.environ, {'REPORTS_S3_BUCKET': 'reports-test'}), patch('export_files.storage') as storage:
            s3 = storage.return_value
            with self.db.transaction():
                key = self.service.create_export('R-01', QUERY, 'csv')
            tick(self.db)
            object_ref = {'Bucket': 'reports-test', 'Key': f'exports/{key}'}
            arguments = s3.put_object.call_args.kwargs
            self.assertEqual(arguments['Key'], object_ref['Key'])
            self.assertIsNone(self.db.execute('SELECT file_data FROM app.export_job WHERE id=?', (key,)).fetchone()[0])
            with self.assertRaises(Problem) as denied:
                Service(self.db, self.member).download(key)
            self.assertEqual(denied.exception.status, 404)
            s3.get_object.assert_not_called()
            s3.get_object.return_value = {'Body': io.BytesIO(arguments['Body'])}
            self.assertEqual(self.service.download(key)[0], arguments['Body'])
            s3.get_object.return_value = {'Body': io.BytesIO(b'incomplete transfer')}
            with self.assertRaises(Problem) as invalid:
                self.service.download(key)
            self.assertEqual(invalid.exception.code, 'FILE_INTEGRITY_ERROR')
            tick(self.db, now=datetime(2100, 1, 1, tzinfo=timezone.utc))
            s3.delete_object.assert_called_once_with(**object_ref)
            self.assertEqual(self.service.export(key)['status'], 'EXPIRED')

    def test_export_owner_ttl_scope_changes_and_formula_safety(self):
        with self.db.transaction(): key=self.service.create_export('R-01',QUERY,'xlsx')
        tick(self.db)
        raw,headers=self.service.download(key)
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            self.assertIn('xl/worksheets/sheet1.xml',z.namelist())
            self.assertNotIn('<f>',z.read('xl/worksheets/sheet1.xml').decode())
        with self.assertRaises(Problem) as other: Service(self.db,self.member).download(key)
        self.assertEqual(other.exception.status,404)
        with self.db.transaction(): self.db.execute("UPDATE app.export_job SET expires_at='2000-01-01T00:00:00+00:00' WHERE id=?",(key,))
        with self.assertRaises(Problem) as expired: self.service.download(key)
        self.assertEqual(expired.exception.status,410)
        result=self.query('R-01');result['rows'][0]['project']['label']=' \t=HYPERLINK("x")'
        csv,_=encode(result,QUERY,ADMIN,'csv');self.assertIn(b"' \t=HYPERLINK",csv)
        with self.db.transaction():
            member_key=Service(self.db,self.member).create_export('R-01',QUERY,'csv')
        tick(self.db)
        with self.db.transaction(): self.db.execute('DELETE FROM app.subject_binding WHERE subject=?',(MEMBER_1,))
        with self.assertRaises(Problem): Service(self.db,self.member).download(member_key)

    def test_subscription_each_recipient_rechecked_and_owner_revocation_pauses(self):
        payload={'reportId':'R-01','query':QUERY,'schedule':'0 9 * * 1','format':'csv','recipients':[MEMBER_1,MEMBER_2]}
        with self.db.transaction():
            _,created,_=self.service.route('POST','subscriptions',payload)
            self.db.execute("UPDATE app.subscription SET next_run_at='2026-10-01T00:00:00+00:00' WHERE id=?",(created['subscriptionId'],))
            self.db.execute('UPDATE app.principal SET enabled=0 WHERE subject=?',(MEMBER_2,))
        tick(self.db)
        delivered=json.loads(self.db.execute('SELECT payload FROM app.delivery').fetchone()[0])
        self.assertEqual(delivered['delivered'],[MEMBER_1]);self.assertEqual(delivered['skipped'][0]['recipient'],MEMBER_2)
        files=self.db.execute('SELECT id FROM app.export_job WHERE owner_sub=?',(MEMBER_1,)).fetchall()
        self.assertEqual(len(files),1)
        raw,_=Service(self.db,self.member).download(files[0][0]);self.assertIn(b'3.75',raw);self.assertNotIn(b'11.25',raw)
        with self.db.transaction():
            self.db.execute('UPDATE app.principal SET enabled=0 WHERE subject=?',(ADMIN,))
            self.db.execute("UPDATE app.subscription SET next_run_at='2026-10-01T00:00:00+00:00'")
        tick(self.db)
        self.assertEqual(self.db.execute('SELECT status FROM app.subscription').fetchone()[0],'PAUSED')

    def test_subscription_version_ownership_and_cron_timezone(self):
        payload={'reportId':'R-01','query':QUERY,'schedule':'0 9 * * 1','format':'csv','recipients':[MEMBER_1]}
        with self.db.transaction(): _,created,_=self.service.route('POST','subscriptions',payload)
        key=created['subscriptionId']
        with self.assertRaises(Problem) as stale: self.service.route('PATCH','subscriptions/'+key,{'status':'PAUSED'},headers={'If-Match':'0'})
        self.assertEqual(stale.exception.status,409)
        with self.db.transaction(): status,updated,_=self.service.route('PATCH','subscriptions/'+key,{'status':'PAUSED'},headers={'If-Match':'1'})
        self.assertEqual(updated['version'],'2')
        with self.assertRaises(Problem): Service(self.db,self.member).subscription(key)
        self.assertEqual(next_run('0 9 * * 1',datetime(2026,10,4,tzinfo=timezone.utc)),'2026-10-05T06:00:00+00:00')

    def test_audit_is_append_only_and_views_are_owned(self):
        with self.db.transaction(): audit(self.db,ADMIN,'QUERY','R-01',QUERY)
        for sql in ["UPDATE app.audit_log SET result='changed'",'DELETE FROM app.audit_log']:
            with self.assertRaises(Exception),self.db.transaction(): self.db.execute(sql)
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM app.audit_log').fetchone()[0],1)
        with self.db.transaction(): _,view,_=self.service.route('POST','views',{'reportId':'R-01','name':'<img src=x>','query':QUERY})
        with self.assertRaises(Problem): Service(self.db,self.member).route('GET','views/'+view['viewId'])

    def test_approved_config_and_owner_ceiling_do_not_widen_delivery(self):
        from configure_product import apply
        recipient='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
        project=self.data['tracker']['work-items'][0]['projectId']
        apply(self.db,{'scopes':[{'subject':ADMIN,'role':PM,'projectId':project}]})
        with self.db.transaction():
            remember(self.db,claims(ADMIN,[PM]));remember(self.db,claims(recipient,[AN]))
            self.db.execute('INSERT INTO dwh.fact_time_log(id,user_id,project_id,work_item_id,logged_date,hours_cents) VALUES (?,?,?,?,?,?)',('foreign-log',MEMBER_1,'foreign-project',None,'2026-10-01',100000))
        owner=Service(self.db,claims(ADMIN,[PM]))
        payload={'reportId':'R-01','query':QUERY,'schedule':'0 9 * * 1','format':'csv','recipients':[recipient]}
        with self.db.transaction():
            _,subscription,_=owner.route('POST','subscriptions',payload)
            self.db.execute("UPDATE app.subscription SET next_run_at='2026-10-01T00:00:00+00:00'")
        tick(self.db)
        job=self.db.execute('SELECT id FROM app.export_job WHERE owner_sub=?',(recipient,)).fetchone()[0]
        raw,_=Service(self.db,claims(recipient,[AN])).download(job)
        self.assertIn(b'11.25',raw);self.assertNotIn(b'foreign-project',raw)
        apply(self.db,{'disableSubjects':[recipient]})
        with self.assertRaises(Problem): Service(self.db,claims(recipient,[AN]))
        apply(self.db,{'enableSubjects':[recipient]})
        self.assertTrue(Service(self.db,claims(recipient,[AN])))

    def test_velocity_window_and_terminal_subscription(self):
        query=dict(QUERY,params=dict(QUERY['params'],velocityWeeks=1))
        self.assertEqual(self.query('R-06',query)['totals']['M-07'],0)
        for value in [0,53,True]:
            with self.assertRaises(Problem): self.query('R-06',dict(QUERY,params=dict(QUERY['params'],velocityWeeks=value)))
        payload={'reportId':'R-01','query':QUERY,'schedule':'0 9 * * 1','format':'csv','recipients':[MEMBER_1]}
        with self.db.transaction():
            _,subscription,_=self.service.route('POST','subscriptions',payload)
            self.service.route('DELETE','subscriptions/'+subscription['subscriptionId'])
        with self.assertRaises(Problem) as terminal:
            self.service.route('PATCH','subscriptions/'+subscription['subscriptionId'],{'status':'ACTIVE'},headers={'If-Match':'2'})
        self.assertEqual(terminal.exception.status,409)

    def test_money_from_owner_contract_requires_cost_permission(self):
        forecast=self.data['planning']['forecast'][0]
        forecast['data'].update(estimatedTotalCost=100,budgetAdjustment=-12.5,currencyCode='RUB')
        with self.db.transaction():
            self.db.execute("UPDATE dwh.source_record SET payload=? WHERE source='planning' AND entity='forecast'",(json.dumps(forecast),))
        from star import refresh
        with self.db.transaction(): refresh(self.db,now())
        hidden=self.query('R-06');self.assertNotIn('M-09',hidden['totals'])
        allowed=dict(self.admin,scope='cost.read')
        self.assertEqual(self.query('R-06',c=allowed)['totals']['M-09'],-12.5)
        self.assertEqual(self.query('R-06',c=allowed)['totals']['estimatedTotalCost'],100)

    def test_cost_permission_in_background_and_after_revocation(self):
        # Review 5, item 7: money follows the current cost.read in the background delivery and in the download.
        forecast=self.data['planning']['forecast'][0]
        forecast['data'].update(estimatedTotalCost=100,budgetAdjustment=-12.5,currencyCode='RUB')
        with self.db.transaction():
            self.db.execute("UPDATE dwh.source_record SET payload=? WHERE source='planning' AND entity='forecast'",(json.dumps(forecast),))
        from star import refresh
        with self.db.transaction(): refresh(self.db,now())
        rights={'cost':True}
        def current(subject):  # the current roles in Keycloak, as product_jobs.KeycloakDirectory reads them
            return {'sub':subject,'scope':'cost.read' if rights['cost'] else '','resource_access':{'reports':{'roles':[AN,AD]}}}
        owner=Service(self.db,dict(self.admin,scope='cost.read'),resolver=current)
        payload={'reportId':'R-06','query':QUERY,'schedule':'0 9 * * 1','format':'csv','recipients':[ADMIN]}
        with self.db.transaction():
            _,created,_=owner.route('POST','subscriptions',payload)
            self.db.execute("UPDATE app.subscription SET next_run_at='2026-10-01T00:00:00+00:00' WHERE id=?",(created['subscriptionId'],))
        tick(self.db,current)
        first,data=self.db.execute("SELECT id,file_data FROM app.export_job WHERE status='COMPLETED' ORDER BY created_at DESC").fetchone()
        self.assertIn(b'-12.5',bytes(data))
        rights['cost']=False
        # A token issued before the revocation still carries cost.read; the file is refused by the current roles.
        with self.assertRaises(Problem) as denied: owner.download(first)
        self.assertEqual(denied.exception.status,403)
        with self.db.transaction():
            self.db.execute("UPDATE app.subscription SET next_run_at='2026-10-01T00:00:00+00:00' WHERE id=?",(created['subscriptionId'],))
        tick(self.db,current)
        second,data=self.db.execute("SELECT id,file_data FROM app.export_job WHERE status='COMPLETED' ORDER BY created_at DESC").fetchone()
        self.assertNotEqual(second,first);self.assertNotIn(b'-12.5',bytes(data))
        # Without cost.read in the scope a request gets no money; oidc.claims_for drops the scope without the role.
        self.assertNotIn('M-09',self.query('R-06',c=dict(self.admin,scope=''))['totals'])

    def test_readiness_needs_every_source_and_explains_a_403(self):
        # Review 5, live run: an empty store is a non-working Reports; a 403 says which role is missing.
        from api import readiness
        ready,body=readiness(self.db);self.assertTrue(ready,body)
        with self.db.transaction():
            self.db.execute("DELETE FROM etl.source_state WHERE source='reference'")
            self.db.execute("INSERT INTO etl.batch(id,source,status,started_at,completed_at,error_code) VALUES ('b-403','reference','REJECTED',?,?,'SOURCE_HTTP_403')",(now(),now()))
        ready,body=readiness(self.db)
        self.assertFalse(ready);self.assertEqual(body['status'],'not ready')
        self.assertFalse(body['sources']['reference']['loaded'])
        self.assertIn('не выдана роль reference-reader',body['sources']['reference']['lastRejection'])
        rejected=Service(self.db,claims(ADMIN,[AN])).route('GET','etl/batches',params={'status':'REJECTED'})[1]['items']
        self.assertEqual(rejected[0]['error'],'SOURCE_HTTP_403');self.assertIn('Роль выдаёт Infra',rejected[0]['reason'])

    def test_failed_encoder_does_not_poison_the_queue(self):
        with self.db.transaction(): key=self.service.create_export('R-01',QUERY,'csv')
        with patch('product_service.encode',side_effect=ValueError('not logged')): tick(self.db)
        self.assertEqual(self.service.export(key)['status'],'FAILED')
        with self.db.transaction(): key2=self.service.create_export('R-01',QUERY,'csv')
        tick(self.db);self.assertEqual(self.service.export(key2)['status'],'COMPLETED')

    def test_employee_account_user_id_is_the_subject_without_a_manual_link(self):
        # Reference Manager answer in #115: account_user_id = Keycloak sub, empty until the account exists.
        employees=[{'id':7,'family_name':'Petrova','given_name':'Anna','org_unit_id':5,'account_user_id':MEMBER_2,'is_deleted':False},
                   {'id':8,'name':'No account','org_unit_id':6,'account_user_id':'','is_deleted':False}]
        value=now();load(self.db,'reference',lambda:(dict(self.data['reference'],employees=employees),value,value,None))
        rows=dict(self.db.execute("SELECT employee_id,account_user_id FROM dwh.dim_employee WHERE is_current=1 AND employee_key<>-1").fetchall())
        self.assertEqual(rows['7'],MEMBER_2);self.assertIsNone(rows['8'])
        units={r['unit']['id'] for r in self.query('R-01',dict(QUERY,slice=['unit']))['rows']}
        self.assertIn('5',units);self.assertNotIn('6',units)


@unittest.skipUnless(os.getenv('REPORTS_TEST_DATABASE_URL'),'Native PostgreSQL runner required')
class PostgreSQLProduct(Product):
    def setUp(self):
        import psycopg
        from psycopg import sql
        from psycopg.conninfo import conninfo_to_dict,make_conninfo
        self.admin_connection=psycopg.connect(os.environ['REPORTS_TEST_DATABASE_URL'],autocommit=True)
        self.name='reports_product_'+uuid.uuid4().hex[:12]
        self.admin_connection.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(self.name)))
        self.db=Database(make_conninfo(**dict(conninfo_to_dict(os.environ['REPORTS_TEST_DATABASE_URL']),dbname=self.name)))
        self.db.initialize();self.data=seed(self.db);self.admin=claims();self.member=claims(MEMBER_1,[MB]);self.service=Service(self.db,self.admin)

    def tearDown(self):
        from psycopg import sql
        self.db.close();self.admin_connection.execute(sql.SQL('DROP DATABASE {} WITH (FORCE)').format(sql.Identifier(self.name)))
        self.admin_connection.close()

    def test_postgres_audit_update_delete_truncate_are_rejected(self):
        with self.db.transaction(): audit(self.db,ADMIN,'TEST')
        for query in ['DELETE FROM app.audit_log','UPDATE app.audit_log SET result=\'bad\'','TRUNCATE app.audit_log']:
            with self.assertRaises(Exception),self.db.transaction(): self.db.execute(query)
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM app.audit_log').fetchone()[0],1)


class ContractAndEncoders(unittest.TestCase):
    def test_report_results_match_openapi_and_no_html_sinks(self):
        import yaml
        from jsonschema import Draft202012Validator,FormatChecker
        root=Path(__file__).resolve().parents[3]
        contract=yaml.safe_load((root/'reports/api/openapi/v1/openapi.yaml').read_text())
        def convert(value):
            if isinstance(value,list): return [convert(v) for v in value]
            if not isinstance(value,dict): return value
            result={k:convert(v) for k,v in value.items()}
            if result.get('nullable') and 'type' in result: result['type']=[result['type'],'null']
            return result
        schema=convert({'$ref':'#/components/schemas/ReportResult','components':contract['components']})
        db=Database('sqlite::memory:');db.initialize()
        try:
            seed(db)
            for n in range(1,12): Draft202012Validator(schema,format_checker=FormatChecker()).validate(Engine(db).query(f'R-{n:02d}',claims(),QUERY))
        finally: db.close()
        sources=sorted((root/'reports/pilots/ui/src').rglob('*.ts*'))
        self.assertTrue(sources)
        for source in sources:
            script=source.read_text(encoding='utf-8')
            for sink in ['.innerHTML','.outerHTML','document.write','localStorage.setItem','dangerouslySetInnerHTML','eval(','new Function']:
                self.assertNotIn(sink,script,source.name)
            self.assertNotRegex(script,r'sessionStorage\.setItem\([^)]*token',source.name)

    def test_xlsx_xml_valid_and_dangerous_strings_stay_strings(self):
        from xml.etree import ElementTree
        db=Database('sqlite::memory:');db.initialize()
        try:
            seed(db);result=Engine(db).query('R-01',claims(),QUERY)
        finally: db.close()
        result['rows'][0]['project']['label']='=HYPERLINK("https://invalid")\ud800\ufffe'
        raw,_=encode(result,QUERY,ADMIN,'xlsx')
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            for name in z.namelist(): ElementTree.fromstring(z.read(name))
            sheet=z.read('xl/worksheets/sheet1.xml').decode()
            self.assertIn('=HYPERLINK',sheet);self.assertNotIn('<f>',sheet)
        for value in ['=cmd',' \t@SUM(1)','\ufeff+cmd','-cmd','\tdata']:
            result['rows'][0]['project']['label']=value
            raw,_=encode(result,QUERY,ADMIN,'csv')
            self.assertIn(("'"+value).encode(),raw)

class PlanningRevisionTotals(unittest.TestCase):
    setUp=Product.setUp
    tearDown=Product.tearDown
    query=Product.query
    def test_active_plan_40_then_48_keeps_actual_12_and_remaining(self):
        data=self.data
        plan=data['planning']['plan'][0]['data'];plan['status']='ACTIVE'
        data['planning']['demand'][0]['data']['hours']=40
        t=data['tracker']['work-items'][0];t['actualHours']=12
        # Put the accumulated 12 hours on one dated business record.
        data['tracker']['time-logs'][0]['hours']+=0.75
        for stage,need in enumerate([40,48]):
            data['planning']['demand'][0]['data']['hours']=need
            for source in ['tracker','planning']:
                value=now();entities=data[source];facts=transform_time_logs(entities['time-logs'],entities['work-items']) if source=='tracker' else None
                load(self.db,source,lambda e=entities,f=facts,s=value:(e,s,s,f))
            result=self.query('R-06')['totals']
            self.assertEqual((result['M-02'],result['M-01'],result['M-03']),(need,12,need-12))

    def test_partial_demand_period_is_prorated_by_calendar_days(self):
        result=self.query('R-02',{'params':{'periodFrom':'2026-10-01','periodTo':'2026-10-15'},'slice':['project']})
        self.assertAlmostEqual(result['totals']['demandHours'],20*15/31,places=3)
