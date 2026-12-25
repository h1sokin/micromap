import os,tempfile,unittest
from pathlib import Path
from fastapi.testclient import TestClient
from app.main import app
from app.graph import parse_compose,impact,GraphError
from app.import_git import build_request

SAMPLE='''services:
  gateway:
    image: nginx:alpine
    depends_on: [api]
  api:
    build: .
    depends_on:
      db:
        condition: service_healthy
    environment:
      PASSWORD: never-return-this
  db:
    image: postgres:17
  side:
    image: redis:7
'''

class ApiTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.old=os.environ.get('MICROMAP_DB'); os.environ['MICROMAP_DB']=self.tmp.name+'/test.db'
        self.client=TestClient(app);self.client.__enter__()
        self.client.post('/api/auth/register',json={'username':'alice','password':'strong-pass-alice'})
    def tearDown(self):
        self.client.__exit__(None,None,None)
        if self.old is None:os.environ.pop('MICROMAP_DB',None)
        else:os.environ['MICROMAP_DB']=self.old
        self.tmp.cleanup()
    def create(self):
        r=self.client.post('/api/projects/compose',json={'name':'Demo','compose':SAMPLE});self.assertEqual(r.status_code,201,r.text);return r.json()
    def test_import_secrets_and_impact(self):
        p=self.create();self.assertNotIn('never-return-this',str(p));self.assertEqual(len(p['graph']['nodes']),4)
        r=self.client.post(f"/api/projects/{p['id']}/impact",json={'service_id':'db'});self.assertEqual(r.status_code,200)
        self.assertEqual([v['id'] for v in r.json()['affected']],['api','gateway'])
    def test_owner_scope(self):
        p=self.create()
        with TestClient(app) as other:
            self.assertEqual(other.get('/api/projects').status_code,401)
            other.post('/api/auth/register',json={'username':'bob','password':'strong-pass-bobby'})
            self.assertEqual(other.get('/api/projects').json(),[])
            self.assertEqual(other.get(f"/api/projects/{p['id']}").status_code,404)
            self.assertEqual(other.delete(f"/api/projects/{p['id']}").status_code,404)
    def test_versions_manual_edges_and_conflict(self):
        p=self.create();url=f"/api/projects/{p['id']}"
        req={'revision':1,'positions':{'api':{'x':123,'z':22}},'manual_edges':[{'source':'side','target':'db'}]}
        r=self.client.put(url+'/graph',json=req);self.assertEqual(r.status_code,200,r.text);self.assertEqual(r.json()['revision'],2)
        self.assertEqual(self.client.put(url+'/graph',json=req).status_code,409)
        comparison=self.client.get(url+'/compare/1').json();self.assertEqual(comparison['changed_nodes'],['api']);self.assertEqual(comparison['added_edges'][0]['source'],'side')
        r=self.client.put(url+'/compose',json={'name':'Demo','compose':'services:\n  api: {image: nginx}\n  db: {image: postgres}\n  worker: {image: redis}\n','revision':2})
        self.assertEqual(r.status_code,200,r.text);self.assertEqual(r.json()['revision'],3)
        self.assertIn('worker',self.client.get(url+'/compare/2').json()['added_nodes'])
    def test_collector_auth_and_status(self):
        p=self.create();url=f"/api/projects/{p['id']}"
        self.assertIsNone(p['collected'])
        token=self.client.post(url+'/collector-token').json()['token'];report_url=f"/api/collector/{p['id']}"
        body={'containers':[{'service':'api','state':'running','health':'healthy'},{'service':'db','state':'running','health':'unhealthy'}]}
        self.assertEqual(self.client.post(report_url,json=body).status_code,401)
        self.assertEqual(self.client.post(report_url,json=body,headers={'Authorization':'Bearer '+token}).status_code,200)
        status=self.client.get(url).json()['statuses'];self.assertEqual(status['api']['state'],'running');self.assertEqual(status['db']['state'],'degraded');self.assertEqual(status['side']['state'],'missing')
        self.client.post(url+'/collector-token');self.assertEqual(self.client.post(report_url,json=body,headers={'Authorization':'Bearer '+token}).status_code,401)
    def test_collector_metrics_aggregate(self):
        p=self.create();url=f"/api/projects/{p['id']}"
        token=self.client.post(url+'/collector-token').json()['token']
        report_url=f"/api/collector/{p['id']}"
        containers=[{'service':'api','state':'running','cpu_percent':110,'memory_percent':60,'disk_percent':45,'memory_bytes':100,'memory_limit_bytes':200},
                    {'service':'api','state':'running','cpu_percent':15,'memory_percent':70,'disk_percent':80,'memory_bytes':140,'memory_limit_bytes':200},
                    {'service':'db','state':'running'}]
        headers={'Authorization':'Bearer '+token}
        self.assertEqual(self.client.post(report_url,json={'containers':containers},headers=headers).status_code,200)
        statuses=self.client.get(url).json()['statuses']
        m=statuses['api']['metrics'];self.assertEqual(m['cpu_percent'],125)
        self.assertEqual(m['memory_percent'],70);self.assertEqual(m['disk_percent'],80)
        self.assertEqual(m['memory_bytes'],240);self.assertEqual(m['samples'],{'cpu':2,'memory':2,'disk':2,'running':2})
        self.assertIsNone(statuses['db']['metrics']['cpu_percent'])
        containers[0]['disk_percent']=101
        self.assertEqual(self.client.post(report_url,json={'containers':containers},headers=headers).status_code,422)
    def test_bad_compose_and_csrf(self):
        self.assertEqual(self.client.post('/api/projects/compose',json={'name':'x','compose':'!!python/object:os.system {}'}).status_code,422)
        self.assertEqual(self.client.post('/api/projects/compose',json={'name':'x','compose':SAMPLE},headers={'Origin':'https://not-micromap.example'}).status_code,403)
    def test_logout(self):
        self.assertEqual(self.client.post('/api/auth/logout').status_code,200)
        self.assertEqual(self.client.get('/api/projects').status_code,401)

class GraphTest(unittest.TestCase):
    def test_100_service_fixture_and_upper_limit(self):
        compose=(Path(__file__).parent/'fixtures'/'compose-100.yaml').read_text(encoding='utf-8')
        g=parse_compose(compose)
        self.assertEqual(len(g['nodes']),100)
        self.assertEqual(len(g['edges']),166)
        self.assertEqual(len(impact(g,'gateway-000')['affected']),20)
        with self.assertRaises(GraphError):parse_compose(compose+'  extra:\n    image: nginx\n')
    def test_cycles_safe(self):
        g=parse_compose('services:\n  a: {depends_on: [b]}\n  b: {depends_on: [a]}\n')
        self.assertTrue(g['warnings']);self.assertEqual(impact(g,'a')['affected'],[{'id':'b','depth':1}])
    def test_git_allowlist(self):
        url,headers,params=build_request('https://github.com/team/project','compose.yaml','main','secret')
        self.assertEqual(url,'https://api.github.com/repos/team/project/contents/compose.yaml');self.assertEqual(params,{'ref':'main'})
        self.assertNotIn('secret',url);self.assertEqual(headers['Authorization'],'Bearer secret')
        with self.assertRaises(GraphError):build_request('http://127.0.0.1/private','compose.yaml','main',None)
        with self.assertRaises(GraphError):build_request('https://github.com/a/b','../../secret.yaml','main',None)

if __name__=='__main__':unittest.main()
