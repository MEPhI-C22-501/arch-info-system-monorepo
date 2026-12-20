"""One-time course data import. Run from the Planning API working directory."""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from collections import Counter
from sqlalchemy import select
from server import storage as db
from server.seed import stable, PORT, PROJECT
from server.domain import validate_draft, check_resources, hours
from server.reference_manager import hr_required, active_manager_profiles, catalog_options

PROGRAM = stable('campus-v1')
PROJECTS = [
 ('ROOM', 'Бронирование аудиторий', 'Исключить двойные бронирования. Проверить 20 пар пересекающихся заявок и отмену резерва.', 1500,
  [('Каталог и расписание','Описать вместимость и оснащение аудиторий','Загрузить расписание учебных групп'),
   ('Резервирование','Реализовать поиск свободных интервалов','Заблокировать одновременную запись на один слот'),
   ('Пилот в учебном корпусе','Вернуть слот при отмене и уведомить заявителя','Проверить 20 конфликтных пар заявок')], [4,6,6,6,4,4]),
 ('GEAR', 'Выдача лабораторного оборудования', 'Проследить выдачу и возврат 30 приборов по QR-коду без расхождений в остатках.', 1800,
  [('Реестр приборов','Сверить заводские и инвентарные номера','Сформировать QR-этикетки для 30 приборов'),
   ('Движение оборудования','Записать получателя и срок возврата','Проверить комплектность при возврате'),
   ('Инвентаризация','Сформировать список просроченных выдач','Сверить остатки после 30 циклов выдачи')], [4,4,6,6,4,6]),
 ('HELP', 'Заявки на ремонт в кампусе', 'Назначить ответственного по каждой из 15 тестовых заявок и проверить эскалацию просрочек.', 1600,
  [('Приём обращений','Описать категории неисправностей и сроки реакции','Создать форму с номером помещения и фото'),
   ('Диспетчеризация','Маршрутизировать обращения по дежурным службам','Настроить уведомление при нарушении срока'),
   ('Контроль результата','Добавить подтверждение ремонта и повторное открытие','Проверить маршруты и сроки на 15 заявках')], [4,6,6,4,6,6])
]


