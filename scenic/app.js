import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildScene } from './scene-data.js';

const $ = (s) => document.querySelector(s);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const names = { officepark:'OfficePark', industrial:'Industrial', rural:'Rural', camp:'Camp' };
const palette = ['#56bdf3','#8a8df9','#cd82eb','#58d1b4','#f381aa'];
const classes = {building:'#ffc063',vehicle:'#ff844e',person:'#ff526f'};
const levelNames = {object:'Object',region:'Place',cluster:'Region',map:'Map'};
const cache = new Map();
async function checked(url, type = 'json') {
  const r = await fetch(url); if (!r.ok) throw new Error(`Could not load ${url} (${r.status})`);
  return r[type]();
}
function loadScene(name) {
  if (!cache.has(name)) {
    const base = `assets/scenes/${name}/`;
    cache.set(name, Promise.all([checked(base+'graph.json'), checked(base+'cloud.json'), checked(base+'positions.bin','arrayBuffer'), checked(base+'colors.bin','arrayBuffer')])
      .then(([raw,cloud,positions,colors]) => ({graph:buildScene(raw),cloud,positions,colors}))
      .catch(e => {cache.delete(name);throw e;}));
  }
  return cache.get(name);
}
function dispose(group) {
  group.traverse(o => {o.geometry?.dispose(); if (o.material) {for(const m of [].concat(o.material)) m.dispose();}});
}
function scoreColor(value) {
  const stops=['#440154','#31688e','#35b779','#fde725'];
  const u = THREE.MathUtils.clamp(value,0,1)*3, i=Math.min(2,Math.floor(u));
  return new THREE.Color(stops[i]).lerp(new THREE.Color(stops[i+1]),u-i);
}
class Viewer {
  constructor(el, interactive=false) {
    this.el=el; this.interactive=interactive;
    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});
    this.renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));
    this.renderer.setClearColor(0x000000);
    el.append(this.renderer.domElement);
    this.scene=new THREE.Scene();
    this.camera=new THREE.PerspectiveCamera(48,1,.1,10000);
    this.camera.up.set(0,0,1);
    this.root=new THREE.Group();this.scene.add(this.root);
    this.spacing=20;this.visible={object:true,region:true,cluster:true,map:true};this.edges=true;this.cloudVisible=true;this.colorMode='cluster';
    this.ray=new THREE.Raycaster();this.pointer=new THREE.Vector2();
    if(interactive){
      this.controls=new OrbitControls(this.camera,this.renderer.domElement);
      this.controls.enableDamping=true;this.controls.dampingFactor=.08;
      this.controls.minDistance=8;this.controls.maxPolarAngle=Math.PI*.49;
      this.controls.listenToKeyEvents(el);
      this.renderer.domElement.addEventListener('pointerdown',e=>{this.down=[e.clientX,e.clientY];});
      this.renderer.domElement.addEventListener('pointerup',e=>{
        if(!this.down||Math.hypot(e.clientX-this.down[0],e.clientY-this.down[1])>5)return;
        const b=el.getBoundingClientRect();this.pointer.set((e.clientX-b.left)/b.width*2-1,-(e.clientY-b.top)/b.height*2+1);
        this.ray.setFromCamera(this.pointer,this.camera);
        const hit=this.ray.intersectObjects(this.pickables,false)[0];
        if(hit)this.selectNode(hit.object.userData.nodes[hit.instanceId]);
      });
    }
    new ResizeObserver(()=>this.resize()).observe(el);this.resize();
    this.renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();status('3D rendering was interrupted. Reload the page to restore it.',this.interactive);});
  }
  resize(){const w=this.el.clientWidth,h=this.el.clientHeight;if(!w||!h)return;this.renderer.setSize(w,h,false);this.camera.aspect=w/h;this.camera.updateProjectionMatrix();}
  setData(data){
    this.data=data;this.extent=Math.max(data.graph.meta.extent.east_m,data.graph.meta.extent.north_m,100);
    this.rebuild();this.reset();
  }
  position(n){return new THREE.Vector3(n.e,n.n,8+({object:0,region:1,cluster:2,map:3}[n.level])*this.spacing);}
  rebuild(){
    if(!this.data)return;
    this.root.removeFromParent();dispose(this.root);this.root=new THREE.Group();this.scene.add(this.root);this.pickables=[];
    const {graph:g,positions,colors}=this.data;
    if(this.cloudVisible){
      const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(new Float32Array(positions),3));
      // Convert source sRGB bytes into the linear vertex colors expected by Three.js.
      let linear=this.data.linearColors;
      if(!linear){
        const rgb=new Uint8Array(colors),c=new THREE.Color();linear=new Float32Array(rgb.length);
        for(let i=0;i<rgb.length;i+=3){c.setRGB(rgb[i]/255,rgb[i+1]/255,rgb[i+2]/255,THREE.SRGBColorSpace);linear[i]=c.r;linear[i+1]=c.g;linear[i+2]=c.b;}
        this.data.linearColors=linear;
      }
      geo.setAttribute('color',new THREE.BufferAttribute(linear,3));
      const mat=new THREE.PointsMaterial({size:this.extent/400,vertexColors:true,sizeAttenuation:true,transparent:true,opacity:.85});
      this.root.add(new THREE.Points(geo,mat));
    }
    const nodes=g.nodes.map(n=>({...n}));
    const clusters=g.clusters.map(c=>({...c,level:'cluster',cluster:c.id}));
    const map={...g.map_node,level:'map',id:'map',class:'map'};
    this.allNodes=[...nodes,...clusters,map];
    const levels=['object','region','cluster','map'];
    for(const level of levels){
      if(!this.visible[level])continue;
      const ns=this.allNodes.filter(n=>n.level===level);if(!ns.length)continue;
      const size=this.extent*({object:.0032,region:.0022,cluster:.007,map:.011}[level]);
      const geometry=new THREE.SphereGeometry(size,level==='region'?6:10,level==='region'?4:8);
      const mesh=new THREE.InstancedMesh(geometry,new THREE.MeshBasicMaterial(),ns.length);
      const matrix=new THREE.Matrix4();
      ns.forEach((n,i)=>{matrix.makeTranslation(...this.position(n));mesh.setMatrixAt(i,matrix);
        const color=level==='map'?new THREE.Color('#ecf6dd'):level==='object'?new THREE.Color(classes[n.class]||'#f9bd70'):this.colorMode==='score'&&level==='region'?scoreColor(n.score):new THREE.Color(palette[Math.abs(n.cluster??n.id)%palette.length]);
        mesh.setColorAt(i,color);
      });
      mesh.userData.nodes=ns;mesh.instanceMatrix.needsUpdate=true;this.root.add(mesh);this.pickables.push(mesh);
    }
    if(this.edges){
      const verts=[],cols=[];
      const edge=(a,b,color,dim=1)=>{if(!a||!b||!this.visible[a.level]||!this.visible[b.level])return;
        verts.push(...this.position(a),...this.position(b));const c=new THREE.Color(color).multiplyScalar(dim);cols.push(c.r,c.g,c.b,c.r,c.g,c.b);};
      g.edges.forEach(([a,b])=>edge(nodes[a],nodes[b],nodes[a].level==='object'?'#e6a45e':palette[Math.abs(nodes[a].cluster)%5],.65));
      g.cluster_member_edges.forEach(([a,b])=>edge(clusters[a],nodes[b],palette[Math.abs(clusters[a].id)%5],.36));
      g.cluster_edges.forEach(([a,b])=>edge(clusters[a],clusters[b],'#c68be5',.8));
      clusters.forEach(c=>edge(c,map,'#c6e1af',.6));
      const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));geo.setAttribute('color',new THREE.Float32BufferAttribute(cols,3));
      this.root.add(new THREE.LineSegments(geo,new THREE.LineBasicMaterial({vertexColors:true,transparent:true,opacity:.7})));
    }
    this.selection=null;
  }
  reset(){if(!this.data)return;const r=this.extent*.95*Math.max(1,.9/this.camera.aspect);this.camera.position.set(r*.85,-r*.95,r*.85);this.camera.lookAt(0,0,25);if(this.controls){this.controls.target.set(0,0,25);this.controls.maxDistance=this.extent*5;this.controls.update();}}
  selectNode(node){
    if(this.selection){this.root.remove(this.selection);dispose(this.selection);}
    this.selection=new THREE.Mesh(new THREE.SphereGeometry(this.extent*.008,14,10),new THREE.MeshBasicMaterial({color:'#ffffff',wireframe:true,depthTest:false}));
    this.selection.position.copy(this.position(node));this.root.add(this.selection);
    $('#node-select').value=`${node.level}:${node.id}`;
    const rows=[['Layer',levelNames[node.level]],['Class',node.class||'—'],['Node ID',node.id],['Region',node.cluster??'—']];
    if(node.level==='region'||node.level==='object')rows.push(['Score',Number(node.score).toFixed(3)],['Observations',node.obs]);
    if(node.member_count!==undefined)rows.push(['Members',node.member_count]);
    const title=document.createElement('p');title.textContent=node.name||`${levelNames[node.level]} ${node.id}`;
    const dl=document.createElement('dl');for(const [key,value]of rows){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=key;dd.textContent=value;dl.append(dt,dd);}$('#node-info').replaceChildren(title,dl);
  }
  render(){this.controls?.update();this.renderer.render(this.scene,this.camera);}
}
function status(message,interactive=false){$(interactive?'#scene-status':'#hero-status').textContent=message;}
let hero,explorer,current='officepark',request=0,paused=reduced.matches,angle=.3,flight=0;
const motion=$('#motion');
function syncMotion(){motion.textContent=paused?'Resume motion':'Pause motion';motion.setAttribute('aria-pressed',String(paused));}
syncMotion();motion.addEventListener('click',()=>{paused=!paused;syncMotion();});
reduced.addEventListener('change',()=>{paused=reduced.matches;syncMotion();});
try{hero=new Viewer($('#hero-view'));}catch(e){status('Static preview · WebGL is unavailable');console.warn(e);}
async function changeScene(name){
  const id=++request;status(`Loading ${names[name]}…`,true);
  try{
    const data=await loadScene(name);if(id!==request)return;
    if(!explorer)explorer=new Viewer($('#explorer-view'),true);
    explorer.setData(data);current=name;
    $('[data-scene][aria-pressed="true"]')?.setAttribute('aria-pressed','false');$(`[data-scene="${name}"]`).setAttribute('aria-pressed','true');
    $('#scene-name').textContent=names[name];
    status(`${data.graph.nodes.length.toLocaleString()} nodes · ${data.graph.clusters.length} regions`,true);
    $('#graph-download').href=`assets/scenes/${name}/graph.json`;
    const select=$('#node-select');select.replaceChildren(new Option('Select in the scene or here',''));
    explorer.allNodes.forEach(n=>select.add(new Option(`${levelNames[n.level]} · ${n.name||n.id}`,`${n.level}:${n.id}`)));
    $('#node-info').textContent='Choose a node to see its class, region, and observations.';
  }catch(e){status('Scene unavailable. Select a scene to retry.',true);console.error(e);}
}
if(hero)loadScene('officepark').then(data=>{hero.setData(data);$('#hero-view').classList.add('ready');status('');}).catch(e=>{status('Could not load 3D scene. Static preview shown.');console.error(e);});
const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){changeScene(current);observer.disconnect();}},{rootMargin:'350px'});observer.observe($('#explore'));
for(const tab of document.querySelectorAll('[data-scene]'))tab.addEventListener('click',()=>changeScene(tab.dataset.scene));
for(const input of document.querySelectorAll('[data-layer]'))input.addEventListener('change',()=>{if(explorer){explorer.visible[input.dataset.layer]=input.checked;explorer.rebuild();}});
$('#edges').addEventListener('change',e=>{if(explorer){explorer.edges=e.target.checked;explorer.rebuild();}});
$('#cloud').addEventListener('change',e=>{if(explorer){explorer.cloudVisible=e.target.checked;explorer.rebuild();}});
$('#spacing').addEventListener('input',e=>{$('#spacing-value').textContent=`${e.target.value} m`;if(explorer){explorer.spacing=+e.target.value;explorer.rebuild();}});
$('#color-mode').addEventListener('change',e=>{$('#score-legend').hidden=e.target.value!=='score';if(explorer){explorer.colorMode=e.target.value;explorer.rebuild();}});
$('#reset').addEventListener('click',()=>explorer?.reset());
$('#node-select').addEventListener('change',e=>{const node=explorer?.allNodes.find(n=>`${n.level}:${n.id}`===e.target.value);if(node)explorer.selectNode(node);});
let last=0;
function frame(time){
  requestAnimationFrame(frame);const dt=Math.min((time-last)/1000,.05);last=time;if(document.hidden)return;
  const vh=innerHeight, intro=$('#intro');const max=Math.max(1,intro.offsetHeight-vh);
  const raw=THREE.MathUtils.clamp(scrollY/max,0,1);flight+=((reduced.matches||paused?0:raw)-flight)*.09;
  if(scrollY<5||reduced.matches)flight=0;
  if(hero?.data&&scrollY<intro.offsetHeight){
    if(!paused&&raw<.05)angle+=dt*.045;
    const r=hero.extent, t=THREE.MathUtils.smoothstep(flight,0,1),a=angle+t*1.4;
    const fit=hero.camera.aspect<.8?1.5:1;
    const distance=THREE.MathUtils.lerp(r*.95*fit,r*.19,t);
    hero.camera.position.set(Math.sin(a)*distance,-Math.cos(a)*distance,THREE.MathUtils.lerp(r*.75,18,t));
    // Off-center framing leaves room for the paper title while the scene fills the right side.
    const target=new THREE.Vector3(-r*.18*(1-t),0,THREE.MathUtils.lerp(22,8,t));
    hero.camera.lookAt(target);hero.render();
  }
  $('.hero-copy').style.opacity=String(1-THREE.MathUtils.smoothstep(flight,.03,.42));
  $('.hero-copy').style.visibility=flight>.45?'hidden':'visible';
  $('.hero-bottom').style.opacity=String(1-THREE.MathUtils.smoothstep(flight,.04,.3));
  if(explorer){const b=$('#explorer-view').getBoundingClientRect();if(b.bottom>0&&b.top<vh)explorer.render();}
}
requestAnimationFrame(frame);

