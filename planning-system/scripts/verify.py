"""One entry point with explicit skips, source fingerprint and artifact provenance."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[2]
ART=ROOT/'planning-system/artifacts'

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--integration-project',help='Already running isolated demo Compose project')
    parser.add_argument('--base-url',default='http://127.0.0.1:8080')
    parser.add_argument('--browser',action='store_true')
    parser.add_argument('--integrations-only',action='store_true',help='Append integration results to same-commit unit report without rerunning tests')
    parser.add_argument('--oidc',action='store_true',help='Instead run only real Keycloak JWT and browser checks on 8080/8081')
    parser.add_argument('--kube-context')
    parser.add_argument('--finalize',action='store_true',help='Index outputs of separate CI jobs without claiming their success')
    args=parser.parse_args();ART.mkdir(exist_ok=True)
    commit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
    paths=[]
    for folder in ['server','ui/app','tests','scripts','docs']:
        paths += [p for p in (ROOT/'planning-system'/folder).rglob('*') if p.is_file() and '__pycache__' not in p.parts and p.suffix not in {'.pyc'}]
    fingerprint=hashlib.sha256()
    for p in sorted(paths):fingerprint.update(str(p.relative_to(ROOT)).encode()+b'\0'+p.read_bytes())
    report={'commit':commit,'inputTreeSha256':fingerprint.hexdigest(),'checkedAt':datetime.now(timezone.utc).isoformat(),'dirty':bool(subprocess.check_output(['git','status','--porcelain','--untracked-files=no'],cwd=ROOT,text=True)),'stages':[]}
    report['environment']={
        'platform':platform.system(),'python':platform.python_version(),
        'testsDatabase':'postgresql' if os.getenv('TEST_DATABASE_URL','').startswith('postgresql') else 'sqlite',
        'mode':'oidc' if args.oidc else 'demo-compose' if args.integration_project else 'local',
    }
    before={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in ART.rglob('*') if p.is_file()}
    def run(name,command,reason=None):
        item={'name':name,'status':'skipped' if reason else 'running'}
        if reason:item['reason']=reason;report['stages'].append(item);return
        started=time.monotonic();print('Checking '+name,flush=True)
        try:
            result=subprocess.run(command,cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=900,env={**os.environ,'APP_URL':args.base_url})
            log=ART/('verify-'+name+'.log');log.write_text(result.stdout)
            item.update(status='passed' if result.returncode==0 else 'failed',exitCode=result.returncode,log=str(log.relative_to(ROOT)))
        except (OSError,subprocess.TimeoutExpired) as exc:item.update(status='failed',error=type(exc).__name__)
        item['seconds']=round(time.monotonic()-started,3);report['stages'].append(item)
    if not args.finalize:
        if args.oidc:
            run('oidc-jwt',[sys.executable,'planning-system/scripts/check-oidc.py'])
            run('oidc-browser',['node','planning-system/scripts/check-oidc-browser.mjs'])
        else:
            if not args.integrations_only:
                run('lint',[sys.executable,'-m','ruff','check','--select','E9,F63,F7,F82','planning-system/server','planning-system/tests'])
                run('python-compile',[sys.executable,'-m','compileall','-q','planning-system/server'])
                run('javascript',['node','--check','planning-system/ui/app/app.js'])
                run('documents',[sys.executable,'planning-system/scripts/validate-docs.py'])
                run('traceability',[sys.executable,'planning-system/scripts/audit-traceability.py'])
                run('tests',[sys.executable,'-m','pytest','planning-system/tests','-q','--junitxml='+str(ART/'unified-tests.xml')])
            run('app-browser',['node','planning-system/scripts/check-app.mjs'],None if args.browser else 'Pass --browser with Playwright and an isolated demo stand')
            run('workflows-browser',['node','planning-system/scripts/check-workflows.mjs'],None if args.browser else 'Pass --browser with Playwright and an isolated demo stand')
            run('reports-http',[sys.executable,'planning-system/scripts/check-reports.py','--base-url',args.base_url,'--compose-project',args.integration_project or ''],None if args.integration_project else 'No isolated demo Compose project provided')
            run('postgres-restore',[sys.executable,'planning-system/scripts/check-restore.py','--project',args.integration_project or ''],None if args.integration_project else 'No isolated demo Compose project provided')
            run('hr-live',[sys.executable,'planning-system/scripts/check-reference-manager.py'],None if os.environ.get('RM_BASE_URL') else 'RM endpoint/client not configured; mocked protocol/failure tests are in pytest')
            run('kubernetes',[sys.executable,'planning-system/scripts/check-minikube.py','--context',args.kube_context or ''],None if args.kube_context else 'No explicitly selected Kubernetes context')
            run('oidc',['true'],'Separate OIDC stand: run verify.py --oidc; demo success is not OIDC acceptance')
    junit=ART/'unified-tests.xml'
    if junit.exists() and any(s['name']=='tests' for s in report['stages']):
        root=ET.parse(junit).getroot();suites=list(root.iter('testsuite'));report['tests']={key:sum(int(x.attrib.get(key,0)) for x in suites) for key in ['tests','failures','errors','skipped']}
    if args.integrations_only:
        prior=ART/'current-verification.json'
        if prior.exists():
            old=json.loads(prior.read_text())
            if old.get('commit')==commit and old.get('inputTreeSha256')==report['inputTreeSha256']:
                names={x['name'] for x in report['stages']}
                report['stages']=[x for x in old['stages'] if x['name'] not in names]+report['stages']
                if 'tests' in old:
                    report['tests']=old['tests']
                    report['environment']['testsDatabase']=old.get('environment',{}).get('testsDatabase','unknown')
    report['passed']=not any(x['status']=='failed' for x in report['stages']) if not args.finalize else None
    name='oidc-verification.json' if args.oidc else 'current-verification.json'
    if args.finalize:name='artifact-index-run.json'
    (ART/name).write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    prior_index=ART/'artifact-index.json'
    prior_items={}
    if prior_index.exists():
        previous=json.loads(prior_index.read_text())
        prior_items={x['path']:x for x in previous.get('artifacts',[])}
    index=[]
    for p in sorted(ART.rglob('*')):
        if not p.is_file() or p.name=='artifact-index.json':continue
        rel=str(p.relative_to(ROOT));digest=hashlib.sha256(p.read_bytes()).hexdigest();old_item=prior_items.get(rel,{})
        fresh=before.get(rel)!=digest or (old_item.get('sourceCommit')==commit and old_item.get('inputTreeSha256')==report['inputTreeSha256'] and old_item.get('sha256')==digest)
        last=subprocess.run(['git','log','-1','--format=%H','--',rel],cwd=ROOT,capture_output=True,text=True).stdout.strip()
        index.append({'path':rel,'sha256':digest,'artifactLastChangedCommit':last or None,'sourceCommit':commit if fresh else None,'inputTreeSha256':report['inputTreeSha256'] if fresh else None,'provenance':'generated-in-this-run' if fresh else 'historical; source commit not verified; not current acceptance evidence'})
    (ART/'artifact-index.json').write_text(json.dumps({'indexedAt':report['checkedAt'],'commit':commit,'artifacts':index},ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(report,ensure_ascii=False));return 0 if report['passed'] is not False else 1

if __name__=='__main__':raise SystemExit(main())
