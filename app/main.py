from __future__ import annotations
import json
import os
import sqlite3
import time
from pathlib import Path
from collections import defaultdict
from contextlib import asynccontextmanager
from typing import Any
from fastapi import FastAPI, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from . import database as storage
from .graph import GraphError, parse_compose, apply_edits, impact, diff
from .import_git import fetch_compose
from .security import valid_username, password_hash, check_password, new_token, token_hash

COOKIE='micromap_session'
SESSION_TTL=7*86400
ROOT=Path(__file__).resolve().parents[1]

@asynccontextmanager
async def lifespan(app):
    storage.init(); yield

app=FastAPI(title='MicroMap', version='0.1.0', lifespan=lifespan,
            description='Interactive Compose dependency map and read-only container status.')

@app.exception_handler(GraphError)
async def graph_error(request, exc): return JSONResponse(status_code=422,content={'detail':str(exc)})

@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    # Do not echo request bodies (which can include passwords or Git tokens).
    return JSONResponse(status_code=422,content={'detail':'Проверьте формат, обязательные поля и длину значений.'})

@app.middleware('http')
async def security_headers(request, call_next):
    if request.method not in ('GET','HEAD','OPTIONS'):
        origin=request.headers.get('origin')
        own=str(request.base_url).rstrip('/')
        allowed={own,os.environ.get('MICROMAP_ORIGIN','')}
        if origin and origin not in allowed:
            return JSONResponse(status_code=403, content={'detail':'Запрос с другого сайта отклонён.'})
        try:
            if int(request.headers.get('content-length','0'))>1_048_576:
                return JSONResponse(status_code=413,content={'detail':'Слишком большой запрос.'})
        except ValueError:
            return JSONResponse(status_code=400,content={'detail':'Некорректный запрос.'})
    response=await call_next(request)
    response.headers['X-Content-Type-Options']='nosniff'
    response.headers['Referrer-Policy']='no-referrer'
    response.headers['X-Frame-Options']='DENY'
    if request.url.path.startswith('/api/'): response.headers['Cache-Control']='no-store'
    return response

class Credentials(BaseModel):
    username:str=Field(min_length=3,max_length=32)
    password:str=Field(min_length=8,max_length=128)

class ImportCompose(BaseModel):
    name:str=Field(min_length=1,max_length=80)
    compose:str=Field(min_length=1,max_length=512000)

class ImportGit(BaseModel):
    name:str=Field(min_length=1,max_length=80)
    repo:str=Field(min_length=8,max_length=300)
    file_path:str=Field(default='compose.yaml',max_length=180)
    ref:str=Field(default='',max_length=120)
    token:str|None=Field(default=None,max_length=1000)

class EditGraph(BaseModel):
    revision:int=Field(ge=1)
    positions:dict[str,dict[str,Any]]=Field(default_factory=dict,max_length=100)
    manual_edges:list[dict[str,Any]]=Field(default_factory=list,max_length=500)

class ReimportCompose(ImportCompose):
    revision:int=Field(ge=1)

class ReimportGit(ImportGit):
    revision:int=Field(ge=1)

class ImpactRequest(BaseModel):
    service_id:str=Field(min_length=1,max_length=80)

class Replica(BaseModel):
    service:str=Field(min_length=1,max_length=80)
    state:str=Field(max_length=32)
    health:str=Field(default='',max_length=32)
    cpu_percent:float|None=Field(default=None,ge=0,le=100000,allow_inf_nan=False)
    memory_percent:float|None=Field(default=None,ge=0,le=100,allow_inf_nan=False)
    memory_bytes:int|None=Field(default=None,ge=0,le=2**60)
    memory_limit_bytes:int|None=Field(default=None,ge=0,le=2**60)
    disk_percent:float|None=Field(default=None,ge=0,le=100,allow_inf_nan=False)

class CollectorReport(BaseModel):
    containers:list[Replica]=Field(max_length=400)


def current_user(request:Request):
    raw=request.cookies.get(COOKIE,'')
    if not raw or len(raw)>120: raise HTTPException(401,'Необходим вход в аккаунт.')
    with storage.db() as c:
        row=c.execute('SELECT u.id,u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>?',(token_hash(raw),storage.now())).fetchone()
    if row is None: raise HTTPException(401,'Необходим вход в аккаунт.')
    return dict(row)


