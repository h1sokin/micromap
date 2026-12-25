import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const COLORS={running:'#239d69',degraded:'#d66161',stopped:'#d66161',starting:'#d59b3c',missing:'#99a8bd',unknown:'#99a8bd',stale:'#a2afc0',root:'#d63b4d',impact:'#e3a53c'};
const LABELS={running:'работает',degraded:'проблема',stopped:'остановлен',starting:'запускается',missing:'не найден',unknown:'нет данных',stale:'данные устарели'};
export function statusColor(s){return COLORS[s]||COLORS.unknown}
export function statusLabel(s){return LABELS[s]||LABELS.unknown}
const rectW=176, rectH=72;
const shorten=(s,max)=>String(s||'').length>max?String(s).slice(0,max-1)+'…':String(s||'');
function nodeColor(node,status,analysis){return analysis?.root===node.id?COLORS.root:analysis?.affected?.some(a=>a.id===node.id)?COLORS.impact:statusColor(status(node.id));}

export class Map2D {
  constructor(stage,getStatus,onSelect,onMove){
    this.stage=stage;this.status=getStatus;this.onSelect=onSelect;this.onMove=onMove;
    this.canvas=document.createElement('canvas');this.canvas.setAttribute('aria-label','Интерактивная карта микросервисов 2D');stage.replaceChildren(this.canvas);
    this.ctx=this.canvas.getContext('2d');this.graph={nodes:[],edges:[]};this.camera={x:0,y:0,scale:1};this.selected=null;this.analysis=null;
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(stage);
    this.canvas.addEventListener('wheel',this.wheel,{passive:false});this.canvas.addEventListener('pointerdown',this.down);this.canvas.addEventListener('pointermove',this.move);this.canvas.addEventListener('pointerup',this.up);this.canvas.addEventListener('pointercancel',this.up);
    this.resize();
  }
  resize(){const r=this.canvas.getBoundingClientRect(),d=Math.min(2,window.devicePixelRatio||1);this.w=r.width||300;this.h=r.height||300;this.dpr=d;this.canvas.width=Math.round(this.w*d);this.canvas.height=Math.round(this.h*d);this.draw()}
  setGraph(graph,selected,analysis,fit=false){this.graph=graph;this.selected=selected;this.analysis=analysis;if(fit)this.fit();else this.draw()}
  fit(){const n=this.graph.nodes;if(!n.length){this.camera={x:0,y:0,scale:1};this.draw();return}const xs=n.map(v=>v.x),ys=n.map(v=>v.y);const minX=Math.min(...xs)-rectW/2,maxX=Math.max(...xs)+rectW/2,minY=Math.min(...ys)-rectH/2,maxY=Math.max(...ys)+rectH/2;const scale=Math.max(.15,Math.min(1.35,(this.w-70)/(maxX-minX),(this.h-65)/(maxY-minY)));this.camera={x:-(minX+maxX)/2*scale,y:-(minY+maxY)/2*scale,scale};this.draw()}
  world(px,py){return {x:(px-this.w/2-this.camera.x)/this.camera.scale,y:(py-this.h/2-this.camera.y)/this.camera.scale}}
  coords(ev){const r=this.canvas.getBoundingClientRect();return [ev.clientX-r.left,ev.clientY-r.top]}
  hit(p){return [...this.graph.nodes].reverse().find(n=>Math.abs(n.x-p.x)<=rectW/2&&Math.abs(n.y-p.y)<=rectH/2)}
  down=(ev)=>{if(ev.button!==0&&ev.button!==1)return;const [x,y]=this.coords(ev);const world=this.world(x,y);const hit=ev.button===0?this.hit(world):null;this.drag={x,y,initialX:x,initialY:y,target:hit?hit.id:null,offsetX:hit?world.x-hit.x:0,offsetY:hit?world.y-hit.y:0,moved:false};this.canvas.setPointerCapture(ev.pointerId);this.canvas.style.cursor='grabbing'}
  move=(ev)=>{const [x,y]=this.coords(ev);if(!this.drag){this.canvas.style.cursor=this.hit(this.world(x,y))?'pointer':'grab';return}const d=this.drag;if(Math.hypot(x-d.initialX,y-d.initialY)>3)d.moved=true;if(d.moved){if(d.target){const p=this.world(x,y);const n=this.graph.nodes.find(n=>n.id===d.target);if(n){n.x=Math.round(p.x-d.offsetX);n.y=Math.round(p.y-d.offsetY)}}else{this.camera.x+=x-d.x;this.camera.y+=y-d.y}d.x=x;d.y=y;this.draw()}}
  up=(ev)=>{if(!this.drag)return;const d=this.drag;this.drag=null;this.canvas.style.cursor='grab';if(d.target){if(d.moved){const n=this.graph.nodes.find(n=>n.id===d.target);if(n)this.onMove(n.id,n.x,n.y,n.z)}else this.onSelect(d.target)}else if(!d.moved)this.onSelect(null)}
  wheel=(ev)=>{ev.preventDefault();const [x,y]=this.coords(ev),p=this.world(x,y);const s=Math.max(.15,Math.min(3,this.camera.scale*Math.exp(-ev.deltaY*.0015)));this.camera.x=x-this.w/2-p.x*s;this.camera.y=y-this.h/2-p.y*s;this.camera.scale=s;this.draw()}
  draw(){if(!this.ctx||!this.graph)return;const c=this.ctx,ratio=this.dpr||1,w=this.w||300,h=this.h||300;c.setTransform(ratio,0,0,ratio,0,0);c.clearRect(0,0,w,h);c.fillStyle='#f6f8fc';c.fillRect(0,0,w,h);c.fillStyle='#d5ddeb';const spacing=24;for(let x=12;x<w;x+=spacing)for(let y=12;y<h;y+=spacing){c.beginPath();c.arc(x,y,.8,0,Math.PI*2);c.fill()}
    c.save();c.translate(w/2+this.camera.x,h/2+this.camera.y);c.scale(this.camera.scale,this.camera.scale);
    const index=new Map(this.graph.nodes.map(n=>[n.id,n]));
    for(const e of this.graph.edges){const a=index.get(e.source),b=index.get(e.target);if(!a||!b)continue;const dx=b.x-a.x,dy=b.y-a.y;if(!dx&&!dy)continue;const clip=(dx,dy)=>Math.min(rectW/2/Math.max(.001,Math.abs(dx)),rectH/2/Math.max(.001,Math.abs(dy)));const ca=clip(dx,dy),cb=clip(dx,dy),x1=a.x+ca*dx,y1=a.y+ca*dy,x2=b.x-cb*dx,y2=b.y-cb*dy;const marked=(this.analysis?.root===e.target||this.analysis?.affected?.some(v=>v.id===e.target))&&(this.analysis?.affected?.some(v=>v.id===e.source)||this.analysis?.root===e.source);c.strokeStyle=marked?'#dc9c42':e.kind==='manual'?'#8c73d6':'#99abc4';c.lineWidth=marked?2.8:1.8;c.setLineDash(e.kind==='manual'?[6,5]:[]);c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.stroke();c.setLineDash([]);const angle=Math.atan2(y2-y1,x2-x1);c.fillStyle=c.strokeStyle;c.beginPath();c.moveTo(x2,y2);c.lineTo(x2-10*Math.cos(angle-.41),y2-10*Math.sin(angle-.41));c.lineTo(x2-10*Math.cos(angle+.41),y2-10*Math.sin(angle+.41));c.closePath();c.fill()}
    for(const n of this.graph.nodes){const color=nodeColor(n,this.status,this.analysis),x=n.x-rectW/2,y=n.y-rectH/2;const selected=n.id===this.selected;c.shadowColor='#233b6d12';c.shadowBlur=selected?13:7;c.shadowOffsetY=3;c.fillStyle='#fff';c.beginPath();c.roundRect(x,y,rectW,rectH,11);c.fill();c.shadowColor='transparent';c.strokeStyle=selected?'#365ad7':color;c.lineWidth=selected?3:1.9;c.stroke();c.fillStyle=color;c.beginPath();c.roundRect(x+8,y+13,5,25,2);c.fill();c.fillStyle='#17253b';c.font='bold 15px system-ui';c.textBaseline='middle';c.fillText(shorten(n.name,18),x+21,y+23);c.fillStyle='#728097';c.font='11px system-ui';c.fillText(shorten(n.image,25),x+21,y+42);c.fillStyle=color;c.beginPath();c.arc(x+23,y+58,3.5,0,Math.PI*2);c.fill();c.fillStyle='#728097';c.font='10px system-ui';const label=this.analysis?.root===n.id?'выбранный отказ':this.analysis?.affected?.some(a=>a.id===n.id)?'под риском':statusLabel(this.status(n.id));c.fillText(label,x+31,y+58)}c.restore();
  }
  destroy(){this.observer.disconnect();this.canvas.remove()}
  export(){return this.canvas.toDataURL('image/png')}
}

