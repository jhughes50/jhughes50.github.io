const NS = 'http://www.w3.org/2000/svg';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
function svg(tag, attributes = {}, text) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}
const diagram = document.querySelector('#system-diagram');
const lines = svg('g', {class:'diagram-connections'});
const boxes = svg('g');
diagram.append(lines, boxes);
function label(parent, x, y, text, cls='diagram-label', anchor='middle') {
  const el = svg('text', {x,y,class:cls,'text-anchor':anchor},text); parent.append(el); return el;
}
function box(x,y,w,h,title,subtitle,stage='tracking',input=false) {
  const g=svg('g',{class:input?'input-box':'process-box','data-stage':stage});
  g.append(svg('rect',{x,y,width:w,height:h,rx:10}));
  const parts=title.split('|');
  parts.forEach((part,i)=>label(g,x+w/2,y+h/2+(i-(parts.length-1)/2)*22-(subtitle?8:0)+5,part));
  if(subtitle)label(g,x+w/2,y+h-14,subtitle,'diagram-small');
  boxes.append(g);
}
function wire(d,stage='tracking'){
  lines.append(svg('path',{d,class:'wire'}));
  if(stage) lines.append(svg('path',{d,class:'signal','data-stage':stage}));
}
label(boxes,106,36,'INPUTS','diagram-heading');
label(boxes,520,36,'SCENIC','diagram-heading');
label(boxes,1005,36,'OUTPUTS','diagram-heading');
box(25,74,162,54,'GPS','','gps',true);box(25,144,162,54,'IMU','','imu',true);box(25,214,162,54,'RGB camera','','camera',true);
box(25,385,162,80,'Task-relevant|classes','Objects','config',true);box(25,489,162,80,'Traversable|classes','Places','config',true);
box(274,93,215,92,'Feature extraction|& matching','','tracking');
box(567,93,215,92,'Visual-inertial|odometry','GPS-aided','visual_odometry');
box(274,279,215,92,'Mask projection','','mask_projection');
box(567,279,215,92,'Discretization,|Localization &|Traversability','','node');
box(274,465,215,92,'Segmentation','','segmentation');
box(567,465,215,92,'Graph stitching|& clustering','','scene_graph');
wire('M187 101 H220 V62 H675 V93','gps');wire('M187 171 H236 V77 H655 V93','imu');
wire('M187 241 H250 V139 H274','camera');wire('M250 241 V511 H274','segmentation');
wire('M187 425 H220 V493 H274',null);wire('M187 529 H274',null);
wire('M489 139 H567','tracking');wire('M381 465 V371','segmentation');wire('M381 185 V279','tracking');
wire('M489 325 H567','mask_projection');wire('M674 185 V279','visual_odometry');wire('M674 371 V465','node');
wire('M782 139 H863','visual_odometry');wire('M782 325 H863','node');wire('M782 511 H863','scene_graph');
label(boxes,705,234,'Poses & landmarks','diagram-small','start');
label(boxes,397,422,'Masks','diagram-small','start');
label(boxes,690,423,'Local nodes','diagram-small','start');
// Output sketches illustrate the representation, rather than measured motion.
const output=svg('g');diagram.append(output);
const cameraPath=[[880,143],[925,126],[970,135],[1015,111],[1060,121],[1105,99]];
output.append(svg('polyline',{points:cameraPath.map(p=>p.join(',')).join(' '),class:'output-link'}));
cameraPath.forEach(([x,y],i)=>output.append(svg('path',{d:`M${x-7} ${y+7} L${x} ${y-9} L${x+7} ${y+7} Z`,class:'camera-glyph'})));
label(output,995,190,'Odometry','diagram-small');
const places=[];
for(let row=0;row<3;row++)for(let col=0;col<5;col++)places.push([880+col*53,280+row*35]);
places.forEach(([x,y],i)=>{if(i%5<4)output.append(svg('path',{d:`M${x} ${y}h53`,class:'output-link'}));if(i<10)output.append(svg('path',{d:`M${x} ${y}v35`,class:'output-link'}));});
places.forEach(([x,y],i)=>output.append(svg('circle',{cx:x,cy:y,r:4,class:i>=5&&i<10?'place-node':'local-node'})));
label(output,995,390,'Local nodes','diagram-small');
const graphNodes=[[990,437],[919,480],[1061,480],[880,532],[935,532],[1018,532],[1090,532],[905,568],[1055,568]];
[[0,1],[0,2],[1,3],[1,4],[2,5],[2,6],[3,7],[4,7],[5,8],[6,8],[4,5]].forEach(([a,b])=>output.append(svg('path',{d:`M${graphNodes[a]} L${graphNodes[b]}`,class:'output-link'})));
graphNodes.forEach(([x,y],i)=>output.append(svg('circle',{cx:x,cy:y,r:i<3?6:4,class:i===0?'map-node':i<3?'region-node':i<7?'local-node':'object-node'})));
label(output,995,604,'Scene graph','diagram-small');
let paused=reduced.matches;
let diagramVisible=false;
function syncDiagram(){diagram.classList.toggle('animation-paused',paused||!diagramVisible);const b=document.querySelector('#system-motion');b.textContent=paused?'Play animation':'Pause animation';b.setAttribute('aria-pressed',String(paused));}
document.querySelector('#system-motion').addEventListener('click',()=>{paused=!paused;syncDiagram();});
new IntersectionObserver(entries=>{diagramVisible=entries[0].isIntersecting;syncDiagram();}).observe(diagram);
reduced.addEventListener('change',()=>{paused=reduced.matches;syncDiagram();});syncDiagram();

