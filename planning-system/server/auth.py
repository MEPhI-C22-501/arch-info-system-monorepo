import os
from dataclasses import dataclass
import jwt
from fastapi import Request, HTTPException
from .oidc import endpoint

ROLES = {'SUPERADMIN':'R-07','PORTFOLIO_OWNER':'R-01','PLANNER':'R-02','PROJECT_MANAGER':'R-03',
         'RESOURCE_MANAGER':'R-04','TEAM_MEMBER':'R-05','MODULE_ADMIN':'R-06'}
DEMO_PORTFOLIO = '10000000-0000-4000-8000-000000000001'
DEMO_PROJECT = '10000000-0000-4000-8000-000000000002'
REPORTS_FIXTURE_PORTFOLIO = '10000000-0000-4000-8000-000000000147'
SERVICE_ROLES = {'S-03','S-06','S-07'}

@dataclass
class Actor:
    subject: str
    roles: set
    scopes: set
    portfolios: set
    projects: set
    employees: set
    superadmin: bool = False
    global_scope: bool = False

def authenticated(request: Request):
    credentials = request.headers.get('Authorization', '').split()
    if len(credentials)!=2 or credentials[0].lower()!='bearer':
        raise HTTPException(401,'Нужен Bearer-токен')
    token = credentials[1]
    mode = os.environ.get('AUTH_MODE', 'oidc')
    if mode == 'demo':
        if os.environ.get('APP_ENV') != 'development':
            raise RuntimeError('Demo auth разрешён только в development')
        reports_cost = token == 'demo-S-06-cost'
        role = 'S-06' if reports_cost else token.removeprefix('demo-')
        if (not reports_cost and token != 'demo-' + role) or role not in {*ROLES.values(),'S-03','S-06','S-07'}:
            raise HTTPException(401, 'Нужен демонстрационный токен')
        scopes = {'cost.read'} if reports_cost or role in {'R-01','R-02','R-03'} else set()
        if role == 'R-02':scopes.add('cost.write')
        scopes |= {'publication.read','publication.ack','facts.write'} if role == 'S-03' else set()
        scopes |= {'reports.read','reports.export'} if role == 'S-06' else set()
        scopes |= {'qa.read'} if role == 'S-07' else set()
        return Actor(token, {role}, scopes, {DEMO_PORTFOLIO,REPORTS_FIXTURE_PORTFOLIO}, {DEMO_PROJECT}, {'employees/demo-1','employees/demo-2'} if role in {'R-04','R-07'} else {'employees/demo-1'})
    try:
        issuer = os.environ['OIDC_ISSUER'].rstrip('/'); audience = os.environ['OIDC_AUDIENCE']
        endpoint(issuer)
        client = request.app.state.jwks
        key = client.get_signing_key_from_jwt(token).key
        claims = jwt.decode(token, key, algorithms=['RS256'], audience=audience,
                            issuer=issuer, options={'require':['exp','iat','sub','iss','aud']})
        if not claims['sub'].strip() or claims.get('typ') != 'Bearer':
            raise ValueError('Expected access token')
        access = claims.get('resource_access')
        entry = access.get(os.environ.get('OIDC_ROLE_CLIENT_ID', 'planning-system')) if isinstance(access, dict) else None
        values = entry.get('roles') if isinstance(entry, dict) else None
        roles = set(values) if isinstance(values, list) and all(isinstance(value, str) for value in values) else set()
        scopes = set(claims.get('scope','').split())
        if 'cost.read' not in roles:
            scopes.discard('cost.read')
        if 'cost.write' in roles:
            scopes.add('cost.write')
        else:
            scopes.discard('cost.write')
        return Actor(claims['sub'], {ROLES[r] for r in roles if r in ROLES} | (roles & SERVICE_ROLES), scopes,
                     set(claims.get('portfolio_ids',[])), set(claims.get('project_ids',[])), set(claims.get('employee_ids',[])),
                     global_scope='global-scope' in roles)
    except Exception:
        raise HTTPException(401, 'Недействительный токен') from None


def actor(request: Request):
    user = authenticated(request)
    requested = request.headers.get('X-Planning-Role')
    if 'R-07' not in user.roles:
        if requested is not None:
            raise HTTPException(403, 'Переключать полномочия может только суперадмин Planning.')
        return user
    role = requested or 'R-02'
    if role not in {'R-01','R-02','R-03','R-04','R-05','R-06'}:
        raise HTTPException(400,'Выберите одну из шести пользовательских ролей.')
    if user.global_scope:
        from . import storage as db
        # Only the platform administrator follows new resources without a new token.
        targets = {'portfolio': user.portfolios, 'project': user.projects, 'employee': user.employees}
        records = db.records.c
        query = db.select(records.kind, records.id).where(records.kind.in_(list(targets)))
        with db.engine.connect() as connection:
            for kind, identifier in connection.execute(query):
                targets[kind].add(identifier)
    user.superadmin = True
    user.roles = {role}
    user.scopes = {'cost.read'} if role in {'R-01','R-02','R-03'} else set()
    if role=='R-02':
        user.scopes.add('cost.write')
    request.state.effective_role = role
    return user
