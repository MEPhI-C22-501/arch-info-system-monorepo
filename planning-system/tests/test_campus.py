from scripts.campus import load, PROJECTS, stable
from server.training_calendar import fill
from server import storage as db
from test_application import call
from collections import Counter
import pytest


def test_campus(client):
    with pytest.raises(ValueError),db.engine.begin() as c:load(c)
    with db.engine.begin() as c:
        fill(c)
        load(c)
        load(c)
        assert len(db.all_rows(c,'project'))==4
        assert not db.all_rows(c,'publication')
    used=Counter()
    for code,*_ in PROJECTS:
        pid=stable('campus:'+code)
        v=call(client,'GET','versions/'+stable(pid+'/v1'))
        assert len(v['items'])==11 and len(v['dependencies'])==6
        assert len(v['allocations'])==len(v['demands'])==6
        assert call(client,'GET','workspace?projectId='+pid)['version']==1
        for a in v['allocations']:used[a['employeeId'],a['date']]+=a['hours']
    assert max(used.values())<=8
