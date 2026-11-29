import sys
import json
from .storage import migrate
migrate()
if 'reports-fixture' in sys.argv:
    from .reports_fixture import prepare
    print(json.dumps(prepare(advance='--advance' in sys.argv),ensure_ascii=False))
    raise SystemExit(0)
if 'sync-hr' in sys.argv:
    from .reference_manager import ReferenceManagerClient, ReferenceManagerError, refresh_cache
    try:
        print(json.dumps(refresh_cache(ReferenceManagerClient.from_env()), ensure_ascii=False))
    except ReferenceManagerError as exc:
        raise SystemExit(str(exc)) from None
    raise SystemExit(0)
if 'seed' in sys.argv:
    import os
    if os.environ.get('APP_ENV')!='development':raise SystemExit('Seed only in development')
    from .seed import seed
    seed()
print('Migration 001 applied' + ('; synthetic seed applied' if 'seed' in sys.argv else ''))