// Manual navigation keeps readers in control of the research figures.
const slides = [...document.querySelectorAll('.path-slide')];
let pathIndex = 0;
function showPath(index) {
  pathIndex = (index + slides.length) % slides.length;
  slides.forEach((slide, i) => { slide.hidden = i !== pathIndex; });
  $('#path-select').value = String(pathIndex);
  $('#path-count').textContent = `${pathIndex + 1} / ${slides.length}`;
}
$('#path-prev').addEventListener('click', () => showPath(pathIndex - 1));
$('#path-next').addEventListener('click', () => showPath(pathIndex + 1));
$('#path-select').addEventListener('change', e => showPath(Number(e.target.value)));
$('.path-carousel').addEventListener('keydown', e => {
  if (e.target.tagName === 'SELECT') return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault(); showPath(pathIndex + (e.key === 'ArrowRight' ? 1 : -1));
  }
});
let touchStart;
$('.path-slides').addEventListener('touchstart', e => { touchStart = [e.touches[0].clientX, e.touches[0].clientY]; }, {passive:true});
$('.path-slides').addEventListener('touchend', e => {
  if (!touchStart) return;
  const dx = e.changedTouches[0].clientX - touchStart[0], dy = e.changedTouches[0].clientY - touchStart[1];
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) showPath(pathIndex + (dx < 0 ? 1 : -1));
  touchStart = null;
}, {passive:true});
