"""T-INT-08 HTTP probe; requires the explicit development Reports fixture."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import subprocess
import uuid
import httpx

PORT='10000000-0000-4000-8000-000000000147'
MONEY={'baselineBudget','currencyCode','estimatedTotalCost','budgetAdjustment','rate'}

def contains_money(value):
    if isinstance(value,dict):return bool(MONEY & value.keys()) or any(contains_money(v) for v in value.values())
    if isinstance(value,list):return any(contains_money(v) for v in value)
    return False


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url',default='http://127.0.0.1:8080')
    parser.add_argument('--compose-project',help='Explicit isolated Compose project for fixture preparation/advance')
    parser.add_argument('--output',type=Path,default=Path('planning-system/artifacts/reports-live-report.json'))
    args=parser.parse_args()
    if not args.compose_project:parser.error('--compose-project is required; production data must not be changed')
    command=['docker','compose','-p',args.compose_project,'-f','planning-system/compose.yaml','exec','-T','api','python','-m','server.manage','reports-fixture']
    def fixture(advance=False):
        result=subprocess.run(command+(['--advance'] if advance else []),check=True,capture_output=True,text=True,timeout=60)
        return json.loads(result.stdout)
    expected=fixture();checks={};pages_count=0
    with httpx.Client(base_url=args.base_url,timeout=20) as client:
        checks['unauthenticated401']=client.post('/api/v1/exports',json={'portfolioId':PORT}).status_code==401
        def batch(cost=False):
            nonlocal pages_count
            headers={'Authorization':'Bearer '+('demo-S-06-cost' if cost else 'demo-S-06'),'Idempotency-Key':str(uuid.uuid4())}
            response=client.post('/api/v1/exports',json={'portfolioId':PORT},headers=headers);response.raise_for_status();manifest=response.json()
            repeated=client.post('/api/v1/exports',json={'portfolioId':PORT},headers=headers);repeated.raise_for_status()
            assert repeated.json()==manifest,'POST is not idempotent'
            rows=[];cursor=None;seen=set();pages=0
            while True:
                params={'pageSize':2}
                if cursor:params['cursor']=cursor
                path='/api/v1/exports/'+manifest['batchId']+'/rows'
                page=client.get(path,params=params,headers=headers);page.raise_for_status();body=page.json()
                assert client.get(path,params=params,headers=headers).json()==body,'Page replay changed'
                rows+=body['items'];pages+=1;cursor=body.get('nextCursor')
                if not cursor:break
                assert cursor not in seen,'Cursor cycle';seen.add(cursor)
            pages_count=max(pages_count,pages)
            assert dict(Counter(r['entityType'] for r in rows))=={x['entityType']:x['count'] for x in manifest['counts']}
            assert len(rows)==len({(r['entityType'],r['entityId']) for r in rows})
            assert contains_money(rows)==cost
            return manifest,rows
        first,rows=batch();assert pages_count>=3
        assert {x['entityType']:x['count'] for x in first['counts']}==expected['counts']
        checks.update(counts=True,pagesAtSize2=pages_count,postReplay=True,pageReplay=True,noDuplicateRows=True)
        batch(True);checks['bothCostScopes']=True
        expired=client.get('/api/v1/exports/'+expected['expiredBatchId'],headers={'Authorization':'Bearer demo-S-06'})
        assert expired.status_code==409 and 'BATCH_EXPIRED' in expired.text;checks['expired409']=True
        def active_totals(rows):
            active=[r['data'] for r in rows if r['entityType']=='plan' and r['data']['status']=='ACTIVE'];assert len(active)==1
            return (sum(d['hours'] for d in active[0]['demands']),sum(a['hours'] for a in active[0]['allocations'] if a['status']!='CANCELLED'))
        before=active_totals(rows);expected=fixture(True);_,after=batch()
        assert active_totals(after)==before==(6,6);checks['replanningWithoutDoubleCount']=True
        old=client.get('/api/v1/exports/'+first['batchId'],headers={'Authorization':'Bearer demo-S-06'});old.raise_for_status();assert old.json()==first
        checks['frozenBatchUnchanged']=True
    report={'passed':True,'mode':'isolated development HTTP fixture, not shared OIDC/CronJob acceptance','checkedAt':datetime.now(timezone.utc).isoformat(),'commit':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'checks':checks,'fixture':{'portfolioId':PORT,'initialCounts':{x['entityType']:x['count'] for x in first['counts']},'currentVersion':expected['activeVersion']}}
    args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n');print(json.dumps(report,ensure_ascii=False))

if __name__=='__main__':main()
