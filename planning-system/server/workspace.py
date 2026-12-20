"""Role-scoped projections and commands for Planning's interactive workspace."""
from collections import defaultdict
from decimal import Decimal
from uuid import uuid5, NAMESPACE_URL

from fastapi import Request

from . import storage as db
from .auth import actor
from .domain import fail, hours, validate_draft
from .reference_manager import catalog_options, validate_new_allocations
from .scheduling import reschedule
from .ui_features import employee_options, visible_projects, latest_plans


def active_rows(v):
    return [x for x in v['allocations'] if x['status'] != 'CANCELLED']


def project_view(c, a):
    """Expose only allowed names and work. Personal calendars never include peer data."""
    manager = bool(a.roles & {'R-01','R-02','R-03'})
    resource = 'R-04' in a.roles and not manager
    if not manager and not resource and 'R-06' in a.roles:
        stats=defaultdict(int)
        for r in db.all_rows(c,'delivery_metric'):
            if r['portfolio_id'] in a.portfolios:
                stats[r['data']['at'][:10]]+=int(r['data']['failed'])
        return {'errors':dict(sorted(stats.items())[-14:]),'publications':[{'status':r['data']['status'],'projectId':r['project_id']}
                                for r in db.all_rows(c,'publication') if r['portfolio_id'] in a.portfolios]}
    versions = [r['data'] for r in db.all_rows(c,'plan') if r['portfolio_id'] in a.portfolios]
    latest = latest_plans(c,versions)
    projects = visible_projects(c,a,latest)
    allowed_ids = {p['id'] for p in projects}
    labels = {p['id']:p['name'] for p in projects}
    if not manager and not resource:
        mine = []
        for v in versions:
            if v['status']!='ACTIVE' or v['projectId'] not in allowed_ids:continue
            items = {x['id']:x['name'] for x in v['items']}
            work = {d['id']:items[d['planItemId']] for d in v['demands']}
            for x in active_rows(v):
                if x['status']=='CONFIRMED' and x['employeeId'] in a.employees:
                    mine.append(dict(project=labels[v['projectId']],projectId=v['projectId'],work=work[x['demandId']],
                                     date=x['date'],hours=x['hours'],version=v['versionNumber']))
        return {'mine':mine}
    people = {}
    for portfolio in sorted(a.portfolios):
        for x in employee_options(c,a,portfolio):
            people[x['id']] = dict(x,portfolio=portfolio,canEdit='R-04' in a.roles and x['id'] in a.employees)
    for r in db.all_rows(c,'skill'):
        s = r['data']
        if s['employeeId'] in people and r['portfolio_id']==people[s['employeeId']]['portfolio']:
            people[s['employeeId']].update(role=s['role'],grade=s['grade'],skillRevision=r['revision'])
    availability = [dict(r['data'],revision=r['revision']) for r in db.all_rows(c,'availability') if r['portfolio_id'] in a.portfolios
                    and r['data']['employeeId'] in people and r['data']['status']=='CONFIRMED']
    # HR absences take precedence for the displayed balance, even over a
    # manually supplied norm. Keep original values available to the editor.
    from .staff import absences, source
    away = absences(source(c))
    for day in availability:
        if any(start <= day['date'] <= end for start,end in away[day['employeeId']]):
            day['hrAbsent'] = True
    forecasts = defaultdict(list)
    if manager:
        for r in db.all_rows(c,'forecast'):
            if r['project_id'] not in allowed_ids:continue
            f = r['data']
            point = {k:f.get(k) for k in ('calculatedAt','forecastFinish','quality','dataAsOf')}
            if 'cost.read' in a.scopes:
                point.update(cost=f.get('estimatedTotalCost'),currency=f.get('currencyCode'))
            forecasts[f['planVersionId']].append(point)
    plans = []
    for v in versions:
        if v['projectId'] not in allowed_ids:continue
        allocations = [x for x in active_rows(v) if manager or x['employeeId'] in a.employees]
        if resource and not allocations:continue
        row = {k:v[k] for k in ('id','projectId','versionNumber','revision','status','name','horizonStart','horizonEnd')}
        row.update(allocations=allocations,project=labels[v['projectId']],latest=v['id']==latest[v['projectId']]['id'],
                   forecasts=sorted(forecasts[v['id']],key=lambda x:x['calculatedAt'] or ''))
        keys = {x['demandId'] for x in allocations}
        row['demands'] = [d for d in v['demands'] if manager or d['id'] in keys]
        works = {d['planItemId'] for d in row['demands']}
        row['items'] = [i for i in v['items'] if manager or i['id'] in works]
        row['dependencies'] = v['dependencies'] if manager else []
        if manager:
            row.update(decisions=v.get('decisions',[]),reviewers=v.get('reviewers',[]))
        plans.append(row)
    tasks = [{'projectId':r['project_id'], **{k:r['data'].get(k) for k in ('externalTaskId','taskStatus','sourceChangedAt','actualHours')}}
             for r in db.all_rows(c,'task') if manager and r['project_id'] in allowed_ids and not r['data'].get('isDeleted')]
    notices=[]
    if manager:
        notices=sorted([dict(r['data'],projectId=r['project_id'],project=labels[r['project_id']])
                        for r in db.all_rows(c,'plan_notice') if r['project_id'] in allowed_ids],
                       key=lambda n:n['at'],reverse=True)[:30]
    return dict(plans=plans,notices=notices,people=list(people.values()),availability=availability,tasks=tasks,
                projects=[{k:p.get(k) for k in ('id','priority','revision','status','name')} for p in projects],
                **catalog_options(c))


