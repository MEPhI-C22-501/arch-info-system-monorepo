"""Explicit, additive fill for the course stand. Never writes to Reference Manager."""
import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from uuid import NAMESPACE_URL, uuid5
from sqlalchemy import select
from . import storage as db
from .auth import DEMO_PORTFOLIO as PORT
from .reference_manager import SNAPSHOT_ID, catalog_options, cache_status, hr_required


def fill(c):
    c.execute(select(db.schema_versions).with_for_update()).all()
    if hr_required() and cache_status(c)['quality']!='CURRENT':
        raise ValueError('Сначала обновите кадровый справочник Planning.')
    start=datetime.now(ZoneInfo('Europe/Moscow')).date()
    existing={(r['data']['employeeId'],r['data']['date']) for r in db.all_rows(c,'availability')}
    people=sorted({r['data']['employeeId'] for r in db.all_rows(c,'availability',PORT)})
    snapshot=db.find(c,'hr_snapshot',SNAPSHOT_ID)
    absences=snapshot['data']['collections'].get('absences',[]) if snapshot else []
    options=catalog_options(c)
    plans=[r['data'] for r in db.all_rows(c,'plan',PORT)]
    added=skills=0
    eligible=[]
    for emp in people:
        profile=db.find(c,'employee',emp)
        person=profile['data'] if profile else {}
        if not person.get('eligibleForAssignment',not hr_required()):continue
        eligible.append(emp)
        pairs=set()
        for v in plans:
            if v['status']!='ACTIVE':continue
            confirmed={x['demandId'] for x in v['allocations'] if x['employeeId']==emp and x['status']=='CONFIRMED'}
            pairs.update((d['roleCode'],d['gradeCode']) for d in v['demands'] if d['id'] in confirmed)
        if not hr_required() and emp.startswith('employees/demo-'):pairs={('developer','middle')}
        uid=str(uuid5(NAMESPACE_URL,PORT+'/'+emp))
        if len(pairs)==1 and not db.find(c,'skill',uid):
            role,grade=pairs.pop()
            if role in {x['id'] for x in options['specialties']} and grade in {x['id'] for x in options['grades']}:
                db.put(c,'skill',dict(id=uid,employeeId=emp,role=role,grade=grade,source='training'),PORT)
                skills+=1
        for offset in range(30):
            day=start+timedelta(days=offset)
            dt=day.isoformat()
            if (emp,dt) in existing:continue
            if (person.get('hireDate') or dt)>dt or (person.get('dismissalDate') or dt)<dt:continue
            nominal=8 if day.weekday()<5 else 0
            absent=any(not x.get('is_deleted') and 'employees/'+str(x['employee_id'])==emp and
                       x['start_date']<=dt<=x['end_date'] for x in absences)
            row=dict(id=db.uid(),employeeId=emp,date=dt,calendarCode='training-5x2',timeZone='Europe/Moscow',
                     nominalHours=nominal,absenceHours=nominal if absent else 0,
                     availableHours=0 if absent else nominal,status='CONFIRMED')
            db.put(c,'availability',row,PORT)
            added+=1
    result=dict(daysAdded=added,skillsAdded=skills,employees=eligible,portfolio=PORT,
                projects=[r['id'] for r in db.all_rows(c,'project',PORT)])
    if added or skills:
        c.execute(db.audit.insert().values(id=db.uid(),subject='planning-training',project_id=None,
                  action='training_calendar',occurred_at=db.now(),details=result))
    return result


if __name__=='__main__':
    with db.engine.begin() as conn:print(json.dumps(fill(conn)))
