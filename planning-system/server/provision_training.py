"""One-off CLI for the isolated course stack. Secrets arrive via stdin only."""
import json
import sys
from urllib.parse import urlencode
from urllib.request import Request, urlopen

BASE = 'http://keycloak:8080'
LOGIN = 'plan-superadmin'


def provision(admin, secret, password, data):
    form = urlencode(dict(client_id='admin-cli', grant_type='password',
                          username=admin, password=secret)).encode()
    with urlopen(BASE+'/realms/master/protocol/openid-connect/token', form, timeout=15) as res:
        token = json.load(res)['access_token']

    def api(path, body=None, method=None):
        headers = {'Authorization': 'Bearer '+token, 'Content-Type': 'application/json'}
        req = Request(BASE+'/admin/realms/arch-info-system/'+path,
                      None if body is None else json.dumps(body).encode(), headers, method=method)
        with urlopen(req, timeout=15) as res:
            if path=='users' and body is not None:
                return res.headers['Location'].rstrip('/').split('/')[-1]
            return json.loads(res.read() or b'null')

    client, = api('clients?clientId=planning-system')
    path = 'clients/'+client['id']
    lookup = 'users?username='+LOGIN+'&exact=true'
    users = api(lookup)
    attrs = dict(portfolio_ids=[data['portfolio']], project_ids=data['projects'],
                 employee_ids=data['employees'])
    if users:
        user, = users
        existing = api('users/'+user['id']+'/role-mappings/'+path)
        if not any(r['name']=='SUPERADMIN' for r in existing):
            raise RuntimeError('Логин занят. Права существующего пользователя не изменены.')
    if not any(r['name']=='SUPERADMIN' for r in api(path+'/roles')):
        api(path+'/roles', {'name':'SUPERADMIN'})
    role = api(path+'/roles/SUPERADMIN')
    if role['composite'] or role['containerId'] != client['id']:
        raise RuntimeError('Проверьте состав роли Planning.')
    scope = path+'/scope-mappings/'+path
    if role['id'] not in {r['id'] for r in api(scope)}:
        api(scope, [role])
    if not users:
        created = api('users', dict(username=LOGIN, firstName='Planning', lastName='Superadmin',
            enabled=True, email=LOGIN+'@example.invalid', emailVerified=True, attributes=attrs,
            credentials=[dict(type='password', temporary=False, value=password)]))
        user, = api(lookup)
        if user.get('username') != LOGIN or user['id'] != created:
            raise RuntimeError('Ошибка проверки логина')
        api('users/'+user['id']+'/role-mappings/'+path, [role])
    uid = 'users/'+user['id']
    current = api(uid)
    if not current['enabled'] or any(set(current.get('attributes',{}).get(k,[])) != set(v)
                                     for k,v in attrs.items()):
        raise RuntimeError('Проверьте области доступа plan-superadmin в Keycloak.')
    if role['id'] not in {r['id'] for r in api(uid+'/role-mappings/'+path)}:
        raise RuntimeError('Не подтверждена роль SUPERADMIN')
    print('plan-superadmin · SUPERADMIN ·', 'уже существует, пароль сохранён' if users else 'создан')


if __name__ == '__main__':
    admin, secret, password, data = sys.stdin.read().splitlines()
    if not admin or not secret or len(password)<24:
        raise ValueError('Не заданы параметры входа')
    provision(admin, secret, password, json.loads(data))