def login_session(c, uid, response):
    token=new_token(); t=storage.now()
    c.execute('DELETE FROM sessions WHERE expires<=?',(t,))
    c.execute('INSERT INTO sessions VALUES(?,?,?)',(token_hash(token),uid,t+SESSION_TTL))
    response.set_cookie(COOKIE,token,httponly=True,secure=os.environ.get('MICROMAP_SECURE_COOKIE')=='1',samesite='strict',max_age=SESSION_TTL,path='/')

@app.get('/api/health')
def health(): return {'status':'ok','version':'0.1.0'}

@app.post('/api/auth/register', status_code=201)
def register(payload:Credentials,response:Response):
    uname=payload.username.strip().lower()
    if not valid_username(uname): raise HTTPException(422,'Имя: 3–32 латинских символа, цифры, точка, дефис или _.')
    try:
        with storage.db() as c:
            uid=c.execute('INSERT INTO users(username,password) VALUES(?,?)',(uname,password_hash(payload.password))).lastrowid
            login_session(c,uid,response)
    except sqlite3.IntegrityError: raise HTTPException(409,'Это имя уже занято.')
    return {'id':uid,'username':uname}

# Short per-address rate limit for login attempts; no permanent lockout or stored plaintext.
_attempts:dict[str,list[float]]={}
@app.post('/api/auth/login')
def login(payload:Credentials,request:Request,response:Response):
    address=request.client.host if request.client else 'local'
    t=time.monotonic()
    recent=[v for v in _attempts.get(address,[]) if t-v<60]
    if len(recent)>=8: raise HTTPException(429,'Слишком много попыток. Повторите через минуту.')
    if len(_attempts)>1000: _attempts.clear()
    _attempts[address]=[*recent,t]
    with storage.db() as c:
        row=c.execute('SELECT * FROM users WHERE username=?',(payload.username.strip().lower(),)).fetchone()
        if not row or not check_password(payload.password,row['password']):
            raise HTTPException(401,'Неверное имя или пароль.')
        _attempts.pop(address,None); login_session(c,row['id'],response)
        return {'id':row['id'],'username':row['username']}

@app.post('/api/auth/logout')
def logout(request:Request,response:Response):
    token=request.cookies.get(COOKIE,'')
    with storage.db() as c: c.execute('DELETE FROM sessions WHERE token_hash=?',(token_hash(token),))
    response.delete_cookie(COOKIE,path='/');return {'ok':True}

@app.get('/api/auth/me')
def me(user=Depends(current_user)):return user


def project(c,uid,pk):
    row=c.execute('SELECT * FROM projects WHERE id=? AND user_id=?',(pk,uid)).fetchone()
    if row is None: raise HTTPException(404,'Проект не найден.')
    return row


def name_ok(value):
    value=value.strip()
    if not value: raise GraphError('Укажите название проекта.')
    return value

@app.get('/api/projects')
def projects(user=Depends(current_user)):
    with storage.db() as c:
        rows=c.execute('SELECT id,name,source,revision,updated,graph,collected FROM projects WHERE user_id=? ORDER BY updated DESC',(user['id'],)).fetchall()
        return [{'id':r['id'],'name':r['name'],'source':r['source'],'revision':r['revision'],'updated':r['updated'],
                 'nodes':len(json.loads(r['graph'])['nodes']),'collected':r['collected']} for r in rows]

@app.post('/api/projects/compose',status_code=201)
def import_compose(payload:ImportCompose,user=Depends(current_user)):
    graph=parse_compose(payload.compose)
    with storage.db() as c:
        try: pk=storage.make_project(c,user['id'],name_ok(payload.name),'Docker Compose',graph)
        except ValueError as e: raise GraphError(str(e))
        return storage.detail(project(c,user['id'],pk))

@app.post('/api/projects/git',status_code=201)
async def import_git(payload:ImportGit,user=Depends(current_user)):
    content=await fetch_compose(payload.repo,payload.file_path,payload.ref,payload.token)
    graph=parse_compose(content)
    with storage.db() as c:
        try: pk=storage.make_project(c,user['id'],name_ok(payload.name),f'{payload.repo} · {payload.file_path} · {payload.ref or "default"}', graph)
        except ValueError as e: raise GraphError(str(e))
        return storage.detail(project(c,user['id'],pk))