export class Map3D {
  constructor(stage,getStatus,onSelect,onError){
    this.stage=stage;this.status=getStatus;this.onSelect=onSelect;this.onError=onError;this.graph={nodes:[],edges:[]};this.selected=null;this.analysis=null;
    this.scene=new THREE.Scene();this.scene.background=new THREE.Color('#eef3fa');this.camera=new THREE.PerspectiveCamera(47,1,.1,1000);this.camera.position.set(9,7,13);
    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,preserveDrawingBuffer:true});this.renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));this.renderer.domElement.setAttribute('aria-label','Интерактивная карта микросервисов 3D');stage.replaceChildren(this.renderer.domElement);
    this.controls=new OrbitControls(this.camera,this.renderer.domElement);this.controls.enableDamping=true;this.controls.dampingFactor=.11;this.controls.minDistance=1.6;this.controls.maxDistance=150;
    this.scene.add(new THREE.HemisphereLight(0xffffff,0x8ea1c5,2.8));const light=new THREE.DirectionalLight(0xffffff,2.3);light.position.set(7,8,10);this.scene.add(light);
    const grid=new THREE.GridHelper(32,24,0xb9c6d9,0xd6deeb);grid.position.y=-4;this.scene.add(grid);
    this.group=new THREE.Group();this.scene.add(this.group);this.meshes=[];this.ray=new THREE.Raycaster();this.pointer=new THREE.Vector2();
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(stage);this.resize();
    this.renderer.domElement.addEventListener('pointerdown',this.down);this.renderer.domElement.addEventListener('pointerup',this.up);
    this.renderer.domElement.addEventListener('webglcontextlost',this.lost);
    this.animate();
  }
  lost=(e)=>{e.preventDefault();this.onError?.('3D-контекст потерян. Переключаемся в 2D.')};
  resize(){const r=this.stage.getBoundingClientRect();this.renderer.setSize(r.width||300,r.height||300,false);this.camera.aspect=(r.width||300)/(r.height||300);this.camera.updateProjectionMatrix()}
  position(n){return new THREE.Vector3(n.x/110,-n.y/110,(n.z||0)/110)}
  sprite(name,status,analysisLabel=null,analysisColor=null){const canvas=document.createElement('canvas');canvas.width=512;canvas.height=150;const c=canvas.getContext('2d');c.fillStyle='rgba(255,255,255,.97)';c.beginPath();c.roundRect(8,8,496,134,25);c.fill();c.strokeStyle=analysisColor||statusColor(status);c.lineWidth=5;c.stroke();c.font='bold 49px system-ui';c.fillStyle='#17253b';c.textAlign='center';c.textBaseline='middle';c.fillText(shorten(name,16),256,56);c.font='28px system-ui';c.fillStyle='#68778e';c.fillText(analysisLabel||statusLabel(status),256,107);const t=new THREE.CanvasTexture(canvas);t.colorSpace=THREE.SRGBColorSpace;const m=new THREE.SpriteMaterial({map:t,depthTest:true,depthWrite:false});const sp=new THREE.Sprite(m);sp.scale.set(1.38,.43,1);return sp}
  cleanGroup(){this.group.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material){const ms=Array.isArray(o.material)?o.material:[o.material];for(const m of ms){if(m.map)m.map.dispose();m.dispose()}}});this.group.clear();this.meshes=[]}
  setGraph(graph,selected,analysis,fit=false){this.graph=graph;this.selected=selected;this.analysis=analysis;this.cleanGroup();const positions=new Map(graph.nodes.map(n=>[n.id,this.position(n)]));
    for(const e of graph.edges){const a=positions.get(e.source),b=positions.get(e.target);if(!a||!b||a.distanceTo(b)<.01)continue;const direction=b.clone().sub(a).normalize(),distance=a.distanceTo(b);const isRisk=analysis?.affected?.some(x=>x.id===e.source)&&(analysis?.root===e.target||analysis?.affected?.some(x=>x.id===e.target));const color=isRisk?0xe5a345:e.kind==='manual'?0x8f78cf:0x91a5c2;const start=a.clone().addScaledVector(direction,.36),length=Math.max(.02,distance-.73);const arrow=new THREE.ArrowHelper(direction,start,length,color,.19,.12);this.group.add(arrow)}
    for(const n of graph.nodes){const color=nodeColor(n,this.status,analysis),pos=positions.get(n.id);const mat=new THREE.MeshStandardMaterial({color:new THREE.Color(color),metalness:.15,roughness:.38});const sphere=new THREE.Mesh(new THREE.SphereGeometry(.36,24,20),mat);sphere.position.copy(pos);sphere.userData.id=n.id;this.group.add(sphere);this.meshes.push(sphere);
      const ring=new THREE.Mesh(new THREE.TorusGeometry(n.id === selected ? .49 : .44,.025,12,48),new THREE.MeshBasicMaterial({color:n.id===selected?0x365ad7:new THREE.Color(color),transparent:true,opacity:.85}));ring.position.copy(pos);ring.rotation.x=Math.PI/2;this.group.add(ring);
      const root=analysis?.root===n.id,risk=analysis?.affected?.some(a=>a.id===n.id);const label=this.sprite(n.name,this.status(n.id),root?'виртуальный отказ':risk?'под риском':null,root||risk?color:null);label.position.copy(pos).add(new THREE.Vector3(0,.62,0));this.group.add(label)}
    if(fit)this.fit();
  }
  fit(){if(!this.graph.nodes.length)return;const xs=this.graph.nodes.map(n=>this.position(n));const center=new THREE.Vector3();xs.forEach(v=>center.add(v));center.multiplyScalar(1/xs.length);const radius=Math.max(2,...xs.map(v=>v.distanceTo(center)));this.controls.target.copy(center);this.camera.position.copy(center.clone().add(new THREE.Vector3(radius*.65,radius*.65,radius*3.5)));this.controls.update()}
  animate=()=>{this.frame=requestAnimationFrame(this.animate);this.controls.update();this.renderer.render(this.scene,this.camera)}
  down=(e)=>{this.clickStart=[e.clientX,e.clientY]}
  up=(e)=>{if(!this.clickStart||Math.hypot(e.clientX-this.clickStart[0],e.clientY-this.clickStart[1])>5)return;const r=this.renderer.domElement.getBoundingClientRect();this.pointer.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);this.ray.setFromCamera(this.pointer,this.camera);const hit=this.ray.intersectObjects(this.meshes,false)[0];this.onSelect(hit?hit.object.userData.id:null)}
  destroy(){cancelAnimationFrame(this.frame);this.observer.disconnect();this.controls.dispose();this.cleanGroup();this.renderer.domElement.removeEventListener('webglcontextlost',this.lost);this.renderer.dispose();this.renderer.domElement.remove()}
  export(){this.renderer.render(this.scene,this.camera);return this.renderer.domElement.toDataURL('image/png')}
}
