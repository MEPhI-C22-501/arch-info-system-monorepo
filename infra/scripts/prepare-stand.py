#!/usr/bin/env python3
"""Prepare private environment and host-specific configuration for the VM stand."""

import argparse
import ipaddress
import json
import re
import secrets
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / '.stand'
OIDC_CLIENTS = {
    'task-tracker': ('tracker', '/auth/callback', ''),
    'planning-system': ('planning', '/', None),
    'qa-system': ('qa', '/auth/callback', None),
    'reference-manager-ui': ('reference', '/admin/', '/admin/'),
    'reports': ('reports', '/ui/callback', '/ui/'),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('domain', help='DNS suffix, for example demo.example.org')
    parser.add_argument('--bind-ip', type=ipaddress.IPv4Address, required=True)
    parser.add_argument('--tls-dir', type=Path, required=True, help='VM directory with fullchain.pem and privkey.pem')
    args = parser.parse_args()
    domain = args.domain.lower()
    label = r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
    if len(domain) > 244 or not re.fullmatch(rf'{label}(?:\.{label})+', domain):
        parser.error('domain must be a DNS suffix without a scheme, port or path')
    tls_dir = str(args.tls_dir)
    if not args.tls_dir.is_absolute() or any(char in tls_dir for char in "'\r\n"):
        parser.error('--tls-dir must be an absolute path without quotes or newlines')
    if OUTPUT.exists():
        parser.error(f'{OUTPUT} already exists. Keep its credentials for the existing stand.')

    runtime = {
        'STAND_DOMAIN': domain,
        'STAND_BIND_IP': str(args.bind_ip),
        'STAND_TLS_DIR': tls_dir,
        'KC_BOOTSTRAP_ADMIN_USERNAME': 'stand-admin',
        'MINIO_ROOT_USER': 'stand-minio',
    }
    overlay = (ROOT / 'infra/stand/compose.override.yaml').read_text(encoding='utf-8')
    required = re.findall(r'\$\{([A-Z0-9_]+):\?}', overlay)
    for name in dict.fromkeys(required):
        if name not in runtime:
            runtime[name] = secrets.token_hex(32)

    realm = json.loads((ROOT / 'infra/keycloak/realm/desired.json').read_text(encoding='utf-8'))
    realm['sslRequired'] = 'external'
    for client in realm['clients']:
        client_id = client['clientId']
        if client_id not in OIDC_CLIENTS:
            client.update(standardFlowEnabled=False, redirectUris=[], webOrigins=[])
            client.pop('postLogoutRedirectUris', None)
            continue
        host, callback, logout = OIDC_CLIENTS[client_id]
        origin = f'https://{host}.{domain}'
        client.update(redirectUris=[origin + callback], webOrigins=[origin])
        if logout is not None:
            client['postLogoutRedirectUris'] = [origin + logout]
    for user in realm['users']:
        password_name = f"STAND_{user['username'].upper()}_PASSWORD"
        if password_name not in runtime:
            parser.error(f'no stand password configured for {user["username"]}')
        user['passwordEnv'] = password_name

    reference = ROOT / 'infra/config/reference-manager'
    configurations = {'realm.json': json.dumps(realm, ensure_ascii=False, indent=2) + '\n'}
    for original, target in (
        ('auth.yaml', 'reference-auth.yaml'),
        ('ui-config.js', 'reference-ui.js'),
        ('ui-nginx.conf', 'reference-nginx.conf'),
    ):
        configurations[target] = (reference / original).read_text(encoding='utf-8').replace(
            'http://localhost:8081', f'https://sso.{domain}'
        )

    OUTPUT.mkdir(mode=0o700)
    env_file = OUTPUT / '.env'
    env_file.touch(mode=0o600)
    env_file.write_text(''.join(f"{name}='{value}'\n" for name, value in runtime.items()), encoding='utf-8')
    for filename, content in configurations.items():
        target = OUTPUT / filename
        target.write_text(content, encoding='utf-8')
        target.chmod(0o644)
    print(f'Prepared {OUTPUT}. Use docker compose --env-file .stand/.env -f compose.stand.yaml --profile modules.')


if __name__ == '__main__':
    main()