const stages=[['tracking','Tracking'],['segmentation','Segmentation'],['mask_projection','Projection'],['node','Node'],['visual_odometry','GVIO'],['bundle_adjustment','Bundle adj.'],['scene_graph','Scene graph']];
const chart=document.querySelector('#runtime-chart');
const detail=document.querySelector('#runtime-detail');
const hidden=new Set();let animations=[];
async function runtime(){
  const response=await fetch('assets/data/runtime.json');if(!response.ok)throw new Error('Runtime data unavailable');
  const series=await response.json();
  function setSystemRates() {
    const selected = series.find(s => s.name === 'Thor');
    // Sensor timing is illustrative: only the camera's 10 Hz is specified in
    // the paper. IMU is represented as high-rate; GPS as low-rate fixes.
    // Eightfold slow motion makes processor update-rate differences legible.
    const rates = {...selected.rates, camera:10, imu:100, gps:1};
    diagram.querySelectorAll('[data-stage]').forEach(el => {
      const stage = el.dataset.stage, hz = rates[stage];
      if (!hz) return;
      const period = 8 / hz;
      // Keep high-rate IMU packets distinct rather than drawing a solid line.
      const spacing = Math.max(8, 24 * period);
      el.style.setProperty('--period', `${period}s`);
      el.style.setProperty('--packet-spacing', spacing);
      el.style.setProperty('--flow-period', `${spacing / 24}s`);
      el.style.setProperty('--flow-distance', `${-spacing}`);
      el.style.setProperty('--phase', '0s');
      el.setAttribute('data-rate-hz', hz);
    });
  }
  setSystemRates();

  const baseline=397, top=48, scale=(baseline-top)/10;
  const grid=svg('g');chart.append(grid);
  [0,2.5,5,7.5,10].forEach(value=>{const y=baseline-value*scale;grid.append(svg('line',{x1:60,y1:y,x2:1140,y2:y,class:'chart-grid'}));label(grid,46,y+5,String(value),'axis-label','end');});
  const bars=[];
  stages.forEach(([key,name],stageIndex)=>{
    const left=85+stageIndex*151;
    label(chart,left+49,434,name,'axis-label');
    series.forEach((s,seriesIndex)=>{
      const value=s.rates[key],height=value*scale,x=left+seriesIndex*25;
      const group=svg('g',{'data-series':s.name,class:'chart-series'});
      const bar=svg('rect',{x,y:baseline-height,width:19,height,rx:3,fill:s.color,tabindex:0,role:'button','aria-label':`${s.name}, ${name}: ${value.toFixed(3)} Hz`,class:'runtime-bar',style:`transform-origin:${x}px ${baseline}px`});
      bar.append(svg('title',{},`${s.name} · ${name}: ${value.toFixed(3)} Hz`));
      const show=()=>{detail.textContent=`${name} · ${s.name} · ${value.toFixed(3)} Hz`;};
      bar.addEventListener('pointerenter',show);bar.addEventListener('focus',show);bar.addEventListener('click',show);
      bar.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();show();}});
      group.append(bar);chart.append(group);bars.push({bar,stageIndex,seriesIndex});
    });
  });
  series.forEach(s=>{
    const button=document.createElement('button');button.className='series-toggle';button.setAttribute('aria-pressed','true');button.style.setProperty('--series-color',s.color);button.textContent=s.name;
    button.addEventListener('click',()=>{if(hidden.has(s.name))hidden.delete(s.name);else hidden.add(s.name);button.setAttribute('aria-pressed',String(!hidden.has(s.name)));chart.querySelectorAll(`[data-series="${s.name}"]`).forEach(g=>{g.style.display=hidden.has(s.name)?'none':'';});detail.textContent=hidden.size===series.length?'All hardware series hidden. Select a legend item to show it.':'Select a bar to inspect its update rate.';});
    document.querySelector('#runtime-legend').append(button);
  });
  const table=document.querySelector('#runtime-table');
  const head=document.createElement('thead'),headrow=document.createElement('tr');
  ['Stage',...series.map(s=>s.name)].forEach(name=>{const th=document.createElement('th');th.scope='col';th.textContent=name;headrow.append(th);});head.append(headrow);table.append(head);
  const body=document.createElement('tbody');
  stages.forEach(([key,name])=>{const row=document.createElement('tr');const th=document.createElement('th');th.scope='row';th.textContent=name;row.append(th);series.forEach(s=>{const td=document.createElement('td');td.textContent=s.rates[key].toFixed(3);row.append(td);});body.append(row);});table.append(body);
  function replay(){animations.forEach(a=>a.cancel());animations=[];if(reduced.matches)return;bars.forEach(({bar,stageIndex,seriesIndex})=>animations.push(bar.animate([{transform:'scaleY(0)'},{transform:'scaleY(1)'}],{duration:850,delay:stageIndex*85+seriesIndex*40,easing:'cubic-bezier(.2,.7,.25,1)',fill:'backwards'})));}
  document.querySelector('#runtime-replay').addEventListener('click',replay);
  reduced.addEventListener('change',()=>{if(reduced.matches){animations.forEach(a=>a.cancel());animations=[];}});
  const observer=new IntersectionObserver(entries=>{if(entries[0].isIntersecting){replay();observer.disconnect();}},{threshold:.25});observer.observe(chart);
}
runtime().catch(e=>{detail.textContent='Could not load runtime measurements. Reload to retry.';console.error(e);});
