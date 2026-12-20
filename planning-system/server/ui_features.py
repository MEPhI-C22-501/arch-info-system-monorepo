"""Project cards, resource choices and user XLSX exports (separate from Reports ETL)."""
import copy
import math
import os
from datetime import date
from io import BytesIO

from fastapi import Request
from fastapi.responses import Response
from openpyxl import Workbook
from openpyxl.cell.cell import Cell, ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill

from . import storage as db
from .auth import actor
from .domain import fail, validate_draft
from .hour_budget import BUDGET_ROLES, comparison, summary_version, summary_versions
from .reference_manager import active_manager_profiles, cache_status, hr_required, validate_new_allocations

PROJECT_STATUSES = {'DRAFT', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED'}
ALLOCATION_STATUSES = {'PROPOSED', 'CONFIRMED', 'CANCELLED'}


def filters(req, assignment=False):
    permitted = {'q', 'projectId', 'portfolioId', 'status', 'dateFrom', 'dateTo', 'employeeId'}
    if assignment:permitted.add('employeeId')
    if set(req.query_params)-permitted:fail(422, 'Неизвестный фильтр')
    if any(len(req.query_params.getlist(k)) != 1 for k in req.query_params):fail(422, 'Повтор фильтра')
    values = dict(req.query_params)
    for key in ['dateFrom', 'dateTo']:
        if values.get(key):
            try:
                parsed = date.fromisoformat(values[key])
                if parsed.isoformat() != values[key]:raise ValueError()
            except ValueError:fail(422, 'Дата должна иметь формат YYYY-MM-DD')
    if values.get('dateFrom') and values.get('dateTo') and values['dateFrom'] > values['dateTo']:
        fail(422, 'Начало периода позже окончания')
    if values.get('status') and values['status'] not in (ALLOCATION_STATUSES if assignment else PROJECT_STATUSES):
        fail(422, 'Неизвестный статус')
    return values


def latest_plans(c, all_plans=None):
    result = {}
    for plan in (all_plans if all_plans is not None else (r['data'] for r in db.all_rows(c, 'plan'))):
        if plan.get('discarded'):continue
        if plan['projectId'] not in result or plan['versionNumber'] > result[plan['projectId']]['versionNumber']:
            result[plan['projectId']] = plan
    return result


def visible_projects(c, a, plans):
    rows = []
    for row in db.all_rows(c, 'project'):
        p = row['data']
        if row['portfolio_id'] not in a.portfolios:continue
        if 'R-03' in a.roles and not a.roles & {'R-01', 'R-02'} and p['id'] not in a.projects and p['managerSubject'] != a.subject:continue
        if 'R-04' in a.roles and not a.roles & {'R-01', 'R-02', 'R-03'}:
            if not any(x['employeeId'] in a.employees for x in plans.get(p['id'], {}).get('allocations', [])):continue
        rows.append(p)
    return sorted(rows, key=lambda p: (p['priority'], p['code'], p['id']))


def project_rows(c, a, f):
    all_plans = [row['data'] for row in db.all_rows(c, 'plan')]
    plans = latest_plans(c, all_plans)
    versions = summary_versions(all_plans)
    rows = []
    for p in visible_projects(c, a, plans):
        v = plans.get(p['id'])
        if f.get('employeeId') and not any(x['employeeId']==f['employeeId'] for x in (v or {}).get('allocations',[])):continue
        if f.get('projectId') and p['id'] != f['projectId']:continue
        if f.get('portfolioId') and p['portfolioId'] != f['portfolioId']:continue
        if f.get('status') and p['status'] != f['status']:continue
        if f.get('q', '').casefold() not in (p['code']+' '+p['name']).casefold():continue
        if f.get('dateFrom') and (not v or v['horizonEnd'] < f['dateFrom']):continue
        if f.get('dateTo') and (not v or v['horizonStart'] > f['dateTo']):continue
        row = {'id':p['id'], 'code':p['code'], 'name':p['name'], 'status':p['status'],
                     'goal':p['goal'] if a.roles & {'R-01','R-02','R-03'} else '',
                     'portfolioId':p['portfolioId'], 'managerSubject':p['managerSubject'],
                     'versionNumber':v['versionNumber'] if v else None, 'planStatus':v['status'] if v else None,
                     'start':v['horizonStart'] if v else None, 'finish':v['horizonEnd'] if v else None}
        row['managerName'] = person_name(c,p['managerSubject'], not hr_required())
        if a.roles & BUDGET_ROLES:
            row['hourBudgetComparison'] = comparison(p, summary_version(p, versions))
        rows.append(row)
    return rows


def person_name(c, subject, demo=False):
    row = db.find(c,'profile',subject)
    if row:return row['data']['displayName']
    return subject if demo else 'Профиль не найден (' + subject + ')'


def employee_options(c, a, portfolio):
    if portfolio not in a.portfolios:
        return []
    identifiers = {r['data']['employeeId'] for r in db.all_rows(c, 'availability', portfolio)}
    from .auth import DEMO_PORTFOLIO
    from .staff import active, today, directory
    dt = today().isoformat()
    staff = directory(c)
    if portfolio == DEMO_PORTFOLIO:
        identifiers.update(staff)
    if 'R-04' in a.roles and not a.roles & {'R-01','R-02','R-03'}:
        identifiers &= a.employees
    people = {r['id']:r['data'] for r in db.all_rows(c, 'employee')}
    names = {identifier: person.get('displayName',identifier) for identifier,person in people.items()}
    required = hr_required()
    local_names = {} if required else {'employees/demo-1':'Демо-сотрудник 1', 'employees/demo-2':'Демо-сотрудник 2'}
    result = []
    for identifier in sorted(identifiers):
        meta = staff.get(identifier,{})
        profile = people.get(identifier,{})
        current = active(profile,dt)
        name = names.get(identifier,local_names.get(identifier))
        if not name or name.startswith('Профиль не найден'):
            name = meta.get('fullName') or 'Профиль не найден ('+identifier+')'
        result.append(dict(id=identifier,name=name,active=current,departments=meta.get('departments',[]),
                           positions=meta.get('positions',[]),
                           eligibleForAssignment=current and profile.get('eligibleForAssignment',not required)))
    return result


def assignment_rows(c, a, f):
    plans = latest_plans(c)
    rows = []
    for p in visible_projects(c, a, plans):
        if f.get('projectId') and p['id'] != f['projectId']:continue
        if f.get('portfolioId') and p['portfolioId'] != f['portfolioId']:continue
        if f.get('q', '').casefold() not in (p['code']+' '+p['name']).casefold():continue
        v = plans.get(p['id'])
        if not v:continue
        names = {x['id']:x['name'] for x in employee_options(c,a,p['portfolioId'])}
        demands = {d['id']:d for d in v['demands']}
        items = {i['id']:i for i in v['items']}
        for allocation in v['allocations']:
            if 'R-04' in a.roles and not a.roles & {'R-01','R-02','R-03'} and allocation['employeeId'] not in a.employees:continue
            if f.get('employeeId') and allocation['employeeId'] != f['employeeId']:continue
            if f.get('status') and allocation['status'] != f['status']:continue
            if f.get('dateFrom') and allocation['date'] < f['dateFrom']:continue
            if f.get('dateTo') and allocation['date'] > f['dateTo']:continue
            demand = demands[allocation['demandId']]
            rows.append({**allocation, 'projectId':p['id'], 'projectCode':p['code'], 'projectName':p['name'],
                         'planVersionId':v['id'], 'versionNumber':v['versionNumber'], 'planStatus':v['status'],
                         'planItemId':demand['planItemId'], 'workName':items[demand['planItemId']]['name'],
                         'employeeName':names.get(allocation['employeeId'],allocation['employeeId'])})
    return sorted(rows, key=lambda r:(r['date'],r['projectCode'],r['workName'],r['employeeId'],r['id']))


def fill_sheet(sheet, columns, rows):
    if len(rows)>50000:fail(422, 'Слишком много строк: сузьте фильтры (максимум 50000 на лист)')
    sheet.append([label for _,label in columns])
    for row in rows:
        cells=[]
        for key,_ in columns:
            value=row.get(key)
            if isinstance(value,str):value=ILLEGAL_CHARACTERS_RE.sub('',value)
            cell=Cell(sheet,value=value)
            # User text must never become an Excel formula or hyperlink.
            if isinstance(value,str):cell.data_type='s'
            if key in {'date','start','finish'} and value:
                cell.value=date.fromisoformat(value);cell.number_format='DD.MM.YYYY'
            if key in {'hours','hourBudget','plannedHours','remainingHours','exceededHours','usagePercent'}:cell.number_format='0.00'
            cells.append(cell)
        sheet.append(cells)
    sheet.sheet_view.showGridLines=False
    sheet.row_dimensions[1].height=32
    sheet.sheet_properties.pageSetUpPr.fitToPage=True
    sheet.page_setup.orientation='landscape'
    sheet.page_setup.fitToWidth=1
    sheet.page_setup.fitToHeight=0
    sheet.print_title_rows='1:1'
    sheet.freeze_panes='A2'
    sheet.auto_filter.ref=sheet.dimensions
    for cell in sheet[1]:
        cell.alignment=Alignment(wrap_text=True,vertical='center');cell.font=Font(bold=True,color='FFFFFF');cell.fill=PatternFill('solid',fgColor='235CCA')
    for index,(key,_) in enumerate(columns,1):
        sheet.column_dimensions[sheet.cell(1,index).column_letter].width=18 if key in {'date','start','finish','hours','status'} else 32


def workbook_response(title, columns, rows, f, filename, extra_sheets=()):
    book=Workbook()
    sheet=book.active;sheet.title=title
    fill_sheet(sheet,columns,rows)
    for name,fields,data in extra_sheets:
        fill_sheet(book.create_sheet(name),fields,data)
    if extra_sheets:book.active=1  # Detailed work/employee rows are visible on opening.
    meta=book.create_sheet('Фильтры')
    meta.append(['Параметр','Значение'])
    for key,value in [('Сформировано UTC',db.now()),('Строк',len(rows)),('Версии','Последняя версия каждого доступного проекта'),*sorted(f.items())]:
        if isinstance(value,str):value=ILLEGAL_CHARACTERS_RE.sub('',value)
        cells=[Cell(meta,value=str(key)),Cell(meta,value=value)]
        for cell in cells:
            if isinstance(cell.value,str):cell.data_type='s'
        meta.append(cells)
    meta.column_dimensions['A'].width=30;meta.column_dimensions['B'].width=65
    output=BytesIO();book.save(output)
    return Response(output.getvalue(),media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    headers={'Content-Disposition':f'attachment; filename="{filename}.xlsx"'})



def project_export_details(c,a,projects,employee_id=None):
    plans=latest_plans(c);detail=[];assignments=[];people={}
    for p in projects:
        v=plans.get(p['id'])
        names={x['id']:x['name'] for x in employee_options(c,a,p['portfolioId'])}
        base={'projectCode':p['code'],'projectName':p['name'],'versionNumber':p['versionNumber'],'planStatus':p['planStatus']}
        if not v or not v['items']:
            detail.append({**base,'workName':'Работы ещё не добавлены','status':'Нет назначений'})
            continue
        for item in v['items']:
            if employee_id and not any(x['employeeId']==employee_id and any(d['id']==x['demandId'] and d['planItemId']==item['id'] for d in v['demands']) for x in v['allocations']):continue
            work={**base,'workName':item['name'],'workType':item['type'],'start':item['start'],'finish':item['finish'],'plannedHours':item['plannedHours']}
            demands=[d for d in v['demands'] if d['planItemId']==item['id']]
            if not demands:detail.append({**work,'status':'Потребность не задана'});continue
            for demand in demands:
                required={**work,'roleCode':demand['roleCode'],'gradeCode':demand['gradeCode'],'demandHours':demand['hours']}
                allocations=[x for x in v['allocations'] if x['demandId']==demand['id'] and (not employee_id or x['employeeId']==employee_id)]
                if employee_id and not allocations:continue
                if not allocations:detail.append({**required,'status':'Сотрудник не назначен'});continue
                for allocation in allocations:
                    row={**required,**allocation,'employeeName':names.get(allocation['employeeId'],allocation['employeeId'])}
                    detail.append(row);assignments.append(row)
                    person=people.setdefault(allocation['employeeId'],{'employeeId':allocation['employeeId'],'employeeName':row['employeeName'],'projects':set(),'works':set(),'hours':0,'cancelledHours':0})
                    if allocation['status']=='CANCELLED':person['cancelledHours']+=allocation['hours']
                    else:
                        person['projects'].add(p['code']);person['works'].add((p['id'],item['id']));person['hours']+=allocation['hours']
    employees=[{**x,'projects':', '.join(sorted(x['projects'])),'workCount':len(x['works'])} for x in people.values()]
    return detail,assignments,sorted(employees,key=lambda x:(x['employeeName'],x['employeeId']))


def register(app, command_tx):
    from .app import allowed, get, changed, read_json
    from .workspace import install
    install(app,command_tx)
    from .reference_manager import catalog_options

    @app.get('/api/v1/planning-options')
    def planning_options(req:Request):
        a=actor(req);allowed(a,['R-01','R-02','R-03','R-04'])
        with db.engine.begin() as c:
            portfolio=req.query_params.get('portfolioId','')
            get(c,'portfolio',portfolio,a)
            managers={r['data']['managerSubject']:person_name(c,r['data']['managerSubject'],not hr_required()) for r in db.all_rows(c,'project',portfolio)}
            for r in db.all_rows(c,'manager',portfolio):
                managers[r['data']['subject']]=r['data']['displayName'] if not hr_required() else person_name(c,r['data']['subject'])
            if not hr_required():
                managers['demo-R-03']='Руководитель проекта · manager (учебная учётная запись)'
            if 'R-03' in a.roles:managers[a.subject]=managers.get(a.subject,person_name(c,a.subject,not hr_required()))
            if 'R-03' in a.roles and not a.roles & {'R-01','R-02'}:
                managers={a.subject:managers[a.subject]}
            if hr_required():
                active=active_manager_profiles(c)
                managers={subject:active[subject] for subject in managers if subject in active}
            return {'managers':[{'id':k,'name':v} for k,v in sorted(managers.items(),key=lambda x:x[1])],
                    **catalog_options(c),
                    'source':'Reference Manager: project_roles и grades; локальная учебная копия только в demo'}

    @app.patch('/api/v1/versions/{versionId}/timeline')
    async def change_timeline(req:Request):
        from .scheduling import reschedule
        roles=('R-02','R-03')
        a=actor(req);allowed(a,roles);b=await read_json(req)
        if set(b)!={'itemId','start','finish'} or not all(isinstance(x,str) for x in b.values()):
            fail(422,'Нужны работа, начало и окончание')
        try:
            for key in ['start','finish']:
                if date.fromisoformat(b[key]).isoformat()!=b[key]:raise ValueError()
        except ValueError:fail(422,'Неверная дата')
        with command_tx(req,a,b) as (c,cached,complete):
            if cached:return cached
            v=get(c,'plan',req.path_params['versionId'],a,roles)
            p=get(c,'project',v['projectId'],a,roles)
            if v['status']!='DRAFT' or p['status']=='ARCHIVED':fail(409,'Сроки изменяются только в черновике действующего проекта')
            previous=copy.deepcopy(v['allocations'])
            try:v,moved=reschedule(v,b['itemId'],b['start'],b['finish'])
            except (OverflowError,ValueError):fail(422,'Сроки вышли за допустимые границы')
            validate_new_allocations(c,v['allocations'],previous)
            v['contentRevision']+=1;changed(c,'plan',v,req,a)
            return complete({'revision':v['revision'],'changedItemIds':moved},p['portfolioId'],p['id'])

    @app.get('/api/v1/project-timeline')
    def timeline(req:Request):
        a=actor(req);allowed(a,['R-01','R-02','R-03','R-04'])
        with db.engine.begin() as c:
            plans=latest_plans(c)
            pid=req.query_params.get('projectId','')
            if pid not in {p['id'] for p in visible_projects(c,a,plans)}:fail(404,'Проект не найден')
            v=plans.get(pid)
            return {k:v[k] for k in ['id','revision','status','items','dependencies','horizonStart','horizonEnd']} if v else {'items':[],'dependencies':[]}

    @app.get('/api/v1/export-options')
    def export_options(req:Request):
        a=actor(req);allowed(a,['R-01','R-02','R-03','R-04'])
        with db.engine.begin() as c:
            plans=latest_plans(c);people={}
            for p in visible_projects(c,a,plans):
                names={x['id']:x['name'] for x in employee_options(c,a,p['portfolioId'])}
                for allocation in plans.get(p['id'],{}).get('allocations',[]):
                    identifier=allocation['employeeId']
                    if 'R-04' in a.roles and not a.roles & {'R-01','R-02','R-03'} and identifier not in a.employees:continue
                    people[identifier]=names.get(identifier,identifier)
            return {'employees':[{'id':k,'name':v} for k,v in sorted(people.items(),key=lambda x:(x[1],x[0]))]}

    @app.get('/api/v1/project-cards')
    def cards(req:Request):
        a=actor(req);allowed(a,['R-01','R-02','R-03','R-04'])
        f=filters(req)
        with db.engine.begin() as c:
            rows=project_rows(c,a,f)
            return {'items':rows,'total':len(rows)}

    @app.get('/api/v1/assignments')
    def assignments(req:Request):
        a=actor(req);allowed(a,['R-01','R-02','R-03','R-04'])
        f=filters(req,True)
        with db.engine.begin() as c:
            rows=assignment_rows(c,a,f)
            return {'items':rows,'total':len(rows)}

    @app.get('/api/v1/resource-options')
    def resources(req:Request):
        a=actor(req);allowed(a,['R-01','R-02','R-03','R-04'])
        with db.engine.begin() as c:
            p=get(c,'project',req.query_params.get('projectId',''),a)
            v=latest_plans(c).get(p['id'])
            if p['id'] not in {x['id'] for x in visible_projects(c,a,latest_plans(c))}:fail(404,'Проект не найден')
            employees=employee_options(c,a,p['portfolioId'])
            ids={x['id'] for x in employees}
            items={x['id']:x for x in v['items']} if v else {}
            return {'employees':employees,'hrCache':cache_status(c),'versionId':v['id'] if v else None,'revision':v['revision'] if v else None,
                    'planStatus':v['status'] if v else None,
                    'demands':[dict(d,workName=items[d['planItemId']]['name']) for d in v['demands']] if v else [],
                    'availability':[{'data':r['data'],'revision':r['revision']} for r in db.all_rows(c,'availability',p['portfolioId']) if r['data']['employeeId'] in ids]}

    @app.post('/api/v1/versions/{versionId}/assignments',status_code=201)
    @app.patch('/api/v1/versions/{versionId}/assignments/{assignmentId}')
    async def add_assignment(req:Request):
        a=actor(req);allowed(a,['R-02','R-03','R-04']);b=await read_json(req)
        editing='assignmentId' in req.path_params
        if not {'demandId','employeeId','date','hours'}<=set(b) or set(b)-{'demandId','employeeId','date','hours','status'}:
            fail(422,'Нужны работа, сотрудник, дата и часы')
        if b.get('status','PROPOSED') not in {'PROPOSED','CANCELLED'} or (not editing and 'status' in b):
            fail(422,'Подтверждение выполняет ресурсный руководитель отдельной операцией')
        if isinstance(b['hours'],bool) or not isinstance(b['hours'],(int,float)) or not math.isfinite(b['hours']) or b['hours']<=0 or round(b['hours'],2)!=b['hours']:
            fail(422,'Часы должны быть положительными с точностью до сотых')
        if not all(isinstance(b[k],str) for k in ['demandId','employeeId','date']):fail(422,'Неверный формат назначения')
        try:
            if date.fromisoformat(b['date']).isoformat()!=b['date']:raise ValueError()
        except ValueError:fail(422,'Неверная дата назначения')
        with command_tx(req,a,b) as (c,cached,complete):
            if cached:return cached
            v=get(c,'plan',req.path_params['versionId'],a);p=get(c,'project',v['projectId'],a)
            if p['status']=='ARCHIVED' or v['status']!='DRAFT':fail(409,'Назначения добавляются только в черновик действующего проекта')
            if b['employeeId'] not in {x['id'] for x in employee_options(c,a,p['portfolioId'])}:fail(403,'Сотрудник недоступен')
            if 'R-04' in a.roles and 'R-02' not in a.roles and b['employeeId'] not in a.employees:fail(403,'Чужой сотрудник')
            demand=next((d for d in v['demands'] if d['id']==b['demandId']),None)
            if not demand:fail(422,'Потребность не принадлежит этой версии')
            previous=next((x for x in v['allocations'] if x['id']==req.path_params.get('assignmentId')),None)
            if editing and not previous:fail(404,'Назначение не найдено')
            if editing and 'R-04' in a.roles and 'R-02' not in a.roles and previous['employeeId'] not in a.employees:fail(403,'Чужое назначение')
            if b.get('status')!='CANCELLED' and any(x['id']!=req.path_params.get('assignmentId') and x['demandId']==b['demandId'] and x['employeeId']==b['employeeId'] and x['date']==b['date'] and x['status']!='CANCELLED' for x in v['allocations']):
                fail(409,'На эту работу и дату сотрудник уже назначен')
            allocation={'id':previous['id'] if editing else db.uid(),**b,'status':b.get('status','PROPOSED')}
            validate_new_allocations(c,[allocation],[previous] if previous else [])
            v=copy.deepcopy(v)
            if editing:v['allocations']=[allocation if x['id']==allocation['id'] else x for x in v['allocations']]
            else:v['allocations'].append(allocation)
            validate_draft(v)
            v['contentRevision']+=1;changed(c,'plan',v,req,a)
            return complete({'assignment':allocation,'revision':v['revision']},p['portfolioId'],p['id'],status=200 if editing else 201)

    @app.get('/api/v1/downloads/projects.xlsx')
    def export_projects(req:Request):
        a=actor(req);allowed(a,['R-01','R-02','R-03'])
        f=filters(req)
        with db.engine.begin() as c:
            rows=project_rows(c,a,f)
            detail,assignments,employees=project_export_details(c,a,rows,f.get('employeeId'))
            common=[('projectCode','Код проекта'),('projectName','Проект'),('versionNumber','Версия'),('planStatus','Статус плана'),
                    ('workName','Работа'),('workType','Тип работы'),('start','Начало работы'),('finish','Окончание работы'),
                    ('roleCode','Специализация'),('gradeCode','Грейд'),('employeeName','Сотрудник'),('employeeId','ID сотрудника'),
                    ('date','Дата назначения'),('hours','Назначено часов'),('status','Статус назначения')]
            for row in rows:
                budget = row['hourBudgetComparison']
                row.update({k:v for k,v in budget.items() if k != 'status'})
                row['budgetStatus'] = budget['status'] if budget['planVersionId'] else 'План отсутствует'
                row['budgetNotSet'] = budget['hourBudget'] is None
            return workbook_response('Проекты',[('code','Код'),('name','Проект'),('status','Статус проекта'),('goal','Цель'),
                ('managerName','Руководитель'),('versionNumber','Версия плана'),('planStatus','Статус плана'),('start','Начало'),('finish','Окончание'),
                ('hourBudget','Текущий бюджет, чел.-ч'),('budgetNotSet','Бюджет не задан'),('plannedHours','Потребность выбранной версии, чел.-ч'),
                ('remainingHours','Остаток, чел.-ч'),('exceededHours','Превышение, чел.-ч'),('usagePercent','Использование, %'),('budgetStatus','Статус сравнения'),
                ('planVersionId','ID выбранной версии'),('planVersionNumber','Номер выбранной версии'),('planVersionName','Название выбранной версии'),
                ('planVersionStatus','Статус выбранной версии')],rows,f,'projects',[
                    ('Работы и сотрудники',common,detail),('Назначения',common,assignments),
                    ('Сотрудники',[('employeeName','Сотрудник'),('employeeId','ID сотрудника'),('projects','Проекты'),('workCount','Количество работ'),
                                  ('hours','Часы без отменённых'),('cancelledHours','Отменённые часы')],employees)])

    @app.get('/api/v1/downloads/assignments.xlsx')
    def export_assignments(req:Request):
        a=actor(req);allowed(a,['R-01','R-02','R-03','R-04'])
        f=filters(req,True)
        with db.engine.begin() as c:
            rows=assignment_rows(c,a,f)
            return workbook_response('Назначения',[('projectCode','Код проекта'),('projectName','Проект'),('versionNumber','Версия'),
                ('planStatus','Статус плана'),('workName','Работа'),('employeeName','Сотрудник'),('employeeId','ID сотрудника'),
                ('date','Дата'),('hours','Часы'),('status','Статус назначения')],rows,f,'assignments')
