"""SQLite persistence: accounts, owner-scoped projects, snapshots and hashed tokens."""
import os, sqlite3, json, uuid, time
from pathlib import Path
from contextlib import contextmanager


def path(): return Path(os.environ.get('MICROMAP_DB','data/micromap.db'))

@contextmanager
def db():
    p=path(); p.parent.mkdir(parents=True,exist_ok=True)
    conn=sqlite3.connect(p,timeout=10)
    conn.row_factory=sqlite3.Row
    conn.execute('PRAGMA foreign_keys=ON')
    try:
        yield conn; conn.commit()
    except Exception:
        conn.rollback(); raise
    finally: conn.close()


def init():
    with db() as c:
        c.executescript('''
        CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,password TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,source TEXT NOT NULL,graph TEXT NOT NULL,revision INTEGER NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,statuses TEXT NOT NULL DEFAULT '{}',collected INTEGER,collector_hash TEXT);
        CREATE TABLE IF NOT EXISTS revisions(project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,revision INTEGER NOT NULL,created INTEGER NOT NULL,graph TEXT NOT NULL,PRIMARY KEY(project_id,revision));
        CREATE INDEX IF NOT EXISTS owner_idx ON projects(user_id,updated);
        ''')


def encode(value): return json.dumps(value,ensure_ascii=False,separators=(',',':'))

def now(): return int(time.time())

def detail(row):
    return {'id':row['id'],'name':row['name'],'source':row['source'],'graph':json.loads(row['graph']),
            'revision':row['revision'],'created':row['created'],'updated':row['updated'],
            'statuses':json.loads(row['statuses']),'collected':row['collected'],
            'collector_configured':bool(row['collector_hash'])}


def make_project(c,uid,name,source,graph):
    if c.execute('SELECT COUNT(*) FROM projects WHERE user_id=?',(uid,)).fetchone()[0]>=30:
        raise ValueError('Лимит: 30 проектов на пользователя.')
    pk=uuid.uuid4().hex; t=now(); raw=encode(graph)
    c.execute('INSERT INTO projects(id,user_id,name,source,graph,revision,created,updated) VALUES(?,?,?,?,?,1,?,?)',(pk,uid,name,source,raw,t,t))
    c.execute('INSERT INTO revisions VALUES(?,1,?,?)',(pk,t,raw))
    return pk
