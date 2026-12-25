"""Tiny demo service with real Redis/PostgreSQL dependencies, not part of MicroMap."""
import os
from fastapi import FastAPI,HTTPException
import redis
import psycopg
app=FastAPI()
ROLE=os.environ.get('ROLE','catalog')

@app.get('/health')
def health():
    try:
        if ROLE=='catalog':
            redis.Redis(host='cache',port=6379,socket_connect_timeout=2,socket_timeout=2).ping()
        else:
            redis.Redis(host='queue',port=6379,socket_connect_timeout=2,socket_timeout=2).ping()
            with psycopg.connect(host='database',dbname='orders',user='orders',password=os.environ['DB_PASSWORD'],connect_timeout=2) as c:
                c.execute('SELECT 1').fetchone()
    except Exception:
        raise HTTPException(503,'Dependency unavailable')
    return {'service':ROLE,'status':'healthy'}

@app.get('/')
def home():
    health()
    if ROLE=='catalog':return {'service':'catalog','items':['notebook','keyboard','monitor']}
    return {'service':'orders','status':'ready to accept orders'}
