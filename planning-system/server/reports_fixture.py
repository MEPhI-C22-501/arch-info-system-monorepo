"""Isolated development-only Reports portfolio. Never alters business portfolios."""
import copy
import hashlib
import json
import os
from datetime import datetime, timedelta, timezone
from . import storage as db
from .auth import REPORTS_FIXTURE_PORTFOLIO as PORT
from .seed import stable

PID=stable('reports-fixture-project')
EXPIRED=stable('reports-fixture-expired')

def prepare(advance=False):
    if os.environ.get('APP_ENV')!='development' or os.environ.get('AUTH_MODE')!='demo':
        raise RuntimeError('Reports fixture requires development + demo; not available in OIDC/shared production')
    with db.engine.begin() as c:
        portfolio=db.find(c,'portfolio',PORT)
        if portfolio and portfolio['data'].get('fixture')!='T-INT-08':raise RuntimeError('Fixture portfolio is occupied')
        if not portfolio:
            db.put(c,'portfolio',{'id':PORT,'code':'T-INT-08','name':'Reports acceptance fixture','status':'ACTIVE','ownerSubject':'demo-R-01','fixture':'T-INT-08'},PORT)
            db.put(c,'project',{'id':PID,'portfolioId':PORT,'programId':None,'code':'REPORTS-FIXTURE','name':'Reports fixture','goal':'Synthetic acceptance data','managerSubject':'demo-R-03','revision':1,'priority':1,'status':'ACTIVE','activePlanVersionId':None,'hourBudgetCents':None},PORT,PID)
            for version in (1,2):make_plan(c,version,'SUPERSEDED' if version==1 else 'ACTIVE')
            for i in range(10):
                day=datetime(2026,10,5,tzinfo=timezone.utc)+timedelta(days=i if i<5 else i+2)
                identifier=stable('reports-fixture-availability-'+str(i))
                db.put(c,'availability',{'id':identifier,'employeeId':'employees/demo-1','date':day.date().isoformat(),'calendarCode':'fixture','timeZone':'Europe/Moscow','nominalHours':8,'absenceHours':0,'availableHours':8,'status':'DRAFT' if i==0 else 'CONFIRMED'},PORT)
        if advance:
            project=copy.deepcopy(db.find(c,'project',PID)['data'])
            active=copy.deepcopy(db.find(c,'plan',project['activePlanVersionId'])['data'])
            active['status']='SUPERSEDED';active['revision']+=1;db.put(c,'plan',active,PORT,PID)
            make_plan(c,active['versionNumber']+1,'ACTIVE')
        if not db.find(c,'batch',EXPIRED):
            expired=(datetime.now(timezone.utc)-timedelta(hours=25)).isoformat().replace('+00:00','Z')
            scopes={'reports.read','reports.export'}
            db.put(c,'batch',{'id':EXPIRED,'batchId':EXPIRED,'portfolioId':PORT,'schemaVersion':'1.0.0','status':'READY','dataAsOf':expired,'expiresAt':expired,'counts':[],'rows':[],'scopeHash':hashlib.sha256(json.dumps(sorted(scopes)).encode()).hexdigest()},PORT)
        plans=db.all_rows(c,'plan',PORT)
        return {'portfolioId':PORT,'projectId':PID,'expiredBatchId':EXPIRED,'pageSize':2,
                'counts':{'plan':len(plans),'demand':2*len(plans),'allocation':3*len(plans),'availability':10,'forecast':2},
                'activeVersion':max(r['data']['versionNumber'] for r in plans),'activeDemandHours':6,'activeAllocationHoursWithoutCancelled':6,
                'tokens':{'withoutCost':'demo-S-06','withCost':'demo-S-06-cost'},'mode':'development fixture, not shared-stand acceptance'}


def make_plan(c,version,status):
    identifier=stable('reports-fixture-plan-'+str(version));item=stable('reports-fixture-item-'+str(version))
    demands=[{'id':stable(f'reports-fixture-demand-{version}-{week}'),'planItemId':item,'roleCode':'developer','gradeCode':'middle','periodStart':'2026-10-05' if week==0 else '2026-10-12','periodEnd':'2026-10-09' if week==0 else '2026-10-16','hours':3} for week in (0,1)]
    allocations=[{'id':stable(f'reports-fixture-allocation-{version}-{i}'),'demandId':demands[0 if i==0 else 1]['id'],'employeeId':'employees/demo-1','date':['2026-10-05','2026-10-12','2026-10-13'][i],'hours':1 if i==2 else 3,'status':['CONFIRMED','PROPOSED','CANCELLED'][i]} for i in range(3)]
    plan={'id':identifier,'projectId':PID,'name':'Synthetic Reports plan','planningMode':'ANNUAL','horizonStart':'2026-10-05','horizonEnd':'2026-12-31','items':[{'id':item,'logicalItemId':stable('reports-fixture-logical'),'parentItemId':None,'type':'FEATURE','name':'Two-week fixture work','start':'2026-10-05','finish':'2026-10-16','plannedHours':6}],
          'dependencies':[],'demands':demands,'allocations':allocations,'revision':1,'contentRevision':1,'reviewRound':0,'kind':'PLAN','baseVersionId':None,'versionNumber':version,'status':status,'dataAsOf':db.now(),'baselineBudget':18000,'currencyCode':'RUB','reviewers':[],'decisions':[]}
    db.put(c,'plan',plan,PORT,PID)
    if status=='ACTIVE':
        project=copy.deepcopy(db.find(c,'project',PID)['data']);project['activePlanVersionId']=identifier;project['revision']+=1;db.put(c,'project',project,PORT,PID)
        for quality in ['PARTIAL','COMPLETE']:
            db.put(c,'forecast',{'id':stable('reports-fixture-forecast-'+quality),'planVersionId':identifier,'calculatedAt':db.now(),'dataAsOf':db.now(),'forecastFinish':None,'remainingHours':8,'estimatedTotalCost':None if quality=='PARTIAL' else 20000,'budgetAdjustment':None if quality=='PARTIAL' else 2000,'currencyCode':'RUB','quality':quality,'missingInputs':['RATE'] if quality=='PARTIAL' else [],'fixture':True},PORT,PID)