@app.post('/api/projects/demo',status_code=201)
def demo(user=Depends(current_user)):
    graph=parse_compose((ROOT/'demo'/'compose.yaml').read_text())
    with storage.db() as c:
        try: pk=storage.make_project(c,user['id'],'Demo · Online Store','Локальный пример Docker Compose',graph)
        except ValueError as e: raise GraphError(str(e))
        return storage.detail(project(c,user['id'],pk))

@app.get('/api/projects/{pk}')
def get_project(pk:str,user=Depends(current_user)):
    with storage.db() as c:return storage.detail(project(c,user['id'],pk))


def save(c,row,graph,rev,source=None,name=None):
    if rev != row['revision']: raise HTTPException(409,'Проект изменился. Обновите страницу перед сохранением.')
    raw=storage.encode(graph)
    if raw==row['graph'] and (source is None or source==row['source']) and (name is None or name==row['name']): return storage.detail(row)
    t=storage.now(); version=rev+1
    ids={n['id'] for n in graph['nodes']}
    statuses={k:v for k,v in json.loads(row['statuses']).items() if k in ids}
    cur=c.execute('UPDATE projects SET graph=?,revision=?,updated=?,source=?,name=?,statuses=? WHERE id=? AND revision=?',
                  (raw,version,t,source or row['source'],name or row['name'],storage.encode(statuses),row['id'],rev))
    if cur.rowcount!=1: raise HTTPException(409,'Проект изменился. Повторите после обновления.')
    c.execute('INSERT INTO revisions VALUES(?,?,?,?)',(row['id'],version,t,raw))
    c.execute('DELETE FROM revisions WHERE project_id=? AND revision<=?',(row['id'],version-10))
    return storage.detail(c.execute('SELECT * FROM projects WHERE id=?',(row['id'],)).fetchone())

@app.put('/api/projects/{pk}/graph')
def update_graph(pk:str,payload:EditGraph,user=Depends(current_user)):
    with storage.db() as c:
        row=project(c,user['id'],pk)
        if row['revision']!=payload.revision: raise HTTPException(409,'Проект изменился. Обновите страницу.')
        graph=apply_edits(json.loads(row['graph']),payload.positions,payload.manual_edges)
        return save(c,row,graph,payload.revision)


def merge_import(old,new):
    ids={n['id'] for n in new['nodes']}
    positions={n['id']:{axis:n[axis] for axis in ('x','y','z')} for n in old['nodes'] if n['id'] in ids}
    manual=[e for e in old['edges'] if e['kind']=='manual' and e['source'] in ids and e['target'] in ids]
    return apply_edits(new,positions,manual)

@app.put('/api/projects/{pk}/compose')
def reimport_compose(pk:str,payload:ReimportCompose,user=Depends(current_user)):
    fresh=parse_compose(payload.compose)
    with storage.db() as c:
        row=project(c,user['id'],pk)
        return save(c,row,merge_import(json.loads(row['graph']),fresh),payload.revision,source='Docker Compose',name=name_ok(payload.name))

@app.put('/api/projects/{pk}/git')
async def reimport_git(pk:str,payload:ReimportGit,user=Depends(current_user)):
    with storage.db() as c:project(c,user['id'],pk)
    fresh=parse_compose(await fetch_compose(payload.repo,payload.file_path,payload.ref,payload.token))
    with storage.db() as c:
        row=project(c,user['id'],pk)
        return save(c,row,merge_import(json.loads(row['graph']),fresh),payload.revision,source=f'{payload.repo} · {payload.file_path} · {payload.ref or "default"}',name=name_ok(payload.name))

@app.get('/api/projects/{pk}/history')
def history(pk:str,user=Depends(current_user)):
    with storage.db() as c:
        project(c,user['id'],pk)
        rows=c.execute('SELECT revision,created,graph FROM revisions WHERE project_id=? ORDER BY revision DESC',(pk,)).fetchall()
        return [{'revision':r['revision'],'created':r['created'],'nodes':len(json.loads(r['graph'])['nodes']),'edges':len(json.loads(r['graph'])['edges'])} for r in rows]

