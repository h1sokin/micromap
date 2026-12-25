import './style.css';
import {layoutPositions} from './layout.js';
import {effectiveEdgeMode,visibleEdges} from './visibility.js';
import {Map2D,Map3D,statusColor,statusLabel} from './graph.js';
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
const app={user:null,projects:[],project:null,graph:null,selected:null,analysis:null,mode:'2d',map:null,dirty:false,authMode:'login',importKind:'compose',reimport:false,refreshing:false};
const defaultPrefs=()=>({model:'auto',labels:true,grid:true,layer:'status',edges:'auto',types:{}});
app.prefs=defaultPrefs();
const types={auto:'Авто',server:'Сервер',pc:'Рабочая станция',database:'Хранилище / БД',network:'Сетевое устройство',cache:'Кэш / память',queue:'Очередь',simple:'Блок'};
const layers={cpu:{field:'cpu_percent',name:'CPU'},memory:{field:'memory_percent',name:'RAM'},disk:{field:'disk_percent',name:'Диск'}};
function prefsKey(){return 'micromap:view:'+app.user?.username+':'+app.project?.id}
function loadPrefs(){try{const p=JSON.parse(localStorage.getItem(prefsKey())||'null');app.prefs={...defaultPrefs(),...p,types:p?.types||{}}}catch{app.prefs=defaultPrefs()}syncPrefs()}
function savePrefs(){try{localStorage.setItem(prefsKey(),JSON.stringify(app.prefs))}catch{}syncPrefs();app.map?.setGraph(app.graph,app.selected,app.analysis);renderInspector()}
function syncPrefs(){
  $('metric-layer').value=app.prefs.layer;$('model-style').value=app.prefs.model;$('edge-mode').value=app.prefs.edges;$('show-labels').checked=app.prefs.labels;$('show-grid').checked=app.prefs.grid;
  const legend=$('map-legend');legend.replaceChildren();
  const entries=app.prefs.layer==='status'?[['#239d69','работает'],['#99a8bd','нет данных'],['#d66161','проблема'],['#e3a53c','под риском']]:[['#239d69','низкая < 50%'],['#d59b3c','50–79%'],['#d66161','высокая ≥ 80%'],['#99a8bd','нет данных']];
  for(const [c,t] of entries){const label=el('span'),dot=el('i');dot.style.background=c;label.append(dot,document.createTextNode(t));legend.append(label)}
  if(app.prefs.layer!=='status'){legend.append(el('span','Симуляция имеет приоритет','muted'))}
}
function inferType(n){const value=(n.name+' '+n.image).toLowerCase();
  if(/postgres|mysql|mariadb|mongo|elastic|database|\bdb\b/.test(value))return 'database';
  if(/queue|rabbitmq|kafka|nats|broker/.test(value))return 'queue';
  if(/redis|memcached|cache/.test(value))return 'cache';
  if(/gateway|proxy|traefik|haproxy|nginx|router/.test(value))return 'network';
  if(/frontend|desktop|client|browser|ui\b/.test(value))return 'pc';
  return 'server';
}
function nodeType(n){return app.prefs.model==='auto'?(app.prefs.types[n.id]||inferType(n)):app.prefs.model}
function nodeMetrics(id){if(!app.project?.collected||status(id)==='stale')return null;return app.project.statuses[id]?.metrics||null}
function metricValue(id,layer){const key=layers[layer]?.field;const val=nodeMetrics(id)?.[key];return Number.isFinite(val)?val:null}
function heatColor(val){return val===null?'#99a8bd':val>=80?'#d66161':val>=50?'#d59b3c':'#239d69'}
function visual(n,analysis){
  const state=status(n.id),layer=app.prefs.layer,v=metricValue(n.id,layer);
  const impacted=analysis?.affected?.some(x=>x.id===n.id),root=analysis?.root===n.id;
  return {type:nodeType(n),color:root?'#d63b4d':impacted?'#e3a53c':layer==='status'?statusColor(state):heatColor(v),
    label:root?'выбранный отказ':impacted?'под риском':layer==='status'?statusLabel(state):v===null?layers[layer].name+' · нет данных':layers[layer].name+' '+v.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%'};
}
function renderEdgeInfo(){
  if(!app.graph)return;
  const mode=effectiveEdgeMode(app.graph,app.prefs.edges);
  const shown=visibleEdges(app.graph,app.selected,app.analysis,app.prefs.edges).length,total=app.graph.edges.length;
  $('toggle-edges').textContent=mode==='all'?'Связи · Все':'Связи · Узел';
  $('toggle-edges').classList.toggle('edge-active',mode==='selected');
  $('toggle-edges').setAttribute('aria-pressed',String(mode==='selected'));
  $('edge-info').hidden=mode==='all';
  $('edge-info').textContent=mode==='selected'?'Показано связей: '+shown+' из '+total+(app.analysis?' · путь анализа отказа':app.selected?' · входящие и исходящие выбранного узла':' · нажмите на сервис, чтобы увидеть его связи'):'';
}
$('toggle-edges').onclick=()=>{if(!app.graph)return;app.prefs.edges=effectiveEdgeMode(app.graph,app.prefs.edges)==='all'?'selected':'all';savePrefs()};
$('edge-mode').onchange=e=>{app.prefs.edges=e.target.value;savePrefs()};
$('metric-layer').onchange=e=>{app.prefs.layer=e.target.value;savePrefs()};
$('view-settings').onclick=()=>{syncPrefs();$('view-dialog').showModal()};
$('model-style').onchange=e=>{app.prefs.model=e.target.value;savePrefs()};
$('show-labels').onchange=e=>{app.prefs.labels=e.target.checked;savePrefs()};
$('show-grid').onchange=e=>{app.prefs.grid=e.target.checked;savePrefs()};
$('reset-view').onclick=()=>{app.prefs=defaultPrefs();savePrefs()};
function bytesLabel(n){if(!Number.isFinite(n))return '—';const units=['Б','КиБ','МиБ','ГиБ','ТиБ'];let i=0;while(n>=1024&&i<units.length-1){n/=1024;i++}return n.toLocaleString('ru-RU',{maximumFractionDigits:1})+' '+units[i]}
function metricPanel(node){
  const box=el('div',undefined,'resource-panel'),head=el('div',undefined,'resource-head');head.append(el('b','Ресурсы контейнеров'),el('span',status(node.id)==='stale'?'устарели':nodeMetrics(node.id)?'Docker':'нет данных','resource-source'));box.append(head);
  const m=nodeMetrics(node.id),specs=[['cpu','CPU','Сумма по запущенным репликам; 100% = одно ядро'],['memory','RAM','Максимум среди реплик относительно лимита'],['disk','Диск /','Максимальное заполнение корневой ФС среди реплик']];
  for(const [key,label,hint] of specs){const value=metricValue(node.id,key);const row=el('div',undefined,'resource-row');row.title=hint;const line=el('div',undefined,'resource-line');line.append(el('span',label),el('b',value===null?'—':value.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%'));const bar=el('div',undefined,'resource-bar');const fill=el('i');fill.style.width=Math.min(100,value??0)+'%';fill.style.background=heatColor(value);bar.append(fill);row.append(line,bar);if(m?.samples&&m.samples[key]<m.samples.running)row.append(el('small',m.samples[key]+' / '+m.samples.running+' реплик'));box.append(row)}
  if(m&&Number.isFinite(m.memory_bytes)&&Number.isFinite(m.memory_limit_bytes))box.append(el('small','RAM суммарно: '+bytesLabel(m.memory_bytes)+' / '+bytesLabel(m.memory_limit_bytes)));
  box.append(el('small','Диск — корневая файловая система, не размер слоя контейнера. Docker может использовать общий диск.','resource-foot'));return box
}
function depthControl(node){
  const row=el('div',undefined,'depth-control');row.append(el('span','Глубина Z'));
  const buttons=el('div',undefined,'depth-buttons');
  const change=delta=>{const z=Math.max(-100000,Math.min(100000,(node.z||0)+delta));moveNode(node.id,node.x,node.y,z);app.map?.setGraph(app.graph,app.selected,app.analysis);renderInspector()};
  for(const [text,delta,title] of [['−',-55,'Уменьшить глубину Z'],['+',55,'Увеличить глубину Z']]){const b=el('button',text,'secondary small');b.type='button';b.title=title;b.setAttribute('aria-label',title);b.onclick=()=>change(delta);if(delta>0)buttons.append(el('b',String(Math.round(node.z||0))));buttons.append(b)}
  row.append(buttons);return row;
}
function modelPicker(node){const wrap=el('label',undefined,'node-model-picker');wrap.append(el('span','Внешний вид узла'));const select=el('select');select.setAttribute('aria-label','Тип модели узла');for(const [key,label] of Object.entries(types)){const option=el('option',label);option.value=key;select.append(option)}select.value=app.prefs.types[node.id]||'auto';select.disabled=app.prefs.model!=='auto';select.onchange=()=>{if(select.value==='auto')delete app.prefs.types[node.id];else app.prefs.types[node.id]=select.value;savePrefs()};wrap.append(select);return wrap}
let toastTimer;
function toast(message,error=false){$('toast').textContent=message;$('toast').hidden=false;$('toast').className='toast'+(error?' error':'');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4600)}
async function api(path,options={}){const res=await fetch('/api'+path,{credentials:'same-origin',...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});let value;try{value=await res.json()}catch{throw Error('Некорректный ответ сервера.')};if(!res.ok){const d=value.detail;const err=new Error(typeof d==='string'?d:Array.isArray(d)?'Проверьте введённые данные.':'Не удалось выполнить запрос.');err.status=res.status;throw err}return value}
const json=(method,body)=>({method,body:JSON.stringify(body)});
const date=t=>new Date(t*1000).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
const message=e=>e instanceof Error?e.message:String(e);
function setAuthMode(mode){app.authMode=mode;const reg=mode==='register';$('auth-title').textContent=reg?'Создайте аккаунт':'С возвращением';$('auth-hint').textContent=reg?'Ваши карты будут доступны только вам.':'Войдите в свой аккаунт MicroMap.';$('auth-submit').textContent=reg?'Зарегистрироваться':'Войти';$('auth-toggle').textContent=reg?'Уже есть аккаунт? Войти':'Нет аккаунта? Зарегистрироваться';$('password').autocomplete=reg?'new-password':'current-password';$('auth-error').textContent=''}
function showAuth(){app.map?.destroy();app.map=null;app.user=null;app.project=null;app.graph=null;$('app-view').hidden=true;$('auth-view').hidden=false;$('password').value=''}
async function startSession(user){app.user=user;$('account-name').textContent=user.username;$('auth-view').hidden=true;$('app-view').hidden=false;$('password').value='';await listProjects();if(app.projects.length)await selectProject(app.projects[0].id);else showEmpty()}
$('auth-toggle').onclick=()=>setAuthMode(app.authMode==='login'?'register':'login');
$('auth-form').onsubmit=async e=>{e.preventDefault();$('auth-error').textContent='';$('auth-submit').disabled=true;try{const u=await api('/auth/'+app.authMode,json('POST',{username:$('username').value,password:$('password').value}));await startSession(u)}catch(err){$('auth-error').textContent=message(err)}finally{$('auth-submit').disabled=false}}
$('logout').onclick=async()=>{if(!allowDiscard())return;try{await api('/auth/logout',{method:'POST'});showAuth();setAuthMode('login')}catch(e){toast(message(e),true)}};
async function listProjects(){app.projects=await api('/projects');renderProjects()}
function renderProjects(){const list=$('project-list');list.replaceChildren();for(const p of app.projects){const row=el('button',undefined,'project-item'+(app.project?.id===p.id?' active':''));row.type='button';row.append(el('span',p.name.slice(0,1).toUpperCase(),'project-mark'));const txt=el('div',undefined,'project-label');txt.append(el('b',p.name),el('span',p.nodes+' сервисов · v'+p.revision));row.append(txt);row.onclick=()=>selectProject(p.id);list.append(row)}if(!app.projects.length)list.append(el('div','Нет сохранённых проектов','loading'))}
function showEmpty(){app.map?.destroy();app.map=null;app.project=null;app.graph=null;app.selected=null;app.analysis=null;app.dirty=false;$('project-view').hidden=true;$('empty-state').hidden=false;renderProjects()}
function allowDiscard(){return !app.dirty||window.confirm('Изменения карты не сохранены. Продолжить без сохранения?')}
async function selectProject(id){if(app.project?.id===id)return;if(!allowDiscard())return;try{const p=await api('/projects/'+id);loadProject(p,true)}catch(e){toast(message(e),true)}}
function loadProject(p,fit=true){app.layoutUndo=null;app.project=p;loadPrefs();app.graph=structuredClone(p.graph);app.selected=null;app.analysis=null;app.dirty=false;$('empty-state').hidden=true;$('project-view').hidden=false;$('project-title').textContent=p.name;$('project-source').textContent=p.source;if(!app.map){createMap(app.mode)}else{app.map.setGraph(app.graph,null,null,fit)}renderProjects();renderAll()}
function status(id){if(!app.project?.collected)return'unknown';if(Date.now()/1000-app.project.collected>90)return'stale';return app.project.statuses[id]?.state||'unknown'}
function createMap(mode){app.map?.destroy();app.map=null;app.mode=mode;const stage=$('graph-stage');try{app.map=mode==='2d'?new Map2D(stage,status,selectNode,moveNode,visual,()=>app.prefs):new Map3D(stage,status,selectNode,err=>{toast(err,true);createMap('2d')},visual,()=>app.prefs,moveNode)}catch(e){toast('WebGL недоступен. Продолжаем в 2D.',true);app.mode='2d';app.map=new Map2D(stage,status,selectNode,moveNode,visual,()=>app.prefs)}$('view2d').classList.toggle('selected',app.mode==='2d');$('view3d').classList.toggle('selected',app.mode==='3d');$('view2d').setAttribute('aria-pressed',String(app.mode==='2d'));$('view3d').setAttribute('aria-pressed',String(app.mode==='3d'));$('graph-help').textContent=app.mode==='2d'?'Колесо: масштаб · перетаскивание: узлы / карта':'Узел: переместить · Shift+перетащить: глубина · фон: вращение · ПКМ: панорама · колесо: масштаб';if(app.graph){app.map.setGraph(app.graph,app.selected,app.analysis,true);renderInspector()}}
function applyLayout(mode){
  if(!app.graph)return;
  app.layoutUndo=Object.fromEntries(app.graph.nodes.map(n=>[n.id,{x:n.x,y:n.y,z:n.z}]));
  const pos=layoutPositions(app.graph,mode);
  for(const n of app.graph.nodes)Object.assign(n,pos[n.id]);
  setDirty(true);app.map?.setGraph(app.graph,app.selected,app.analysis,true);renderInspector();$('layout-dialog').close();
  toast('Раскладка применена. Сохраните карту, если она вам подходит.');
}
$('auto-layout').onclick=()=>{if(!app.graph)return;$('undo-layout').hidden=!app.layoutUndo;$('layout-dialog').showModal()};
$('layout-dependencies').onclick=()=>applyLayout('dependencies');
$('layout-grid').onclick=()=>applyLayout('grid');
$('undo-layout').onclick=()=>{
  if(!app.layoutUndo)return;
  for(const n of app.graph.nodes)if(app.layoutUndo[n.id])Object.assign(n,app.layoutUndo[n.id]);
  app.layoutUndo=null;
  const prev=new Map(app.project.graph.nodes.map(n=>[n.id,n]));
  const changedPos=app.graph.nodes.some(n=>{const p=prev.get(n.id);return !p||n.x!==p.x||n.y!==p.y||n.z!==p.z});
  const manual=g=>JSON.stringify(g.edges.filter(e=>e.kind==='manual').map(e=>e.source+'→'+e.target).sort());
  setDirty(changedPos||manual(app.graph)!==manual(app.project.graph));app.map?.setGraph(app.graph,app.selected,app.analysis,true);renderInspector();$('layout-dialog').close();
  toast('Предыдущее расположение восстановлено.');
};
$('view2d').onclick=()=>{if(app.mode!=='2d')createMap('2d')};$('view3d').onclick=()=>{if(app.mode!=='3d')createMap('3d')};$('fit-map').onclick=()=>app.map?.fit();$('export-map').onclick=()=>{try{const a=document.createElement('a');a.href=app.map.export();a.download=`micromap-${app.mode}-v${app.project.revision}.png`;a.click();toast('Карта сохранена как PNG.')}catch{toast('Не удалось экспортировать карту.',true)}};
function selectNode(id){app.selected=id;app.map?.setGraph(app.graph,id,app.analysis);renderInspector()}
$('clear-selection').onclick=()=>selectNode(null);
function moveNode(id,x,y,z){const n=app.graph.nodes.find(n=>n.id===id);if(!n)return;n.x=x;n.y=y;n.z=z;setDirty(true)}
function setDirty(value){app.dirty=value;$('save-map').disabled=!value;$('dirty-label').hidden=!value;$('revision-label').textContent='v'+app.project.revision}
function renderAll(){if(!app.project)return;setDirty(app.dirty);renderMetrics();renderInspector();$('warnings').textContent=(app.graph.warnings||[]).join('\n');$('warnings').hidden=!(app.graph.warnings||[]).length}
function renderMetrics(){const nodes=app.graph.nodes;const running=nodes.filter(n=>status(n.id)==='running').length,issues=nodes.filter(n=>['stopped','degraded','starting','missing'].includes(status(n.id))).length;$('metric-nodes').textContent=nodes.length;$('metric-edges').textContent=app.graph.edges.length;$('metric-running').textContent=app.project.collected?running:'—';$('metric-issues').textContent=app.project.collected?issues:'—';$('status-note').textContent=app.project.collected?`Источник статусов: Docker-сборщик. Последнее получение: ${date(app.project.collected)}${Date.now()/1000-app.project.collected>90?' · данные устарели':''}.`:'Источник связей: декларация Compose. Статусы пока неизвестны — подключите сборщик Docker.'}
function appendField(parent,label,value){parent.append(el('h4',label),el('div',value))}
function renderInspector(){renderEdgeInfo();const panel=$('inspector-content');panel.replaceChildren();const node=app.graph.nodes.find(n=>n.id===app.selected);if(!node){panel.append(el('h3','Карта проекта'),el('p','Выберите сервис на графе, чтобы увидеть его свойства и смоделировать отказ.','muted'),el('h4','Типы связей'),el('p','Стрелка указывает от сервиса к его зависимости. Пунктир — связь, добавленная вручную.'),el('h4','Версия'),el('p','Схема и изменения сохраняются только по кнопке «Сохранить».'));if(app.analysis)panel.append(impactBox());return}
  const s=status(node.id);panel.append(el('h3',node.name),el('span',statusLabel(s),'status-pill status-'+s),metricPanel(node),modelPicker(node));if(app.mode==='3d')panel.append(depthControl(node));const state=app.project.statuses[node.id];if(state)panel.append(el('div',`${state.running} из ${state.replicas} контейнеров запущено`, 'muted'));
  appendField(panel,'Образ',node.image);appendField(panel,'Порты',node.ports.length?node.ports.join(', '):'Не опубликованы');appendField(panel,'Healthcheck',node.healthcheck?'Объявлен в Compose':'Не объявлен');
  const deps=app.graph.edges.filter(e=>e.source===node.id);panel.append(el('h4','Зависит от · '+deps.length));if(!deps.length)panel.append(el('p','Нет объявленных зависимостей.','muted'));
  for(const e of deps){const row=el('div',undefined,'inspector-entry'),text=el('div');text.append(el('b',e.target),el('span',' · '+(e.kind==='manual'?'ручная':e.relation)));row.append(text);if(e.kind==='manual'){const del=el('button','×','manual-remove');del.title='Удалить ручную связь';del.onclick=()=>{app.graph.edges=app.graph.edges.filter(v=>v!==e);setDirty(true);app.analysis=null;app.map.setGraph(app.graph,app.selected,null);renderAll()};row.append(del)}panel.append(row)}
  const callers=app.graph.edges.filter(e=>e.target===node.id);panel.append(el('h4','От него зависят · '+callers.length));if(!callers.length)panel.append(el('p','Нет объявленных зависимых сервисов.','muted'));for(const e of callers){const row=el('div',undefined,'inspector-entry');row.append(el('b',e.source));panel.append(row)}
  const simulate=el('button','Смоделировать отказ','primary full');simulate.style.marginTop='14px';simulate.onclick=()=>simulateFailure(node.id);panel.append(simulate);if(app.analysis)panel.append(impactBox());}
function impactBox(){const b=el('div',undefined,'impact-box');b.append(el('b','Анализ отказа: '+app.analysis.root),el('p',`${app.analysis.affected.length} потенциально затронутых сервисов`));for(const a of app.analysis.affected.slice(0,12))b.append(el('div',`${a.id} · глубина ${a.depth}`));b.append(el('p','Симуляция не останавливает реальные контейнеры.','hint'));const clear=el('button','Сбросить анализ','secondary full small');clear.onclick=()=>{app.analysis=null;app.map.setGraph(app.graph,app.selected,null);renderInspector()};b.append(clear);return b}
async function simulateFailure(id){if(app.dirty){toast('Сначала сохрани изменения карты, затем запусти анализ.',true);return}try{app.analysis=await api(`/projects/${app.project.id}/impact`,json('POST',{service_id:id}));app.map.setGraph(app.graph,app.selected,app.analysis);renderInspector();toast('Анализ завершён. Контейнеры не изменены.')}catch(e){toast(message(e),true)}}
async function saveMap(){if(!app.dirty||!app.project)return;try{const positions=Object.fromEntries(app.graph.nodes.map(n=>[n.id,{x:n.x,y:n.y,z:n.z}])),manual_edges=app.graph.edges.filter(e=>e.kind==='manual');const p=await api(`/projects/${app.project.id}/graph`,json('PUT',{revision:app.project.revision,positions,manual_edges}));app.project=p;app.layoutUndo=null;app.graph=structuredClone(p.graph);app.analysis=null;setDirty(false);app.map.setGraph(app.graph,app.selected,null);renderAll();await listProjects();toast('Карта сохранена. Версия '+p.revision)}catch(e){toast(message(e),true)}}
$('save-map').onclick=saveMap;document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&app.project){e.preventDefault();saveMap()}});window.addEventListener('beforeunload',e=>{if(app.dirty){e.preventDefault();e.returnValue=''}});
function importTab(kind){app.importKind=kind;$('tab-compose').classList.toggle('selected',kind==='compose');$('tab-git').classList.toggle('selected',kind==='git');$('compose-fields').hidden=kind!=='compose';$('git-fields').hidden=kind!=='git'}
$('tab-compose').onclick=()=>importTab('compose');$('tab-git').onclick=()=>importTab('git');
function openImport(reimport=false){if(!allowDiscard())return;app.reimport=reimport;$('import-title').textContent=reimport?'Обновить архитектуру':'Импортировать проект';$('import-name').value=reimport?app.project.name:'';$('compose-text').value='';$('compose-file').value='';$('repo-url').value='';$('repo-ref').value='';$('repo-path').value='compose.yaml';$('repo-token').value='';$('import-error').textContent='';importTab('compose');$('import-dialog').showModal()}
for(const id of ['import-start','add-project','empty-import'])$(id).onclick=()=>openImport(false);$('update-project').onclick=()=>openImport(true);
$('compose-file').onchange=async e=>{const f=e.target.files?.[0];if(!f)return;if(f.size>512000){$('import-error').textContent='Максимальный размер: 512 КБ.';return}try{$('compose-text').value=await f.text();if(!$('import-name').value)$('import-name').value=f.name.replace(/\.ya?ml$/,'')}catch{$('import-error').textContent='Не удалось прочитать файл.'}};
$('import-form').onsubmit=async e=>{e.preventDefault();$('import-submit').disabled=true;$('import-error').textContent='';try{const name=$('import-name').value;let payload=app.importKind==='compose'?{name,compose:$('compose-text').value}:{name,repo:$('repo-url').value,file_path:$('repo-path').value,ref:$('repo-ref').value,token:$('repo-token').value||null};if(app.reimport)payload.revision=app.project.revision;const endpoint=app.reimport?`/projects/${app.project.id}/${app.importKind}`:`/projects/${app.importKind}`;const p=await api(endpoint,json(app.reimport?'PUT':'POST',payload));$('import-dialog').close();$('repo-token').value='';await listProjects();loadProject(p);toast('Архитектура импортирована.')}catch(err){$('import-error').textContent=message(err)}finally{$('import-submit').disabled=false;$('repo-token').value=''}};
$('import-dialog').addEventListener('close',()=>{$('repo-token').value=''});document.querySelectorAll('.close-modal').forEach(b=>b.onclick=()=>b.closest('dialog').close());
async function demo(){if(!allowDiscard())return;try{const p=await api('/projects/demo',{method:'POST'});await listProjects();loadProject(p);toast('Демо-карта построена из настоящего Compose-файла.')}catch(e){toast(message(e),true)}}for(const id of ['demo-start','empty-demo'])$(id).onclick=demo;
$('delete-project').onclick=async()=>{if(!window.confirm('Удалить проект и его историю? Это действие необратимо.'))return;try{await api('/projects/'+app.project.id,{method:'DELETE'});app.dirty=false;await listProjects();if(app.projects.length){app.project=null;await selectProject(app.projects[0].id)}else showEmpty();toast('Проект удалён.')}catch(e){toast(message(e),true)}};
$('manual-link').onclick=()=>{$('link-source').replaceChildren();$('link-target').replaceChildren();for(const n of app.graph.nodes){const a=el('option',n.name);a.value=n.id;$('link-source').append(a);const b=el('option',n.name);b.value=n.id;$('link-target').append(b)}if(app.selected)$('link-source').value=app.selected;if(app.graph.nodes.length>1){$('link-target').value=app.graph.nodes.find(n=>n.id!==$('link-source').value).id}$('link-error').textContent='';$('link-dialog').showModal()};
$('link-form').onsubmit=e=>{e.preventDefault();const source=$('link-source').value,target=$('link-target').value;if(source===target){$('link-error').textContent='Сервис не может зависеть от себя.';return}if(app.graph.edges.some(e=>e.source===source&&e.target===target)){$('link-error').textContent='Такая зависимость уже существует.';return}app.graph.edges.push({source,target,kind:'manual',relation:'manual',condition:'добавлена пользователем'});setDirty(true);app.analysis=null;app.map.setGraph(app.graph,app.selected,null);renderAll();$('link-dialog').close();toast('Связь добавлена. Не забудьте сохранить.')};
$('show-history').onclick=async()=>{const list=$('history-list');list.replaceChildren(el('p','Загрузка…','muted'));$('history-diff').hidden=true;$('history-dialog').showModal();try{const rows=await api(`/projects/${app.project.id}/history`);list.replaceChildren();for(const r of rows){const row=el('div',undefined,'history-row');const text=el('div');text.append(el('b','Версия '+r.revision),el('div',`${date(r.created)} · ${r.nodes} сервисов / ${r.edges} связей`,'muted'));row.append(text);if(r.revision!==app.project.revision){const btn=el('button','Сравнить','secondary small');btn.onclick=()=>compare(r.revision);row.append(btn)}else row.append(el('span','Текущая','subtle-pill'));list.append(row)}}catch(e){list.replaceChildren(el('p',message(e),'form-error'))}};
async function compare(version){try{const d=await api(`/projects/${app.project.id}/compare/${version}`);const lines=[`Версия ${d.from} → ${d.to}`,`Добавлено сервисов: ${d.added_nodes.join(', ')||'—'}`,`Удалено сервисов: ${d.removed_nodes.join(', ')||'—'}`,`Изменено: ${d.changed_nodes.join(', ')||'—'}`,`Новые связи: ${d.added_edges.map(e=>e.source+' → '+e.target).join(', ')||'—'}`,`Удалённые связи: ${d.removed_edges.map(e=>e.source+' → '+e.target).join(', ')||'—'}`];$('history-diff').textContent=lines.join('\n');$('history-diff').hidden=false}catch(e){toast(message(e),true)}}
$('collector').onclick=()=>{$('collector-token').value='';$('collector-details').hidden=true;$('collector-dialog').showModal()};$('collector-dialog').addEventListener('close',()=>{$('collector-token').value='';$('collector-details').hidden=true});$('generate-token').onclick=async()=>{if(app.project.collector_configured&&!window.confirm('Выпустить новый токен? Предыдущий перестанет работать.'))return;try{const r=await api(`/projects/${app.project.id}/collector-token`,{method:'POST'});$('collector-token').value=r.token;$('collector-details').hidden=false;app.project.collector_configured=true;$('collector-command').textContent=`python tools/collect.py --url ${location.origin} --project ${app.project.id} --file demo/compose.yaml --disk --watch`;toast('Токен выдан. Скопируйте его.')}catch(e){toast(message(e),true)}};$('copy-token').onclick=async()=>{try{await navigator.clipboard.writeText($('collector-token').value);toast('Токен скопирован.')}catch{$('collector-token').type='text';$('collector-token').select();toast('Скопируйте выделенный токен вручную.')}};
setInterval(async()=>{if(!app.project||app.refreshing)return;app.refreshing=true;try{const p=await api('/projects/'+app.project.id);if(app.project?.id===p.id){if(p.revision!==app.project.revision&&!app.dirty){loadProject(p,false)}else{app.project.statuses=p.statuses;app.project.collected=p.collected;app.project.collector_configured=p.collector_configured;app.map?.setGraph(app.graph,app.selected,app.analysis);renderMetrics();renderInspector()}}}catch(e){if(e.status===401)showAuth()}finally{app.refreshing=false}},10000);
(async()=>{try{const u=await api('/auth/me');await startSession(u)}catch{showAuth()}})();
