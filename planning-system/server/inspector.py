"""Read-only, paginated Planning data inspector. No SQL or column names from clients."""
from fastapi import Request
from fastapi.responses import JSONResponse
from sqlalchemy import select, func
from .auth import actor
from . import storage as db
from .domain import fail

TABLES = {t.name:t for t in (db.records,db.requests,db.audit,db.schema_versions)}
PRIVATE = ('password','secret','token','credential','authorization','cookie','objectkey',
           'fingerprint','idempotency','signedurl','privatekey','checksum','payload','email','phone')


def mask(value):
    if isinstance(value,dict):
        return {k:('[скрыто]' if any(s in k.lower().replace('_','') for s in PRIVATE) else mask(v))
                for k,v in value.items()}
    if isinstance(value,list):
        return [mask(x) for x in value]
    return value


def register_inspector(app):
    @app.get('/api/v1/inspector')
    def inspect_rows(req:Request,table:str='records',kind:str='',page:int=1):
        a=actor(req)
        if not a.superadmin:fail(403,'Только для суперадмина Planning.')
        if table not in TABLES or not 1<=page<=100000:fail(422,'Выберите таблицу и страницу.')
        t=TABLES[table]
        conditions=[]
        with db.engine.connect() as c:
            kinds=[]
            if table=='schema_versions':
                order=[t.c.version.desc()]
            elif table=='audit':
                projects=select(db.records.c.id).where(db.records.c.kind=='project',db.records.c.portfolio_id.in_(a.portfolios))
                conditions.append((t.c.project_id.in_(projects)) | (t.c.subject==a.subject))
                order=[t.c.occurred_at.desc(),t.c.id]
            else:
                conditions.append(t.c.portfolio_id.in_(a.portfolios))
                order=[t.c.id]
                if table=='records':
                    kinds=c.execute(select(t.c.kind).where(*conditions).distinct().order_by(t.c.kind)).scalars().all()
                    if kind:conditions.append(t.c.kind==kind)
                    order=[t.c.revision.desc(),t.c.kind,t.c.id]
            count=c.scalar(select(func.count()).select_from(t).where(*conditions))
            rows=c.execute(select(t).where(*conditions).order_by(*order).limit(20).offset((page-1)*20)).mappings()
            return JSONResponse({'tables':list(TABLES),'kinds':kinds,'total':count,'page':page,
                'rows':[mask(dict(r)) for r in rows]},headers={'Cache-Control':'no-store'})
