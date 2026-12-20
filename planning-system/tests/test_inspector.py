from test_application import headers,call
from server import storage as db
from server.training_calendar import fill
from server.inspector import mask


def test_access_and_inspector(client):
    for role in ['R-01','R-02','R-03','R-04','R-05','R-06']:
        h=headers('R-07')|{'X-Planning-Role':role}
        me=client.get('/api/v1/me',headers=h).json()
        assert me['superadmin'] and me['roles']==[role] and me['subject']=='demo-R-07'
        assert client.get('/api/v1/inspector',headers=headers(role)).status_code==403
        assert client.get('/api/v1/me',headers=headers(role)|{'X-Planning-Role':'R-01'}).status_code==403
    for table in ('records','audit','schema_versions','request_results'):
        assert len(call(client,'GET','inspector?table='+table,role='R-07')['rows'])<=20
    call(client,'GET','inspector?table=unknown',role='R-07',expected=422)
    assert mask({'a':[{'access_token':'x'}]})['a'][0]['access_token']=='[скрыто]'


def test_calendar(client):
    with db.engine.begin() as c:
        first=fill(c)
        assert len(first['employees'])==2
        second=fill(c)
        assert second['daysAdded']==second['skillsAdded']==0
