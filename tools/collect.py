#!/usr/bin/env python3
"""Read-only Docker Compose collector. Never mounts the Docker socket into the web service."""
import argparse, getpass, json, os, subprocess, sys, time
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import URLError, HTTPError

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None


def parse_ps(text):
    text=text.strip()
    if not text:return []
    try:
        parsed=json.loads(text)
        records=parsed if isinstance(parsed,list) else [parsed]
    except json.JSONDecodeError:
        records=[json.loads(line) for line in text.splitlines() if line.strip()]
    rows=[]
    for r in records:
        if isinstance(r,dict) and isinstance(r.get('Service'),str) and isinstance(r.get('State'),str):
            rows.append({'service':r['Service'],'state':r['State'],'health':str(r.get('Health') or '')})
    return rows


def collect(compose, name=None):
    cmd=['docker','compose']
    if name:cmd.extend(['-p',name])
    cmd.extend(['-f',compose,'ps','--all','--format','json'])
    res=subprocess.run(cmd,capture_output=True,text=True,timeout=20,check=True)
    return parse_ps(res.stdout)


def send(url, project, token, containers):
    parsed=urlsplit(url)
    if parsed.scheme not in ('http','https') or not parsed.netloc or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError('Invalid MicroMap URL')
    data=json.dumps({'containers':containers}).encode()
    headers={'Content-Type':'application/json','Authorization':'Bearer '+token}
    req=Request(url.rstrip('/')+'/api/collector/'+project,data,headers)
    with build_opener(NoRedirect()).open(req,timeout=8) as res:return json.load(res)


def main():
    p=argparse.ArgumentParser(description='MicroMap: read-only status collector')
    p.add_argument('--url',default='http://127.0.0.1:8000');p.add_argument('--project',required=True)
    p.add_argument('--file',default='compose.yaml');p.add_argument('--compose-project');p.add_argument('--watch',action='store_true');p.add_argument('--interval',type=int,default=10)
    args=p.parse_args();token=os.environ.get('MICROMAP_COLLECTOR_TOKEN') or getpass.getpass('MicroMap collector token: ')
    if not token or args.interval<5 or len(args.project)!=32 or not all(c in '0123456789abcdef' for c in args.project):p.error('Check the token, project id and interval >=5s')
    try:
        while True:
            rows=collect(args.file,args.compose_project);out=send(args.url,args.project,token,rows)
            print(f'{time.strftime("%H:%M:%S")} Sent {len(rows)} containers; {out.get("services",0)} services updated',flush=True)
            if not args.watch:break
            time.sleep(args.interval)
    except (FileNotFoundError,subprocess.CalledProcessError,subprocess.TimeoutExpired):
        print('Cannot read Docker Compose. Check that Docker is running and the selected Compose project is accessible.',file=sys.stderr);return 1
    except (URLError,HTTPError,ValueError,json.JSONDecodeError):
        print('Collector request failed. Check URL, token, project ID and Docker output.',file=sys.stderr);return 1
    except KeyboardInterrupt: return 0
    return 0

if __name__=='__main__':sys.exit(main())
