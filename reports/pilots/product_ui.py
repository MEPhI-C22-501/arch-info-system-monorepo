"""First-party Reports UI: the React build from ui/dist. Tokens stay in browser memory.

Every /ui/... route returns index.html (the client router decides); /ui/assets/<file>
returns a hashed build file. The CSP forbids inline scripts and styles.
"""
import os
import re
from html import escape
from pathlib import Path
from urllib.parse import urlsplit

DIST = Path(__file__).parent/'ui'/'dist'
TYPES = {'.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml'}
HEADERS = {'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
           'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; "
                                      "base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'"}


def browser_headers():
    issuer = urlsplit(os.getenv('REPORTS_OIDC_ISSUER', 'http://localhost:8180'))
    origin = f'{issuer.scheme}://{issuer.netloc}'
    connect = "'self'"
    if re.fullmatch(r'https?://(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::[0-9]+)?', origin):
        connect += ' ' + origin
    return {**HEADERS, 'Content-Security-Policy': f"{HEADERS['Content-Security-Policy']}; connect-src {connect}"}


def browser_config(data):
    """Make the public endpoints follow the running API, including after image promotion."""
    settings = {
        'oidc-issuer': os.getenv('REPORTS_OIDC_ISSUER', '').rstrip('/'),
        'oidc-client-id': os.getenv('REPORTS_OIDC_CLIENT_ID', ''),
        'superset-url': os.getenv('REPORTS_SUPERSET_URL', '').rstrip('/'),
    }
    tags = ''.join(f'<meta name="reports-{name}" content="{escape(value)}">'
                   for name, value in settings.items() if value)
    return data.replace(b'</head>', tags.encode() + b'</head>', 1)


def serve(handler):
    path = urlsplit(handler.path).path
    asset = re.fullmatch(r'/ui/assets/([A-Za-z0-9_.-]+)', path)
    if asset:
        target = DIST/'assets'/asset.group(1)
        if target.suffix not in TYPES or not target.is_file(): return False
        name, mime, cache = target, TYPES[target.suffix], 'public, max-age=31536000, immutable'
    elif path == '/ui' or path.startswith('/ui/') or re.fullmatch(r'/snapshots/[0-9a-f-]{36}', path):
        name, mime, cache = DIST/'index.html', 'text/html; charset=utf-8', 'no-store'
    else:
        return False
    if not name.is_file(): return False
    data = name.read_bytes()
    if name.name == 'index.html':
        data = browser_config(data)
    handler.send_response(200)
    for key, value in {'Content-Type': mime, 'Content-Length': str(len(data)), 'Cache-Control': cache, **browser_headers()}.items():
        handler.send_header(key, value)
    handler.end_headers(); handler.wfile.write(data)
    return True