def slots(c, a, v, p, demand):
    from .app import resource_inputs
    av, other = resource_inputs(c,v)
    loads = defaultdict(Decimal)
    existing = set()
    left = hours(demand['hours'])
    for x in active_rows(v):
        if x['demandId']==demand['id']:
            left -= hours(x['hours'])
            existing.add((x['employeeId'],x['date']))
    for x in other+active_rows(v):
        if x['status']!='CANCELLED':loads[x['employeeId'],x['date']] += hours(x['hours'])
    pool = {x['id']:x for x in employee_options(c,a,p['portfolioId']) if x['eligibleForAssignment']}
    skills = {r['data']['employeeId'] for r in db.all_rows(c,'skill',p['portfolioId'])
              if (r['data']['role'],r['data']['grade'])==(demand['roleCode'],demand['gradeCode'])}
    free = {}
    personnel={r['id']:r['data'] for r in db.all_rows(c,'employee') if r['id'] in pool}
    from .staff import absences, source
    away = absences(source(c))
    for key,day in av.items():
        emp,dt = key
        if emp not in pool or key in existing or day['status']!='CONFIRMED':continue
        if any(start<=dt<=end for start,end in away[emp]):continue
        profile=personnel.get(emp,{})
        if profile.get('hireDate') and dt<profile['hireDate']:continue
        if profile.get('dismissalDate') and dt>profile['dismissalDate']:continue
        if demand['periodStart']<=dt<=demand['periodEnd'] and hours(day['availableHours'])>loads[key]:
            free[key] = hours(day['availableHours'])-loads[key]
    if 'R-02' not in a.roles:
        free={k:n for k,n in free.items() if k[0] in a.employees}
    return left,pool,skills,free


