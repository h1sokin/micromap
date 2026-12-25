import * as THREE from 'three';
import {visibleEdges} from './visibility.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const COLORS={running:'#239d69',degraded:'#d66161',stopped:'#d66161',starting:'#d59b3c',missing:'#99a8bd',unknown:'#99a8bd',stale:'#a2afc0',root:'#d63b4d',impact:'#e3a53c'};
const LABELS={running:'работает',degraded:'проблема',stopped:'остановлен',starting:'запускается',missing:'не найден',unknown:'нет данных',stale:'данные устарели'};
export function statusColor(s){return COLORS[s]||COLORS.unknown}
export function statusLabel(s){return LABELS[s]||LABELS.unknown}
const rectW=176, rectH=72;
const shorten=(s,max)=>String(s||'').length>max?String(s).slice(0,max-1)+'…':String(s||'');
function nodeColor(node,status,analysis){return analysis?.root===node.id?COLORS.root:analysis?.affected?.some(a=>a.id===node.id)?COLORS.impact:statusColor(status(node.id));}

function icon2D(c,type,x,y,color){
  c.save();c.translate(x,y);c.strokeStyle='#73849d';c.fillStyle=color;c.lineWidth=1.2;
  if(type==='database'){c.beginPath();c.ellipse(0,-4,7,3,0,0,Math.PI*2);c.stroke();c.beginPath();c.moveTo(-7,-4);c.lineTo(-7,5);c.ellipse(0,5,7,3,0,Math.PI,0,true);c.lineTo(7,-4);c.stroke();c.beginPath();c.ellipse(0,0,7,3,0,0,Math.PI);c.stroke()}
  else if(type==='pc'){c.strokeRect(-8,-7,16,11);c.beginPath();c.moveTo(0,4);c.lineTo(0,8);c.moveTo(-5,8);c.lineTo(5,8);c.stroke();c.fillRect(-5,-4,10,5)}
  else if(type==='network'){c.strokeRect(-9,-4,18,8);for(let i=0;i<4;i++)c.fillRect(-6+i*4,-1,2,2)}
  else if(type==='cache'){c.strokeRect(-6,-6,12,12);c.fillRect(-3,-3,6,6);for(let i=-4;i<=4;i+=4){c.fillRect(i,-9,1,3);c.fillRect(i,6,1,3)}}
  else{for(let i=0;i<3;i++){c.strokeRect(-8,-8+i*6,16,5);c.fillRect(3,-6+i*6,2,2)}}
  c.restore()
}

