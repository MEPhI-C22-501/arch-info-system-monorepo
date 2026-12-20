from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from test_application import PID, PORT, VID, call, plan, activate


def test_new_period(client):
    body=dict(baseVersionId=None,kind='PLAN',name='Календарь')
    path=f'projects/{PID}/versions'
    today=datetime.now(ZoneInfo('Europe/Moscow')).date()
    v=call(client,'POST',path,body,expected=201)
    assert (v['planningMode'],v['horizonStart'],v['horizonEnd'])==('ROLLING',str(today),str(today+timedelta(days=29)))
    custom=dict(body,planningMode='ANNUAL',horizonStart='2026-12-20',horizonEnd='2027-01-18')
    call(client,'POST',path,custom,expected=422)
    custom['planningMode']='ROLLING'
    assert call(client,'POST',path,custom,expected=201)['horizonEnd']=='2027-01-18'
    assert plan(client)['horizonStart']=='2026-10-05'


def test_preview_is_read_only(client):
    v=plan(client)
    item=next(i for i in v['items'] if i['type']=='RELEASE')
    path=f'versions/{VID}/preview'
    b=dict(itemId=item['id'],start='2026-10-12',finish='2026-10-16')
    preview=call(client,'POST',path,b,revision=v['revision'])
    assert len(preview['changes'])>=3 and preview['reconfirm']==1
    assert plan(client)==v
    call(client,'POST',path,b,revision=999,expected=412)
    call(client,'POST',path,b,role='R-05',revision=1,expected=403)


def test_overview_scope(client):
    for role in ['R-01','R-02','R-03','R-04']:
        view=call(client,'GET','overview',role=role)
        assert any(p['id']==VID for p in view['plans'])
        if role=='R-04':
            assert not view['tasks'] and not any(p['forecasts'] for p in view['plans'])
    assert call(client,'GET','overview',role='R-05')=={'mine':[]}
    assert set(call(client,'GET','overview',role='R-06'))=={'errors','publications'}
    activate(client)
    assert any(n["reason"]=="План активирован" for n in call(client,"GET","overview")["notices"])
    mine=call(client,'GET','overview',role='R-05')['mine']
    assert len(mine)==1 and mine[0]['hours']==6 and 'employeeId' not in mine[0]


def test_atomic_staffing(client):
    v=plan(client)
    d=v['demands'][0]
    path=f'versions/{VID}/staffing'
    initial=call(client,'GET','assignments?projectId='+PID)['items'][0]
    call(client,'PATCH',f"versions/{VID}/assignments/{initial['id']}",
         {**{k:initial[k] for k in ('hours','date','employeeId','demandId')},'status':'CANCELLED'},revision=v['revision'])
    rev=plan(client)['revision']
    body=dict(demandId=d['id'])
    assert not call(client,'POST',path,body,revision=rev)['rows']
    for emp in ['employees/demo-1','employees/demo-2']:
        skill=dict(employeeId=emp,role=d['roleCode'],grade=d['gradeCode'],portfolio=PORT)
        call(client,'PUT','qualification',skill,role='R-04',revision='0')
    suggestion=call(client,'POST',path,body,revision=rev)
    assert suggestion['missing']==0 and len(suggestion['rows'])==1
    row=suggestion['rows'][0]
    assert row['employeeId']=='employees/demo-2'
    call(client,'POST',path,dict(body,rows=[row,row]),revision=rev,expected=422)
    assert plan(client)['revision']==rev
    call(client,'POST',path,dict(body,rows=[row]),revision=rev)
    assert plan(client)['allocations'][-1]['status']=='PROPOSED'
    call(client,'POST',path,body,revision=rev,expected=412)


def test_priority_and_new_day(client):
    p=call(client,'GET','projects/'+PID)
    call(client,'PATCH','projects/'+PID,dict(priority=2),revision=p['revision'],expected=403)
    updated=call(client,'PATCH','projects/'+PID,dict(priority=2),role='R-01',revision=p['revision'])
    assert updated['priority']==2
    body=dict(portfolioId=PORT,employeeId='employees/demo-1',date='2026-12-21',nominalHours=8,absenceHours=2,
              availableHours=6,calendarCode='manual',timeZone='Europe/Moscow',status='CONFIRMED')
    call(client,'POST','availability',body,role='R-04',expected=201)
    data=call(client,'GET','overview',role='R-04')
    assert any(r['date']==body['date'] and r['availableHours']==6 for r in data['availability'])