@app.get('/api/projects/{pk}/compare/{revision}')
def compare(pk:str,revision:int,user=Depends(current_user)):
    with storage.db() as c:
        row=project(c,user['id'],pk)
        old=c.execute('SELECT graph FROM revisions WHERE project_id=? AND revision=?',(pk,revision)).fetchone()
        if not old:raise HTTPException(404,'Версия не найдена.')
        return {'from':revision,'to':row['revision'],**diff(json.loads(old['graph']),json.loads(row['graph']))}

@app.post('/api/projects/{pk}/impact')
def simulate(pk:str,payload:ImpactRequest,user=Depends(current_user)):
    with storage.db() as c:return impact(json.loads(project(c,user['id'],pk)['graph']),payload.service_id)

@app.post('/api/projects/{pk}/collector-token')
def collector_token(pk:str,user=Depends(current_user)):
    raw=new_token()
    with storage.db() as c:
        project(c,user['id'],pk)
        c.execute('UPDATE projects SET collector_hash=? WHERE id=?',(token_hash(raw),pk))
    return {'token':raw,'note':'Скопируйте сейчас. Новый токен отменяет предыдущий.'}

@app.post('/api/collector/{pk}')
def report(pk:str,payload:CollectorReport,request:Request):
    auth=request.headers.get('authorization','')
    if not auth.startswith('Bearer ') or len(auth)>150:raise HTTPException(401,'Нужен токен сборщика.')
    with storage.db() as c:
        row=c.execute('SELECT * FROM projects WHERE id=? AND collector_hash=?',(pk,token_hash(auth[7:]))).fetchone()
        if not row:raise HTTPException(401,'Неверный токен сборщика.')
        services={n['id'] for n in json.loads(row['graph'])['nodes']}
        groups=defaultdict(list)
        for container in payload.containers:
            if container.service in services: groups[container.service].append(container)
        statuses={}
        for service in services:
            replicas=groups.get(service,[])
            running=sum(r.state.lower()=='running' for r in replicas)
            unhealthy=sum(r.health.lower()=='unhealthy' for r in replicas)
            starting=sum(r.state.lower() in ('created','restarting') or r.health.lower()=='starting' for r in replicas)
            if not replicas: state='missing'
            elif unhealthy or (0<running<len(replicas)):state='degraded'
            elif starting:state='starting'
            elif running==len(replicas):state='running'
            else:state='stopped'
            active=[r for r in replicas if r.state.lower()=='running']
            cpu=[r.cpu_percent for r in active if r.cpu_percent is not None]
            ram=[r.memory_percent for r in active if r.memory_percent is not None]
            disk=[r.disk_percent for r in active if r.disk_percent is not None]
            mem_bytes=[r.memory_bytes for r in active if r.memory_bytes is not None]
            mem_limit=[r.memory_limit_bytes for r in active if r.memory_limit_bytes is not None]
            metrics={'cpu_percent':round(sum(cpu),2) if cpu else None,
                     'memory_percent':round(max(ram),2) if ram else None,
                     'memory_bytes':sum(mem_bytes) if mem_bytes else None,
                     'memory_limit_bytes':sum(mem_limit) if mem_limit else None,
                     'disk_percent':round(max(disk),2) if disk else None,
                     'samples':{'cpu':len(cpu),'memory':len(ram),'disk':len(disk),'running':len(active)}}
            statuses[service]={'state':state,'replicas':len(replicas),'running':running,'unhealthy':unhealthy,'metrics':metrics}
        c.execute('UPDATE projects SET statuses=?,collected=? WHERE id=?',(storage.encode(statuses),storage.now(),pk))
    return {'ok':True,'services':len(statuses)}

@app.delete('/api/projects/{pk}')
def delete(pk:str,user=Depends(current_user)):
    with storage.db() as c:
        project(c,user['id'],pk);c.execute('DELETE FROM projects WHERE id=?',(pk,))
    return {'ok':True}

# Vite production build is included in release ZIP / Docker image.
dist=ROOT/'frontend'/'dist'
if dist.is_dir(): app.mount('/',StaticFiles(directory=dist,html=True),name='frontend')