export class Map2D {
  constructor(stage,getStatus,onSelect,onMove,visual,prefs){
    this.stage=stage;this.status=getStatus;this.onSelect=onSelect;this.onMove=onMove;this.visual=visual;this.prefs=prefs;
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
  draw(){if(!this.ctx||!this.graph)return;const c=this.ctx,ratio=this.dpr||1,w=this.w||300,h=this.h||300;c.setTransform(ratio,0,0,ratio,0,0);c.clearRect(0,0,w,h);c.fillStyle='#f6f8fc';c.fillRect(0,0,w,h);c.fillStyle='#d5ddeb';const spacing=24;if(this.prefs().grid)for(let x=12;x<w;x+=spacing)for(let y=12;y<h;y+=spacing){c.beginPath();c.arc(x,y,.8,0,Math.PI*2);c.fill()}
    c.save();c.translate(w/2+this.camera.x,h/2+this.camera.y);c.scale(this.camera.scale,this.camera.scale);
    const index=new Map(this.graph.nodes.map(n=>[n.id,n]));
    for(const e of visibleEdges(this.graph,this.selected,this.analysis,this.prefs().edges)){const a=index.get(e.source),b=index.get(e.target);if(!a||!b)continue;const dx=b.x-a.x,dy=b.y-a.y;if(!dx&&!dy)continue;const clip=(dx,dy)=>Math.min(rectW/2/Math.max(.001,Math.abs(dx)),rectH/2/Math.max(.001,Math.abs(dy)));const ca=clip(dx,dy),cb=clip(dx,dy),x1=a.x+ca*dx,y1=a.y+ca*dy,x2=b.x-cb*dx,y2=b.y-cb*dy;const marked=(this.analysis?.root===e.target||this.analysis?.affected?.some(v=>v.id===e.target))&&(this.analysis?.affected?.some(v=>v.id===e.source)||this.analysis?.root===e.source);c.strokeStyle=marked?'#dc9c42':e.kind==='manual'?'#8c73d6':'#99abc4';c.lineWidth=marked?2.8:1.8;c.setLineDash(e.kind==='manual'?[6,5]:[]);c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.stroke();c.setLineDash([]);const angle=Math.atan2(y2-y1,x2-x1);c.fillStyle=c.strokeStyle;c.beginPath();c.moveTo(x2,y2);c.lineTo(x2-10*Math.cos(angle-.41),y2-10*Math.sin(angle-.41));c.lineTo(x2-10*Math.cos(angle+.41),y2-10*Math.sin(angle+.41));c.closePath();c.fill()}
    for(const n of this.graph.nodes){const view=this.visual(n,this.analysis),color=view.color,x=n.x-rectW/2,y=n.y-rectH/2;const selected=n.id===this.selected;c.shadowColor='#233b6d12';c.shadowBlur=selected?13:7;c.shadowOffsetY=3;c.fillStyle='#fff';c.beginPath();c.roundRect(x,y,rectW,rectH,11);c.fill();c.shadowColor='transparent';c.strokeStyle=selected?'#365ad7':color;c.lineWidth=selected?3:1.9;c.stroke();c.fillStyle=color;c.beginPath();c.roundRect(x+8,y+13,5,25,2);c.fill();c.fillStyle='#17253b';c.font='bold 15px system-ui';c.textBaseline='middle';c.fillText(shorten(n.name,14),x+21,y+23);c.fillStyle='#728097';c.font='11px system-ui';c.fillText(shorten(n.image,25),x+21,y+42);icon2D(c,view.type,x+151,y+15,color);c.fillStyle=color;c.beginPath();c.arc(x+23,y+58,3.5,0,Math.PI*2);c.fill();c.fillStyle='#728097';c.font='10px system-ui';const label=view.label;c.fillText(label,x+31,y+58)}c.restore();
  }
  destroy(){this.observer.disconnect();this.canvas.remove()}
  export(){return this.canvas.toDataURL('image/png')}
}

export class Map3D {
  constructor(stage,getStatus,onSelect,onError,visual,prefs,onMove){
    this.stage=stage;this.status=getStatus;this.onSelect=onSelect;this.onError=onError;this.onMove=onMove;this.visual=visual;this.prefs=prefs;this.graph={nodes:[],edges:[]};this.selected=null;this.analysis=null;
    this.scene=new THREE.Scene();this.scene.background=new THREE.Color('#eef3fa');this.camera=new THREE.PerspectiveCamera(47,1,.1,1000);this.camera.position.set(9,7,13);
    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,preserveDrawingBuffer:true});this.renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));this.renderer.domElement.setAttribute('aria-label','Интерактивная карта микросервисов 3D');stage.replaceChildren(this.renderer.domElement);
    this.controls=new OrbitControls(this.camera,this.renderer.domElement);this.controls.enableDamping=true;this.controls.dampingFactor=.11;this.controls.minDistance=1.6;this.controls.maxDistance=150;
    this.scene.add(new THREE.HemisphereLight(0xffffff,0x8ea1c5,2.8));const light=new THREE.DirectionalLight(0xffffff,2.3);light.position.set(7,8,10);this.scene.add(light);
    const grid=new THREE.GridHelper(32,24,0xb9c6d9,0xd6deeb);grid.position.y=-4;this.grid=grid;this.scene.add(grid);
    this.group=new THREE.Group();this.scene.add(this.group);this.meshes=[];this.ray=new THREE.Raycaster();this.pointer=new THREE.Vector2();
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(stage);this.resize();
    const canvas=this.renderer.domElement;canvas.addEventListener('pointerdown',this.down,true);canvas.addEventListener('pointermove',this.move,true);canvas.addEventListener('pointerup',this.up,true);canvas.addEventListener('pointercancel',this.up,true);
    this.renderer.domElement.addEventListener('webglcontextlost',this.lost);
    this.animate();
  }
  lost=(e)=>{e.preventDefault();this.onError?.('3D-контекст потерян. Переключаемся в 2D.')};
  resize(){const r=this.stage.getBoundingClientRect();this.renderer.setSize(r.width||300,r.height||300,false);this.camera.aspect=(r.width||300)/(r.height||300);this.camera.updateProjectionMatrix()}
  position(n){return new THREE.Vector3(n.x/110,-n.y/110,(n.z||0)/110)}
  sprite(name,status,analysisLabel=null,analysisColor=null){const canvas=document.createElement('canvas');canvas.width=512;canvas.height=150;const c=canvas.getContext('2d');c.fillStyle='rgba(255,255,255,.97)';c.beginPath();c.roundRect(8,8,496,134,25);c.fill();c.strokeStyle=analysisColor||statusColor(status);c.lineWidth=5;c.stroke();c.font='bold 49px system-ui';c.fillStyle='#17253b';c.textAlign='center';c.textBaseline='middle';c.fillText(shorten(name,16),256,56);c.font='32px system-ui';c.fillStyle='#68778e';c.fillText(analysisLabel||statusLabel(status),256,107);const t=new THREE.CanvasTexture(canvas);t.colorSpace=THREE.SRGBColorSpace;const m=new THREE.SpriteMaterial({map:t,depthTest:true,depthWrite:false});const sp=new THREE.Sprite(m);sp.scale.set(1.52,.45,1);return sp}
  device(n,view,pos,selected){
    const model=new THREE.Group();model.position.copy(pos);
    const dark='#26384e', slate='#526984', panel='#90a1b5', light='#dce5f1', accent=view.color;
    const add=(geom,color,x,y,z,opts={})=>{
      const m=new THREE.Mesh(geom,new THREE.MeshStandardMaterial({color,metalness:opts.metal??.25,roughness:opts.rough??.48,emissive:opts.glow?color:0x000000,emissiveIntensity:opts.glow ? .35 : 0}));
      m.position.set(x,y,z);m.userData.id=n.id;model.add(m);this.meshes.push(m);return m;
    };
    const box=(w,h,d,x,y,z,color,opts)=>add(new THREE.BoxGeometry(w,h,d),color,x,y,z,opts);
    const cyl=(r,h,x,y,z,color,opts)=>add(new THREE.CylinderGeometry(r,r,h,32),color,x,y,z,opts);
    const led=(x,y,z)=>box(.055,.045,.025,x,y,z,accent,{glow:true});
    switch(view.type){
      case 'pc':
        box(.60,.39,.10,-.12,.09,.05,dark);box(.53,.32,.015,-.12,.09,.108,'#dcebf9');box(.45,.025,.01,-.12,.18,.12,accent,{glow:true});box(.07,.14,.07,-.12,-.17,.04,slate);box(.27,.035,.18,-.12,-.25,.04,panel);
        box(.21,.57,.31,.32,-.015,.02,dark);box(.17,.50,.02,.32,-.015,.185,slate);box(.11,.045,.018,.32,.14,.20,panel);led(.32,-.15,.20);break;
      case 'database':
        cyl(.32,.63,0,0,0,slate);
        for(let y=-.22;y<=.24;y+=.22){cyl(.345,.065,0,y,0,dark);box(.10,.035,.024,.10,y,.33,accent,{glow:true})}
        cyl(.33,.035,0,.32,0,light);cyl(.30,.02,0,.342,0,accent);break;
      case 'network':
        box(.78,.24,.43,0,0,0,dark);box(.76,.20,.026,0,0,.228,slate);box(.78,.03,.43,0,.13,0,light);
        for(let i=0;i<6;i++){box(.080,.077,.025,-.27+i*.108,-.02,.25,'#17253b');led(-.27+i*.108,.07,.25)}
        for(const x of [-.28,.28]){box(.04,.30,.04,x,.25,-.16,slate);box(.04,.045,.04,x,.42,-.16,accent,{glow:true})}break;
      case 'cache':
        box(.64,.18,.49,0,0,0,dark);box(.42,.21,.31,0,.075,0,slate);box(.33,.018,.23,0,.19,0,accent,{glow:true});
        for(let i=0;i<5;i++){box(.06,.035,.14,-.24+i*.12,-.02,.26,light);box(.06,.035,.14,-.24+i*.12,-.02,-.26,light)}break;
      case 'queue':
        for(let i=0;i<3;i++){const y=-.21+i*.21;box(.67,.17,.47,0,y,0,slate);box(.59,.115,.022,0,y,.245,dark);for(let j=0;j<4;j++)box(.06,.055,.019,-.19+j*.10,y,.26,j===3?accent:panel,{glow:j===3})}
        break;
      case 'simple':
        box(.66,.56,.45,0,0,0,slate);box(.66,.04,.45,0,.30,0,accent,{glow:true});break;
      default:
        box(.63,.69,.47,0,0,0,dark);box(.57,.65,.035,0,0,.25,slate);box(.63,.035,.47,0,.36,0,light);
        for(let i=0;i<3;i++){const y=.20-i*.20;box(.51,.16,.028,0,y,.277,'#1e2e43');for(let j=0;j<4;j++)box(.06,.020,.024,-.17+j*.09,y+.02,.293,panel);led(.19,y-.025,.30)}
        break;
    }
    // Low profile status platform stays legible even from the side.
    const platformY={network:-.15,cache:-.13,pc:-.34,database:-.36,queue:-.33,simple:-.31,server:-.38}[view.type]??-.38;const base=box(.87,.06,.63,0,platformY,0,selected?'#365ad7':accent,{glow:selected});base.material.roughness=.65;
    this.group.add(model);return model;
  }
  cleanGroup(){this.group.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material){const ms=Array.isArray(o.material)?o.material:[o.material];for(const m of ms){if(m.map)m.map.dispose();m.dispose()}}});this.group.clear();this.meshes=[];this.visualNodes=new Map();this.visualEdges=[]}
  setGraph(graph,selected,analysis,fit=false){this.graph=graph;this.selected=selected;this.analysis=analysis;this.cleanGroup();const positions=new Map(graph.nodes.map(n=>[n.id,this.position(n)]));
    for(const e of visibleEdges(graph,selected,analysis,this.prefs().edges)){
      const a=positions.get(e.source),b=positions.get(e.target);if(!a||!b)continue;
      const isRisk=analysis?.affected?.some(x=>x.id===e.source)&&(analysis?.root===e.target||analysis?.affected?.some(x=>x.id===e.target));
      const color=isRisk?0xe5a345:e.kind==='manual'?0x8f78cf:0x91a5c2;
      const arrow=new THREE.ArrowHelper(new THREE.Vector3(0,1,0),a,1,color,.19,.12);
      this.placeArrow(arrow,a,b);this.group.add(arrow);this.visualEdges.push({e,arrow});
    }
    this.grid.visible=this.prefs().grid;
    for(const n of graph.nodes){
      const view=this.visual(n,analysis),pos=positions.get(n.id);
      const model=this.device(n,view,pos,n.id===selected);this.visualNodes.set(n.id,model);
      if(this.prefs().labels){
        const label=this.sprite(n.name,this.status(n.id),view.label,view.color);
        label.position.set(0,.70,0);label.userData.id=n.id;this.meshes.push(label);model.add(label);
      }
    }
    if(fit)this.fit();
  }
  fit(){if(!this.graph.nodes.length)return;const xs=this.graph.nodes.map(n=>this.position(n));const center=new THREE.Vector3();xs.forEach(v=>center.add(v));center.multiplyScalar(1/xs.length);const radius=Math.max(2,...xs.map(v=>v.distanceTo(center)));this.controls.target.copy(center);this.camera.position.copy(center.clone().add(new THREE.Vector3(radius*.75,radius*.80,radius*3.05)));this.controls.update()}
  animate=()=>{this.frame=requestAnimationFrame(this.animate);this.controls.update();this.renderer.render(this.scene,this.camera)}
  placeArrow(arrow,a,b){
    const distance=a.distanceTo(b);arrow.visible=distance>.65;if(!arrow.visible)return;
    const direction=b.clone().sub(a).normalize(),gap=Math.min(.48,distance*.27),length=Math.max(.02,distance-2*gap);
    arrow.position.copy(a).addScaledVector(direction,gap);arrow.setDirection(direction);arrow.setLength(length,Math.min(.19,length*.4),.12);
  }
  pointerRay(e){
    const r=this.renderer.domElement.getBoundingClientRect();this.pointer.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);
    this.scene.updateMatrixWorld(true);this.camera.updateMatrixWorld(true);this.ray.setFromCamera(this.pointer,this.camera);
  }
  down=(e)=>{
    if(e.button!==0)return;
    this.clickStart=[e.clientX,e.clientY];this.pointerRay(e);
    const hit=this.ray.intersectObjects(this.meshes,false)[0];
    const n=hit&&this.graph.nodes.find(n=>n.id===hit.object.userData.id);if(!n)return;
    // A node owns the left-button gesture; empty canvas is still OrbitControls.
    e.preventDefault();e.stopImmediatePropagation();this.controls.enabled=false;
    const pos=this.position(n),plane=new THREE.Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new THREE.Vector3()),pos);
    const intersection=this.ray.ray.intersectPlane(plane,new THREE.Vector3());const offset=intersection?pos.clone().sub(intersection):new THREE.Vector3();
    const height=this.renderer.domElement.getBoundingClientRect().height||300;
    const scale=2*Math.tan(THREE.MathUtils.degToRad(this.camera.fov/2))*this.camera.position.distanceTo(pos)/height;
    this.drag3d={id:n.id,pointerId:e.pointerId,start:pos,plane,offset,x:e.clientX,y:e.clientY,scale,depth:e.shiftKey,moved:false};
    this.renderer.domElement.setPointerCapture(e.pointerId);this.renderer.domElement.style.cursor='grabbing';
  }
  move=(e)=>{
    const d=this.drag3d;
    if(!d){if(e.buttons===0){this.pointerRay(e);this.renderer.domElement.style.cursor=this.ray.intersectObjects(this.meshes,false).length?'grab':''}return}
    if(d.pointerId!==e.pointerId)return;e.preventDefault();e.stopImmediatePropagation();
    const dx=e.clientX-d.x,dy=e.clientY-d.y;if(Math.hypot(dx,dy)<4&&!d.moved)return;
    const n=this.graph.nodes.find(n=>n.id===d.id);if(!n)return;
    let pos;
    if(d.depth){pos=d.start.clone();pos.z-=dy*d.scale}
    else{this.pointerRay(e);const point=this.ray.ray.intersectPlane(d.plane,new THREE.Vector3());if(!point)return;pos=point.add(d.offset)}
    const clamp=v=>Math.max(-100000,Math.min(100000,Math.round(v*110)));
    n.x=clamp(pos.x);n.y=clamp(-pos.y);n.z=clamp(pos.z);d.moved=true;
    this.visualNodes.get(n.id)?.position.copy(this.position(n));
    for(const {e:edge,arrow} of this.visualEdges){
      if(edge.source!==n.id&&edge.target!==n.id)continue;
      const a=this.visualNodes.get(edge.source),b=this.visualNodes.get(edge.target);if(a&&b)this.placeArrow(arrow,a.position,b.position)
    }
  }
  up=(e)=>{
    const d=this.drag3d;
    if(d&&d.pointerId===e.pointerId){
      e.preventDefault();e.stopImmediatePropagation();this.drag3d=null;this.controls.enabled=true;
      const canvas=this.renderer.domElement;if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
      canvas.style.cursor='grab';this.clickStart=null;
      const n=this.graph.nodes.find(n=>n.id===d.id);if(n&&d.moved)this.onMove(n.id,n.x,n.y,n.z);
      this.onSelect(d.id);return;
    }
    if(e.button===0&&this.clickStart&&Math.hypot(e.clientX-this.clickStart[0],e.clientY-this.clickStart[1])<5)this.onSelect(null);
    this.clickStart=null;
  }
  destroy(){cancelAnimationFrame(this.frame);this.observer.disconnect();this.controls.dispose();this.cleanGroup();this.renderer.domElement.removeEventListener('webglcontextlost',this.lost);this.renderer.dispose();this.renderer.domElement.remove()}
  export(){this.renderer.render(this.scene,this.camera);return this.renderer.domElement.toDataURL('image/png')}
}
