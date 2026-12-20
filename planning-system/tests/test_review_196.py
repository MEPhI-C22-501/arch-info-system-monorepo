"""Regressions for review 196 and Reports issue 147, using real API authorization."""
import copy
import json
from pathlib import Path
from uuid import uuid4
import pytest
from fastapi import HTTPException
from server import storage as db
from server.auth import DEMO_PROJECT, ROLES, SERVICE_ROLES
from server.reference_manager import ReferenceManagerError, cache_status, catalog_options, refresh_cache, validate_new_demands
from server.reports_fixture import prepare, PORT
from test_application import call
from test_reference_manager import FixtureClient


def test_reports_fixture_real_demo_tokens_scopes_pagination_and_replay(client):
    with db.engine.connect() as c:original=copy.deepcopy(db.find(c,'project',DEMO_PROJECT)['data'])
    fixture=prepare();assert prepare()==fixture
    body={'portfolioId':PORT};key=str(uuid4())
    plain=call(client,'POST','exports',body,role='S-06',key=key,expected=202)
    paid=call(client,'POST','exports',body,role='S-06-cost',key=key,expected=202)
    assert plain['batchId']!=paid['batchId']
    call(client,'GET','exports/'+paid['batchId'],role='S-06',expected=403)
    rows=[];cursor=None;pages=0
    while True:
        path='exports/'+plain['batchId']+'/rows?pageSize=2'+('&cursor='+cursor if cursor else '')
        page=call(client,'GET',path,role='S-06');assert call(client,'GET',path,role='S-06')==page
        rows+=page['items'];pages+=1;cursor=page.get('nextCursor')
        if not cursor:break
    assert pages==12 and len(rows)==24
    assert {x['entityType']:x['count'] for x in plain['counts']}==fixture['counts']
    assert all('baselineBudget' not in row['data'] for row in rows)
    call(client,'GET','exports/'+fixture['expiredBatchId'],role='S-06',expected=409)
    assert prepare(True)['activeVersion']==3
    fresh=call(client,'POST','exports',body,role='S-06',expected=202)
    assert {x['entityType']:x['count'] for x in fresh['counts']}['plan']==3
    assert call(client,'GET','exports/'+plain['batchId'],role='S-06')==plain
    with db.engine.connect() as c:assert db.find(c,'project',DEMO_PROJECT)['data']==original


def test_fixture_refuses_oidc_and_unknown_demo_tokens(client,monkeypatch):
    assert client.get('/api/v1/projects',headers={'Authorization':'Bearer demo-S-06-cost-more'}).status_code==401
    monkeypatch.setenv('AUTH_MODE','oidc')
    with pytest.raises(RuntimeError):prepare()


def test_failed_refresh_immediately_marks_snapshot_stale_and_recovers(client):
    fixture=FixtureClient();refresh_cache(fixture)
    with db.engine.connect() as c:old=copy.deepcopy(db.find(c,'hr_snapshot','reference-manager-current')['data'])
    class Failed:
        def fetch(self,**kwargs):raise ReferenceManagerError('RM read refused with HTTP 403')
    with pytest.raises(ReferenceManagerError):refresh_cache(Failed())
    with db.engine.connect() as c:
        assert db.find(c,'hr_snapshot','reference-manager-current')['data']==old
        assert cache_status(c)['quality']=='STALE' and cache_status(c)['refreshFailed']
    workspace=call(client,'GET','workspace?projectId='+DEMO_PROJECT)
    assert workspace['hrCache']['refreshFailed']
    refresh_cache(fixture)
    with db.engine.connect() as c:assert cache_status(c)['quality']=='CURRENT'


def test_catalog_is_rm_owned_and_deleted_values_cannot_be_new_demands(client,monkeypatch):
    fixture=FixtureClient();refresh_cache(fixture);monkeypatch.setenv('HR_MODE','real')
    demand={'id':str(uuid4()),'roleCode':'developer','gradeCode':'middle'}
    with db.engine.connect() as c:
        assert catalog_options(c)['specialties']==[{'id':'developer','name':'Разработчик'}]
        validate_new_demands(c,[demand])
    fixture.collections['project_roles'][0].update(revision=2,is_deleted=True)
    refresh_cache(fixture)
    with db.engine.connect() as c:
        with pytest.raises(HTTPException) as exc:validate_new_demands(c,[demand])
        assert exc.value.status_code==422
        validate_new_demands(c,[demand],[demand])  # historical demands retain their code


def test_client_role_catalog_matches_infra_and_excludes_legacy_aliases():
    root=Path(__file__).resolve().parents[2]
    config=json.loads((root/'infra/keycloak/realm/desired.json').read_text())
    roles=next(c['roles'] for c in config['clients'] if c['clientId']=='planning-system')
    assert set(roles)==set(ROLES)|SERVICE_ROLES|{'cost.read','cost.write','global-scope'}
    assert set(config['compositeRoles']['superadmin']['planning-system']) == {'SUPERADMIN', 'global-scope'}
    assert not {'R-01','R-02','R-03'} & set(roles)


def test_catalog_rename_preserves_code_but_supplier_code_change_is_rejected(client):
    fixture=FixtureClient();refresh_cache(fixture)
    fixture.collections['project_roles'][0].update(revision=2,name='Новое название')
    refresh_cache(fixture)
    with db.engine.connect() as c:assert catalog_options(c)['specialties']==[{'id':'developer','name':'Новое название'}]
    fixture.collections['project_roles'][0].update(revision=3,code='unexpected-new-code')
    with pytest.raises(ReferenceManagerError):refresh_cache(fixture)
    with db.engine.connect() as c:assert catalog_options(c)['specialties'][0]['id']=='developer'
