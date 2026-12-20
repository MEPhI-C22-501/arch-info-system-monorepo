"""Scoped strategic planning. Same source records as Reports; no dependency on its API."""
from collections import defaultdict
from datetime import date,datetime,timedelta
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo
from fastapi import Request
from . import storage as db
from .auth import actor
from .domain import fail


def month_share(start,finish,value,year):
    start=date.fromisoformat(start);finish=date.fromisoformat(finish)
    days=(finish-start).days+1;result=[Decimal(0)]*12
    if days<=0:return result
    first=max(start,date(year,1,1));last=min(finish,date(year,12,31))
    while first<=last:
        result[first.month-1]+=Decimal(str(value))/days;first+=timedelta(days=1)
    return result


def annual(c,a,year,filters):
    from .ui_features import visible_projects,latest_plans,person_name
    versions=[r['data'] for r in db.all_rows(c,'plan') if r['portfolio_id'] in a.portfolios and not r['data'].get('discarded')]
    latest=latest_plans(c,versions);people={r['id']:dict(r['data']) for r in db.all_rows(c,'employee')}
    from .staff import source
    hr=source(c)
    observed=datetime.now(ZoneInfo('Europe/Moscow')).date().isoformat()
    for assignment in hr.get('assignments',[]):
        if not assignment.get('is_deleted') and assignment['start_date']<=observed<=(assignment.get('end_date') or observed):
            emp=people.get('employees/'+str(assignment['employee_id']))
            if emp is not None:emp['orgUnitId']=assignment['org_unit_id']
    plans=defaultdict(list)
    for v in versions:plans[v['projectId']].append(v)
    tasks=defaultdict(list)
    for r in db.all_rows(c,'task'):
        if r['portfolio_id'] in a.portfolios and not r['data'].get('isDeleted'):tasks[r['project_id']].append(r['data'])
    forecasts={}
    for r in db.all_rows(c,'forecast'):
        f=r['data'];key=f['planVersionId']
        if key not in forecasts or f.get('calculatedAt','')>forecasts[key].get('calculatedAt',''):forecasts[key]=f
    today=datetime.now(ZoneInfo('Europe/Moscow')).date().isoformat();rows=[];monthly=[dict(month=i+1,planned=0,actual=None,capacity=0,projectCount=0,cost=None,forecast=None) for i in range(12)]
    relevant=set();units=defaultdict(lambda:[dict(capacity=0,planned=0,actual=None,employees=set(),projects=set()) for _ in range(12)])
    for p in visible_projects(c,a,latest):
        if any(filters.get(k) and str(p.get(field,''))!=filters[k] for k,field in [('portfolioId','portfolioId'),('manager','managerSubject'),('status','status')]):continue
        vs=sorted(plans[p['id']],key=lambda v:v['versionNumber']);active=next((v for v in vs if v['id']==p.get('activePlanVersionId')),None)
        v=active or latest.get(p['id'])
        if not v or v['horizonEnd']<f'{year}-01-01' or v['horizonStart']>f'{year}-12-31':continue
        alloc=[x for x in v['allocations'] if x['status']!='CANCELLED'];employees={x['employeeId'] for x in alloc}
        if filters.get('unit') and not any(str(people.get(e,{}).get('orgUnitId',''))==filters['unit'] for e in employees):continue
        relevant.update(employees);baseline=next((x for x in vs if x['status'] in ['APPROVED','ACTIVE','SUPERSEDED']),None)
        need=sum(Decimal(str(d['hours'])) for d in v['demands']);assigned=sum(Decimal(str(x['hours'])) for x in alloc)
        known=tasks[p['id']];actual=sum(Decimal(str(t['actualHours'])) for t in known) if known else None
        f=forecasts.get(v['id']);finish=max((i['finish'] for i in v['items']),default=v['horizonEnd'])
        first_finish=max((i['finish'] for i in baseline['items']),default=baseline['horizonEnd']) if baseline else None
        delay=max(0,(date.fromisoformat(f['forecastFinish'])-date.fromisoformat(first_finish)).days) if f and f.get('forecastFinish') and first_finish else None
        row=dict(id=p['id'],code=p['code'],name=p['name'],status=p['status'],portfolioId=p['portfolioId'],programId=p.get('programId'),manager=p['managerSubject'],managerName=person_name(c,p['managerSubject'],True),priority=p['priority'],version=v['versionNumber'],planStatus=v['status'],
                 start=min((i['start'] for i in v['items']),default=v['horizonStart']),finish=finish,baselineStart=min((i['start'] for i in baseline['items']),default=baseline['horizonStart']) if baseline else None,baselineFinish=first_finish,
                 planned=float(need),assigned=float(assigned),deficit=float(max(0,need-assigned)),actual=float(actual) if actual is not None else None,
                 progress=min(100,float(actual/need*100)) if actual is not None and need else None,delayDays=delay,forecastFinish=f.get('forecastFinish') if f else None,
                 forecastQuality=f.get('quality') if f else 'NOT_CALCULATED',milestones=[i for i in v['items'] if i['type']=='MILESTONE'],
                 levels=[i for i in v['items'] if i['type'] in ['RELEASE','STAGE','EPIC']],employees=sorted(employees),draftId=latest[p['id']]['id'] if latest[p['id']]['status']=='DRAFT' else None)
        if 'cost.read' in a.scopes:row['cost']=f.get('estimatedTotalCost') if f else None;row['currency']=f.get('currencyCode') if f else None
        rows.append(row)
        for d in v['demands']:
            for i,n in enumerate(month_share(d['periodStart'],d['periodEnd'],d['hours'],year)):monthly[i]['planned']+=float(n)
        for i in range(12):
            end=date(year+(i==11),(i+1)%12+1,1)-timedelta(days=1);start=date(year,i+1,1)
            if row['start']<=end.isoformat() and row['finish']>=start.isoformat():monthly[i]['projectCount']+=1
        future=[x for x in alloc if x['status']=='CONFIRMED' and x['date']>today]
        if f and f.get('remainingHours') is not None and future:
            total_future=sum(x['hours'] for x in future)
            if total_future:
                for x in future:
                    dt=date.fromisoformat(x['date'])
                    if dt.year==year:monthly[dt.month-1]['forecast']=(monthly[dt.month-1]['forecast'] or 0)+f['remainingHours']*x['hours']/total_future
        for x in alloc:
            dt=date.fromisoformat(x['date'])
            if dt.year!=year:continue
            unit=str(people.get(x['employeeId'],{}).get('orgUnitId') or 'unassigned')
            cell=units[unit][dt.month-1];cell['planned']+=x['hours'];cell['employees'].add(x['employeeId']);cell['projects'].add(p['id'])
        for t in known:
            for x in t.get('dailyActuals') or []:
                dt=date.fromisoformat(x['date'])
                if dt.year!=year or x['date']>today:continue
                monthly[dt.month-1]['actual']=(monthly[dt.month-1]['actual'] or 0)+x['hours']
                unit=str(people.get(t.get('employeeId'),{}).get('orgUnitId') or 'unassigned')
                cell=units[unit][dt.month-1];cell['actual']=(cell['actual'] or 0)+x['hours']
    # Capacity is an organization resource, counted once per employee/day, not once per project.
    capacity_seen=set()
    for r in db.all_rows(c,'availability'):
        x=r['data'];dt=date.fromisoformat(x['date']);key=(x['employeeId'],x['date'])
        if r['portfolio_id'] not in a.portfolios or dt.year!=year or x['status']!='CONFIRMED' or key in capacity_seen:continue
        if filters.get('portfolioId') and r['portfolio_id']!=filters['portfolioId']:continue
        emp=people.get(x['employeeId'],{});unit=str(emp.get('orgUnitId') or 'unassigned')
        if filters.get('unit') and filters['unit']!=unit:continue
        capacity_seen.add(key);monthly[dt.month-1]['capacity']+=x['availableHours'];cell=units[unit][dt.month-1];cell['capacity']+=x['availableHours'];cell['employees'].add(x['employeeId'])
    for m in monthly:
        m['planned']=round(m['planned'],2);m['capacity']=round(m['capacity'],2)
        if m['actual'] is not None:m['actual']=round(m['actual'],2)
    heat=[]
    names={str(x['id']):x.get('name') for x in hr.get('org_units',[])}
    for unit,cells in units.items():
        for m in cells:
            m.update(loadPercent=round(100*m['planned']/m['capacity'],2) if m['capacity'] else None,reserve=round(m['capacity']-m['planned'],2),employees=sorted(m['employees']),projects=sorted(m['projects']))
        heat.append(dict(id=unit,name=names.get(unit) or ('Без подразделения' if unit=='unassigned' else 'Подразделение '+unit),months=cells))
    return dict(year=year,today=today,dataAsOf=db.now(),projects=rows,months=monthly,units=heat,
                portfolios=[{k:r['data'].get(k) for k in ['id','name']} for r in db.all_rows(c,'portfolio') if r['id'] in a.portfolios],
                programs=[{k:r['data'].get(k) for k in ['id','name','portfolioId']} for r in db.all_rows(c,'program') if r['portfolio_id'] in a.portfolios],
                methodology={'planned':'Потребности выбранной действующей версии (либо последнего плана без ACTIVE), равномерно по календарным дням периода.','actual':'Накопленный факт TT. По месяцам только датированные записи dailyActuals; отсутствие разбивки — null, не ноль.','capacity':'Уникальные подтверждённые employee/date в области; без умножения на проекты.','progress':'MIN(100, actual/planned*100); это трудозатраты, не приёмка результата.','baseline':'Первая утверждённая версия; новая активация не переписывает её.','forecast':'Последний рассчитанный прогноз выбранной версии; при отсутствии null.','money':'Только при cost.read, ставка и валюта пользователя; валюты не складываются.'})