def install(app, command_tx):
    from .app import allowed, get, changed, read_json

    @app.get('/api/v1/overview')
    def overview(req:Request):
        a=actor(req)
        allowed(a,['R-01','R-02','R-03','R-04','R-05','R-06'])
        with db.engine.begin() as c:return project_view(c,a)

    @app.post('/api/v1/versions/{versionId}/preview')
    async def preview(req:Request):
        a=actor(req); roles=['R-02','R-03'];allowed(a,roles)
        b=await read_json(req)
        with db.engine.begin() as c:
            v=get(c,'plan',req.path_params['versionId'],a,roles)
            if v['status']!='DRAFT':fail(409,'Откройте черновик.')
            if req.headers.get('If-Match')!=f'"{v["revision"]}"':fail(412,'План изменился')
            try:result,moved=reschedule(v,b['itemId'],b['start'],b['finish'])
            except (KeyError,TypeError,OverflowError,ValueError):fail(422,'Выберите работу и корректные даты.')
            old={x['id']:x for x in v['items']}
            previous={x['id']:x for x in v['allocations']}
            return {'changes':[dict(name=i['name'],before=[old[i['id']]['start'],old[i['id']]['finish']],
                                    after=[i['start'],i['finish']]) for i in result['items'] if i['id'] in moved],
                    'reconfirm':sum(x!=previous[x['id']] for x in result['allocations'])}

    @app.put('/api/v1/qualification')
    async def qualification(req:Request):
        a=actor(req);allowed(a,['R-04']);b=await read_json(req)
        if set(b)!={'employeeId','portfolio','role','grade'} or not all(isinstance(x,str) for x in b.values()):fail(422,'Укажите сотрудника, роль и грейд.')
        emp,port=b['employeeId'],b['portfolio']
        if emp not in a.employees or port not in a.portfolios:fail(403,'Чужой сотрудник')
        with command_tx(req,a,b) as (c,cached,complete):
            if cached:return cached
            if emp not in {x['id'] for x in employee_options(c,a,port)}:fail(403,'Нет сотрудника в портфеле')
            options=catalog_options(c)
            if any(b[field] not in {x['id'] for x in options[group]} for field,group in [('role','specialties'),('grade','grades')]):
                fail(422,'Выберите специализацию и грейд из справочника.')
            uid=str(uuid5(NAMESPACE_URL,port+'/'+emp))
            old=db.find(c,'skill',uid)
            rev=old['revision'] if old else 0
            if req.headers.get('If-Match')!=f'"{rev}"':fail(412,'Профиль изменился')
            db.put(c,'skill',dict(b,id=uid),port,expected=rev if old else None)
            return complete({'saved':True},port)

    @app.post('/api/v1/versions/{versionId}/staffing')
    async def staffing(req:Request):
        a=actor(req);roles=['R-02','R-04'];allowed(a,roles);b=await read_json(req)
        with command_tx(req,a,b) as (c,cached,complete):
            if cached:return cached
            v=get(c,'plan',req.path_params['versionId'],a,roles)
            p=get(c,'project',v['projectId'],a,roles)
            if p['status']=='ARCHIVED' or v['status']!='DRAFT':fail(409,'Откройте черновик действующего проекта.')
            if req.headers.get('If-Match')!=f'"{v["revision"]}"':fail(412,'План изменился')
            d=next((x for x in v['demands'] if x['id']==b.get('demandId')),None)
            if not d:fail(422,'Выберите потребность этой версии.')
            if 'R-04' in a.roles and 'R-02' not in a.roles and p['id'] not in {x['id'] for x in visible_projects(c,a,latest_plans(c))}:
                fail(404,'Проект не найден')
            left,pool,skills,free=slots(c,a,v,p,d)
            if 'rows' not in b:
                capacity=defaultdict(Decimal)
                for (emp,dt),n in free.items():capacity[emp]+=n
                rest=left;rows=[]
                for emp in sorted(skills & pool.keys(),key=lambda e:(-capacity[e],e)):
                    for key in sorted(k for k in free if k[0]==emp):
                        take=min(rest,free[key])
                        if take>0:
                            rows.append(dict(employeeId=emp,date=key[1],hours=float(take)))
                            rest-=take
                return dict(rows=rows,left=float(max(left,0)),missing=float(max(rest,0)),
                            slots=[dict(employeeId=e,name=pool[e]['name'],date=t,hours=float(n),match=e in skills)
                                   for (e,t),n in sorted(free.items())])
            rows=b['rows']
            if not isinstance(rows,list) or not rows:fail(422,'Укажите часы хотя бы в одной строке.')
            additions=[]
            for row in rows:
                if not isinstance(row,dict) or not all(isinstance(row.get(k),str) for k in ('employeeId','date')):fail(422,'Укажите сотрудника и дату.')
                key=(row['employeeId'],row['date']);n=row.get('hours')
                if type(n) not in (int,float) or not 0<n<=24 or round(n,2)!=n or hours(n)>free.pop(key,0):
                    fail(422,'Часы превышают доступность или дата занята. Повторите подбор.')
                if key[0] not in skills:fail(422,'Ресурсному руководителю нужно подтвердить роль и грейд в профиле.')
                left-=hours(n)
                additions.append(dict(id=db.uid(),employeeId=key[0],date=key[1],hours=n,demandId=d['id'],status='PROPOSED'))
            if left<0:fail(422,'Уменьшите часы до остатка потребности.')
            validate_new_allocations(c,additions,[])
            v['allocations']+=additions;validate_draft(v)
            v['contentRevision']+=1;changed(c,'plan',v,req,a)
            return complete({'revision':v['revision']},p['portfolioId'],p['id'])