def load(c):
    c.execute(select(db.schema_versions).with_for_update()).all()
    ids = [stable('campus:'+x[0]) for x in PROJECTS]
    if db.find(c,'program',PROGRAM):
        if not all(db.find(c,'project',p) and db.find(c,'plan',stable(p+'/v1')) for p in ids):
            raise ValueError('Неполный комплект. Проверьте программу CAMPUS вручную.')
        print('Все три проекта уже существуют. Изменения сохранены без перезаписи.')
        return
    codes = {x[0] for x in PROJECTS}
    if any(r['id'] in ids or r['data']['code'] in codes for r in db.all_rows(c,'project',PORT)) or any(
        r['data']['code']=='CAMPUS' for r in db.all_rows(c,'program',PORT)):
        raise ValueError('Один из кодов уже занят.')
    manager = db.find(c,'project',PROJECT)['data']['managerSubject']
    if hr_required() and manager not in active_manager_profiles(c):
        raise ValueError('Проверьте актуальность кадрового справочника и руководителя ERP-A.')
    today = datetime.now(ZoneInfo('Europe/Moscow')).date()
    def day(i): return (today+timedelta(days=i)).isoformat()
    opts = catalog_options(c)
    skills = {s['employeeId']:s for r in db.all_rows(c,'skill',PORT) for s in [r['data']]
              if s['role'] in {v['id'] for v in opts['specialties']} and s['grade'] in {v['id'] for v in opts['grades']}}
    if hr_required():
        skills = {e:s for e,s in skills.items() if (db.find(c,'employee',e) or {}).get('data',{}).get('eligibleForAssignment')}
    calendar = {(a['employeeId'],a['date']):a for r in db.all_rows(c,'availability',PORT)
                for a in [r['data']] if a['status']=='CONFIRMED'}
    used=Counter()
    for r in db.all_rows(c,'plan'):
        v=r['data']
        if v['status'] in ('ARCHIVED','REJECTED','SUPERSEDED'):continue
        for a in v['allocations']:
            if a['status']!='CANCELLED':used[a['employeeId'],a['date']]+=hours(a['hours'])
    db.put(c,'program',dict(id=PROGRAM,portfolioId=PORT,code='CAMPUS',name='Цифровой кампус',
        goal='Организовать работу с помещениями, приборами и заявками на ремонт.',revision=1,status='ACTIVE'),PORT)
    workload=Counter()
    for i,(code,name,goal,rate,phases,efforts) in enumerate(PROJECTS):
        pid=ids[i]
        def key(x):return stable(pid+'/'+str(x))
        vid=key('v1')
        if db.find(c,'plan',vid) or db.find(c,'forecast_input',vid):raise ValueError('Занят ID версии')
        total=sum(efforts)
        items=[]; deps=[]; demands=[]; allocations=[]
        def item(k,parent,kind,title,start,end,h):
            items.append(dict(id=key(k),logicalItemId=key('logical'+k),parentItemId=key(parent) if parent else None,
                              type=kind,name=title,start=start,finish=end,plannedHours=h))
        prev=None
        cursor=i
        for j,h in enumerate(efforts):
            while cursor<29:
                dt=day(cursor)
                cursor+=1
                choices=[e for e in skills if hours(calendar.get((e,dt),{}).get('availableHours',0))-used[e,dt]>=h]
                if choices and (today+timedelta(days=cursor-1)).weekday()<5:break
            else:raise ValueError('Недостаточно свободных часов в подтверждённом календаре. Импорт отменён.')
            emp=min(choices,key=lambda e:(workload[e],e))
            used[emp,dt]+=h;workload[emp]+=h
            k='work'+str(j)
            item(k,'phase'+str(j//2),'FEATURE',phases[j//2][1+j%2],dt,dt,h)
            if prev:deps.append(dict(id=key('fs'+k),type='FS',predecessorId=key(prev),successorId=key(k),lagWorkingDays=0))
            prev=k
            demands.append(dict(id=key('d'+k),planItemId=key(k),roleCode=skills[emp]['role'],
                gradeCode=skills[emp]['grade'],periodStart=dt,periodEnd=dt,hours=h))
            allocations.append(dict(id=key('a'+k),demandId=key('d'+k),employeeId=emp,date=dt,hours=h,status='PROPOSED'))
        while (today+timedelta(days=cursor)).weekday()>4:cursor+=1
        if cursor>29:raise ValueError('Нет дня для приёмки в горизонте плана')
        works=items;items=[]
        item('release',None,'RELEASE',name+' · 1.0',works[0]['start'],day(cursor),total)
        for n,phase in enumerate(phases):
            pair=works[2*n:2*n+2]
            item('phase'+str(n),'release','EPIC',phase[0],pair[0]['start'],pair[1]['finish'],sum(x['plannedHours'] for x in pair))
            items.extend(pair)
        item('end','release','MILESTONE','Приёмка пилота · '+code,day(cursor),day(cursor),0)
        deps.append(dict(id=key('final'),type='FS',predecessorId=key(prev),successorId=key('end'),lagWorkingDays=0))
        v=dict(id=vid,projectId=pid,name=name+' · пилот',planningMode='ROLLING',horizonStart=day(0),horizonEnd=day(29),
               items=items,dependencies=deps,demands=demands,allocations=allocations,revision=1,contentRevision=1,
               reviewRound=0,kind='PLAN',baseVersionId=None,versionNumber=1,status='DRAFT',dataAsOf=None,
               baselineBudget=(total+4)*rate,currencyCode='RUB',reviewers=[],decisions=[])
        validate_draft(v)
        check_resources(dict(v,allocations=[dict(a,status='CONFIRMED') for a in allocations]),calendar)
        db.put(c,'project',dict(id=pid,portfolioId=PORT,programId=PROGRAM,code=code,name=name,goal=goal,
            managerSubject=manager,priority=i+2,revision=1,status='DRAFT',activePlanVersionId=None,hourBudgetCents=(total+4)*100),PORT,pid)
        db.put(c,'plan',v,PORT,pid)
        db.put(c,'forecast_input',dict(id=vid,etc=total,rate=rate,currencyCode='RUB',author='campus-demo',asOf=db.now()),PORT,pid)
        c.execute(db.audit.insert().values(id=db.uid(),subject='campus-demo',action='campus-draft',
                  project_id=pid,occurred_at=db.now(),details={'planVersionId':vid,'code':code}))
        print(code,name,total,'ч ·',works[0]['start'],'—',day(cursor),'·',len(set(a['employeeId'] for a in allocations)),'исп.')


if __name__=='__main__':
    with db.engine.begin() as conn:load(conn)
    print('Проверено · CAMPUS · 3 проекта, 18 работ, 18 назначений.')