def install(app,command_tx):
    from .app import allowed,read_json,get,changed
    @app.get('/api/v1/annual-plan')
    def overview(req:Request):
        a=actor(req);allowed(a,['R-01'])
        try:year=int(req.query_params.get('year',datetime.now(ZoneInfo('Europe/Moscow')).year))
        except ValueError:fail(422,'Выберите год')
        if not 2000<=year<=2100:fail(422,'Год должен быть от 2000 до 2100')
        with db.engine.begin() as c:return annual(c,a,year,dict(req.query_params))
    @app.post('/api/v1/annual-plan/initiatives',status_code=201)
    async def initiative(req:Request):
        a=actor(req);allowed(a,['R-01']);b=await read_json(req)
        if not isinstance(b,dict) or not all(isinstance(b.get(k),str) and b[k].strip() for k in ['portfolioId','code','name','managerSubject','start','finish','roleCode','gradeCode']):fail(422,'Заполните портфель, код, название, руководителя, даты, роль и грейд')
        try:start=date.fromisoformat(b['start']);end=date.fromisoformat(b['finish']);effort=Decimal(str(b['hours']));priority=int(b.get('priority',1))
        except (ValueError,TypeError,KeyError,InvalidOperation):fail(422,'Некорректные даты или часы')
        if start>end or start.year!=end.year or not effort.is_finite() or not 0<effort<=100000 or not 1<=priority<=100:fail(422,'Проверьте годовой период, часы и приоритет')
        if len(b['code'])>64 or len(b['name'])>200:fail(422,'Код — до 64 символов, название — до 200')
        with command_tx(req,a,b) as(c,cached,complete):
            if cached:return cached
            port=get(c,'portfolio',b['portfolioId'],a,['R-01'])
            from .reference_manager import active_manager_profiles,hr_required,catalog_options
            if hr_required() and b['managerSubject'] not in active_manager_profiles(c):fail(422,'Выберите действующего руководителя')
            opts=catalog_options(c)
            if b['roleCode'] not in {x['id'] for x in opts['specialties']} or b['gradeCode'] not in {x['id'] for x in opts['grades']}:fail(422,'Выберите роль и грейд из справочника')
            if any(r['data']['code']==b['code'] for r in db.all_rows(c,'project',port['id'])):fail(409,'Код занят')
            pid=db.uid();vid=db.uid();work=db.uid();logical=db.uid();demand=db.uid()
            p=dict(id=pid,portfolioId=port['id'],programId=None,code=b['code'],name=b['name'],goal=str(b.get('goal') or b['name'])[:500],managerSubject=b['managerSubject'],priority=priority,status='DRAFT',revision=1,activePlanVersionId=None,hourBudgetCents=None)
            v=dict(id=vid,projectId=pid,name=b['name'],kind='PLAN',baseVersionId=None,versionNumber=1,revision=1,contentRevision=1,reviewRound=0,status='DRAFT',dataAsOf=None,reviewers=[],decisions=[],planningMode='ANNUAL',horizonStart=f'{start.year}-01-01',horizonEnd=f'{start.year}-12-31',items=[dict(id=work,logicalItemId=logical,parentItemId=None,type='RELEASE',name=b['name'],start=b['start'],finish=b['finish'],plannedHours=float(effort))],dependencies=[],demands=[dict(id=demand,planItemId=work,roleCode=b['roleCode'],gradeCode=b['gradeCode'],periodStart=b['start'],periodEnd=b['finish'],hours=float(effort))],allocations=[])
            db.put(c,'project',p,port['id'],pid);db.put(c,'plan',v,port['id'],pid)
            return complete({'projectId':pid,'versionId':vid},port['id'],pid,status=201)
