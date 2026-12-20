from datetime import date
import pytest
from fastapi import HTTPException
from server import staff, storage as db
from server.auth import DEMO_PORTFOLIO as PORT
from server.reference_manager import refresh_cache, validate_new_allocations
from test_reference_manager import FixtureClient, employee, source_row
from test_application import call, stable


@pytest.fixture
def hr(client,monkeypatch):
    monkeypatch.setattr(staff,'today',lambda:date(2026,12,1))
    fixture=FixtureClient()
    fixture.collections['employees'].append(employee(2,hire_date='2026-12-03',dismissal_date='2026-12-07'))
    refresh_cache(fixture)
    return fixture


def calendar(c):
    return {(r['data']['employeeId'],r['data']['date']):r for r in db.all_rows(c,'availability',PORT)}


def test_directory_and_scope(hr,client):
    people=call(client,'GET','overview')['people']
    first=next(p for p in people if p['id']=='employees/1')
    assert first['departments']==['ИТ'] and first['positions']==['Разработчик']
    assert first['active'] and not first.get('grade')
    assert not next(p for p in people if p['id']=='employees/2')['active']
    assert not any(p['id']=='employees/1' for p in call(client,'GET','overview',role='R-04')['people'])
    assert 'people' not in call(client,'GET','overview',role='R-05')


def test_fill_dates_and_replay(hr,monkeypatch):
    with db.engine.begin() as c:
        assert staff.sync(c)==35 and staff.sync(c)==0
        days=calendar(c)
        assert ('employees/2','2026-12-02') not in days and ('employees/2','2026-12-08') not in days
        assert days['employees/2','2026-12-05']['data']['availableHours']==0
        assert days['employees/1','2026-12-01']['data']['absenceHours']==8
        assert days['employees/1','2026-12-11']['data']['availableHours']==8
        monkeypatch.setattr(staff,'today',lambda:date(2026,12,2))
        assert staff.sync(c)==1


def test_sick_leave_and_manual_override(hr):
    with db.engine.begin() as c:
        staff.sync(c)
        days=calendar(c)
        row=days['employees/1','2026-12-14']['data']
        db.put(c,'availability',dict(row,calendarCode='manual',availableHours=3,absenceHours=5),PORT)
        v=db.find(c,'plan',stable('plan'))['data']
        v.update(status='ON_REVIEW')
        v['allocations'][0].update(employeeId='employees/1',date='2026-12-11',status='CONFIRMED')
        db.put(c,'plan',v,PORT,v['projectId'])
    sick=source_row(42,employee_id=1,start_date='2026-12-11',end_date='2026-12-14',kind='SICK_LEAVE')
    hr.collections['absences'].append(sick)
    refresh_cache(hr)
    with db.engine.begin() as c:
        staff.sync(c)
        days=calendar(c)
        assert days['employees/1','2026-12-11']['data']['availableHours']==0
        assert days['employees/1','2026-12-14']['data']['availableHours']==3
        with pytest.raises(HTTPException):
            validate_new_allocations(c,[dict(id='x',employeeId='employees/1',date='2026-12-14',status='PROPOSED')])
        plan=db.find(c,'plan',stable('plan'))['data']
        assert plan['status']=='DRAFT' and plan['allocations'][0]['status']=='PROPOSED'
    sick.update(is_deleted=True,revision=2)
    refresh_cache(hr)
    with db.engine.begin() as c:
        staff.sync(c)
        assert calendar(c)['employees/1','2026-12-11']['data']['availableHours']==8


def test_dismissal_preserves_history(hr,client):
    with db.engine.begin() as c:staff.sync(c)
    hr.collections['employees'][0].update(revision=2,employment_state='DISMISSED',dismissal_date='2026-11-30')
    refresh_cache(hr)
    with db.engine.begin() as c:
        staff.sync(c)
        assert calendar(c)['employees/1','2026-12-11']['data']['availableHours']==0
    p=next(x for x in call(client,'GET','overview')['people'] if x['id']=='employees/1')
    assert p['name']=='Иванов Иван Иванович' and not p['eligibleForAssignment'] and not p['active']


def test_hr_absence_overrides_display_not_stored_manual_day(hr,client):
    with db.engine.begin() as c:
        db.put(c,'availability',dict(id='manual-day',employeeId='employees/1',date='2026-12-02',
               nominalHours=6,absenceHours=0,availableHours=6,status='CONFIRMED',calendarCode='manual'),PORT)
        staff.sync(c)
    day=next(x for x in call(client,'GET','overview')['availability'] if x['id']=='manual-day')
    assert day['availableHours']==6 and day['hrAbsent']
