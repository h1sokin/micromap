#!/usr/bin/env python3
"""Read-only Docker Compose collector. Never mounts the Docker socket into the web service."""
import argparse, getpass, json, os, subprocess, sys, time, re, math
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import URLError, HTTPError

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None


def parse_ps(text, include_ids=False):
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
            row={'service':r['Service'],'state':r['State'],'health':str(r.get('Health') or '')}
            if include_ids and isinstance(r.get('ID'),str) and re.fullmatch(r'[0-9a-f]{12,64}',r['ID']):row['_id']=r['ID']
            rows.append(row)
    return rows


def parse_percent(value,maximum=100):
    if not isinstance(value,str) or not value.strip().endswith('%'):return None
    try:n=float(value.strip()[:-1])
    except ValueError:return None
    return n if math.isfinite(n) and 0<=n<=maximum else None


def parse_bytes(value):
    m=re.fullmatch(r'\s*(\d+(?:\.\d+)?)\s*(B|[kKMGTPE]i?B)\s*',value)
    if not m:return None
    unit=m.group(2);power='BKMGTPE'.index(unit[0].upper())
    return int(float(m.group(1))*(1024 if 'i' in unit else 1000)**power)


def parse_stats(text):
    rows={}
    for line in text.splitlines():
        try:
            r=json.loads(line)
            cid=r.get('ID','')
            if not re.fullmatch(r'[0-9a-f]{12,64}',cid):continue
            pair=str(r.get('MemUsage','')).split('/')
            rows[cid]={'cpu_percent':parse_percent(r.get('CPUPerc'),100000),
                       'memory_percent':parse_percent(r.get('MemPerc')),
                       'memory_bytes':parse_bytes(pair[0]) if len(pair)==2 else None,
                       'memory_limit_bytes':parse_bytes(pair[1]) if len(pair)==2 else None}
        except (ValueError,TypeError,AttributeError):continue
    return rows


def parse_disk(text):
    # df -P /: capacity is the penultimate whitespace-separated column.
    lines=text.splitlines()
    for line in reversed(lines[1:]):
        fields=line.split()
        if len(fields)>=6 and fields[-1]=='/':return parse_percent(fields[-2])
    return None


def disk_usage(cid):
    try:
        result=subprocess.run(['docker','exec',cid,'df','-P','/'],capture_output=True,text=True,timeout=5,check=True)
        return parse_disk(result.stdout)
    except (FileNotFoundError,subprocess.CalledProcessError,subprocess.TimeoutExpired):return None


def collect(compose, name=None, disk=False):
    cmd=['docker','compose']
    if name:cmd.extend(['-p',name])
    cmd.extend(['-f',compose,'ps','--all','--format','json'])
    res=subprocess.run(cmd,capture_output=True,text=True,timeout=20,check=True)
    rows=parse_ps(res.stdout,include_ids=True)
    active=[r for r in rows if r.get('_id') and r['state'].lower()=='running']
    if active:
        ids=[r['_id'] for r in active]
        try:
            result=subprocess.run(['docker','stats','--no-stream','--no-trunc','--format','{{json .}}',*ids],capture_output=True,text=True,timeout=30,check=True)
            stats=parse_stats(result.stdout)
            for r in active:
                matching=next((v for k,v in stats.items() if k.startswith(r['_id']) or r['_id'].startswith(k)),None)
                if matching:r.update(matching)
        except (subprocess.CalledProcessError,subprocess.TimeoutExpired):pass
        if disk:
            with ThreadPoolExecutor(max_workers=8) as pool:
                for r,n in zip(active,pool.map(disk_usage,ids)):r['disk_percent']=n
    for r in rows:r.pop('_id',None)
    return rows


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
    p.add_argument('--disk',action='store_true',help='Read root filesystem usage with df -P / (Linux containers; optional)')
    p.add_argument('--file',default='compose.yaml');p.add_argument('--compose-project');p.add_argument('--watch',action='store_true');p.add_argument('--interval',type=int,default=10)
    args=p.parse_args();token=os.environ.get('MICROMAP_COLLECTOR_TOKEN') or getpass.getpass('MicroMap collector token: ')
    if not token or args.interval<5 or len(args.project)!=32 or not all(c in '0123456789abcdef' for c in args.project):p.error('Check the token, project id and interval >=5s')
    try:
        while True:
            rows=collect(args.file,args.compose_project,args.disk);out=send(args.url,args.project,token,rows)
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
