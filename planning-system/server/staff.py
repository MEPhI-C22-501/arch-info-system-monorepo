"""Directory membership and rolling calendars for the shared course portfolio."""
from collections import defaultdict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from sqlalchemy import select
from . import storage as db
from .auth import DEMO_PORTFOLIO
from .reference_manager import SNAPSHOT_ID, cache_status

AUTO = 'rm-5x2'


def today():
    return datetime.now(ZoneInfo('Europe/Moscow')).date()


def source(c):
    snap = db.find(c, 'hr_snapshot', SNAPSHOT_ID)
    return snap['data'].get('collections',{}) if snap else {}


def active(person, dt):
    return (not person.get('isDeleted') and not person.get('sourceMissing')
            and person.get('employmentState', 'EMPLOYED') == 'EMPLOYED'
            and (person.get('hireDate') or dt) <= dt <= (person.get('dismissalDate') or dt))


def absences(data):
    result = defaultdict(list)
    for row in data.get('absences', []):
        if not row['is_deleted']:
            result['employees/'+str(row['employee_id'])].append((row['start_date'], row['end_date']))
    return result


def directory(c):
    data = source(c)
    dt = today().isoformat()
    def names(kind):
        return {r['id']: r.get('name') for r in data.get(kind, []) if not r['is_deleted']}
    units, positions = names('org_units'), names('positions')
    result = {}
    for row in data.get('employees', []):
        emp = 'employees/'+str(row['id'])
        result[emp] = dict(departments=[], positions=[],
                           fullName=' '.join(row[k].strip() for k in ('family_name','given_name','middle_name') if row.get(k)))
    for row in data.get('assignments', []):
        if row['is_deleted'] or not row['start_date'] <= dt <= (row.get('end_date') or dt):
            continue
        entry = result.get('employees/'+str(row['employee_id']))
        if entry is None:
            continue
        for key, name in [('departments', units.get(row['org_unit_id'])), ('positions', positions.get(row['position_id']))]:
            if name and name not in entry[key]:
                entry[key].append(name)
    return result


def sync(c):
    # Same serialization as manual edits. No updates of historical dates or signed plans.
    c.execute(select(db.schema_versions).with_for_update()).all()
    if not db.find(c,'portfolio',DEMO_PORTFOLIO) or cache_status(c)['quality'] != 'CURRENT':
        return 0
    start = today()
    days = [(start+timedelta(days=n)) for n in range(30)]
    away = absences(source(c))
    existing = {(r['data']['employeeId'],r['data']['date']):r for r in db.all_rows(c,'availability')
                if days[0].isoformat() <= r['data']['date'] <= days[-1].isoformat()}
    inserts, changed = [], set()
    for person in db.all_rows(c,'employee'):
        p = person['data']
        if p.get('source') != 'ReferenceManager':
            continue
        emp = person['id']
        for day in days:
            dt = day.isoformat()
            old = existing.get((emp,dt))
            employed = active(p,dt)
            if old:
                v = old['data']
                if old['portfolio_id'] != DEMO_PORTFOLIO or (v.get('calendarCode') != AUTO and
                        not (v.get('calendarCode') == 'training-5x2' and old['revision']==1)):
                    continue
            elif not employed:
                continue
            norm = 8 if employed and day.weekday()<5 else 0
            absent = norm if any(a<=dt<=b for a,b in away[emp]) else 0
            uid = old['id'] if old else db.uid()
            row = dict(id=uid,employeeId=emp,date=dt,calendarCode=AUTO,timeZone='Europe/Moscow',
                       nominalHours=norm,absenceHours=absent,availableHours=norm-absent,status='CONFIRMED')
            if not old:
                inserts.append(dict(kind='availability',id=uid,portfolio_id=DEMO_PORTFOLIO,revision=1,data=row))
            elif any(v.get(k)!=val for k,val in row.items() if k!='calendarCode'):
                db.put(c,'availability',row,DEMO_PORTFOLIO,expected=old['revision'])
                changed.add((emp,dt))
    if inserts:
        c.execute(db.records.insert(),inserts)
    if changed:
        for record in db.all_rows(c,'plan',DEMO_PORTFOLIO):
            plan=record['data']
            if plan['status'] not in ('DRAFT','ON_REVIEW'):
                continue
            affected=[a for a in plan['allocations'] if (a['employeeId'],a['date']) in changed and a['status']=='CONFIRMED']
            if affected:
                for a in affected:
                    a['status']='PROPOSED'
                plan.update(status='DRAFT',revision=plan['revision']+1,contentRevision=plan['contentRevision']+1,decisions=[])
                db.put(c,'plan',plan,DEMO_PORTFOLIO,record['project_id'])
    if inserts or changed:
        c.execute(db.audit.insert().values(id=db.uid(),subject='planning-worker',action='hr_calendar',
                  occurred_at=db.now(),details=dict(created=len(inserts),updated=len(changed))))
    return len(inserts)+len(changed)
