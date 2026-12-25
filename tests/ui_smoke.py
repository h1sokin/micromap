"""End-to-end browser smoke test on a disposable local database.
Run manually with Playwright and installed Chromium; not needed for backend CI tests.
"""
from pathlib import Path
import os,sys,time,tempfile,subprocess,urllib.request
from playwright.sync_api import sync_playwright,expect

ROOT=Path(__file__).resolve().parents[1]
ART=ROOT/'artifacts';ART.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
 env=os.environ.copy();env['MICROMAP_DB']=str(Path(tmp)/'ui.db')
 server=subprocess.Popen([sys.executable,'-m','uvicorn','app.main:app','--host','127.0.0.1','--port','18720'],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  for attempt in range(30):
   try:urllib.request.urlopen('http://127.0.0.1:18720/api/health',timeout=1);break
   except Exception:time.sleep(.2)
  else:raise RuntimeError('Test API not ready')
  with sync_playwright() as pw:
   browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
   page=browser.new_page(viewport={'width':1440,'height':950},device_scale_factor=1)
   errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   page.goto('http://127.0.0.1:18720/')
   expect(page.locator('#auth-view')).to_be_visible()
   page.screenshot(path=str(ART/'01-login.png'))
   page.locator('#auth-toggle').click();page.locator('#username').fill('demo-user');page.locator('#password').fill('ui-test-only-password');page.locator('#auth-submit').click()
   expect(page.locator('#empty-state')).to_be_visible()
   page.locator('#empty-demo').click();expect(page.locator('#metric-nodes')).to_have_text('6');expect(page.locator('#graph-stage canvas')).to_be_visible();page.wait_for_timeout(350)
   page.screenshot(path=str(ART/'02-map-2d.png'))
   # Map uses a deterministic layout. Select the cache through actual canvas geometry.
   p=page.request.get('http://127.0.0.1:18720/api/projects').json()[0];g=page.request.get('http://127.0.0.1:18720/api/projects/'+p['id']).json()['graph'];nodes=g['nodes'];cache=next(n for n in nodes if n['id']=='cache');box=page.locator('#graph-stage canvas').bounding_box();w,h=box['width'],box['height'];minx=min(n['x'] for n in nodes)-88;maxx=max(n['x'] for n in nodes)+88;miny=min(n['y'] for n in nodes)-36;maxy=max(n['y'] for n in nodes)+36;s=max(.15,min(1.35,(w-70)/(maxx-minx),(h-65)/(maxy-miny)));px=box['x']+w/2+(- (minx+maxx)/2 +cache['x'])*s;py=box['y']+h/2+(-(miny+maxy)/2+cache['y'])*s
   page.mouse.click(px,py);expect(page.locator('#inspector-content h3')).to_have_text('cache');page.get_by_role('button',name='Смоделировать отказ').click();expect(page.locator('.impact-box')).to_contain_text('2 потенциально');page.screenshot(path=str(ART/'03-impact.png'))
   page.locator('#view3d').click();expect(page.locator('canvas[aria-label="Интерактивная карта микросервисов 3D"]')).to_be_visible(timeout=15000);page.wait_for_timeout(800);page.screenshot(path=str(ART/'04-map-3d.png'))
   page.locator('#view2d').click();page.locator('#manual-link').click();page.locator('#link-source').select_option('cache');page.locator('#link-target').select_option('queue');page.get_by_role('button',name='Добавить связь',exact=True).click();expect(page.locator('#dirty-label')).to_be_visible();page.locator('#save-map').click();expect(page.locator('#revision-label')).to_have_text('v2');expect(page.locator('#dirty-label')).to_be_hidden();page.locator('#show-history').click();page.get_by_role('button',name='Сравнить').click();expect(page.locator('#history-diff')).to_contain_text('cache → queue');page.screenshot(path=str(ART/'05-history.png'));page.locator('#history-dialog .close-modal').click()
   page.locator('#collector').click();page.locator('#generate-token').click();expect(page.locator('#collector-details')).to_be_visible();page.locator('#collector-dialog .close-modal').click()
   page.locator('#logout').click();expect(page.locator('#auth-view')).to_be_visible();assert not errors,errors
   browser.close();print('PASS: registration, demo map, actual canvas selection, impact, 3D render, explicit save, compare, collector token, logout')
 finally:
  server.terminate();server.wait(timeout=10)
