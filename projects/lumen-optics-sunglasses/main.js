import * as THREE from "three";
import { PRODUCTS, SHEETS } from "./products.js";

/* ---------- helpers ---------- */
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const lerp = (a,b,t)=>a+(b-a)*t;
const smoothstep = (t)=>{ t=clamp(t,0,1); return t*t*(3-2*t); };
const easeInOutCubic = (t)=>{ t=clamp(t,0,1); return t<0.5 ? 4*t*t*t : 1-Math.pow(-2*t+2,3)/2; };
function hash(x,y){ const s = Math.sin(x*127.1+y*311.7)*43758.5453; return s-Math.floor(s); }
function hash1(i,j){ return hash(i*12.9898, j*78.233); }

// critically damped spring a la maath easing.damp
function damp(current, target, smoothTime, dt){
  if(smoothTime<=0) return target;
  const omega = 2/smoothTime;
  const x = omega*dt;
  const exp = 1/(1+x+0.48*x*x+0.235*x*x*x);
  return target + (current-target)*exp;
}
function dampV(cur, tgt, smoothTime, dt){
  return { x: damp(cur.x, tgt.x, smoothTime, dt), y: damp(cur.y, tgt.y, smoothTime, dt) };
}

/* ---------- viewport ---------- */
let VW = window.innerWidth, VH = window.innerHeight;
function breakpoint(){ return VW<700?"phone":(VW<1100?"tablet":"desktop"); }

/* ---------- contour background (#bg) ---------- */
const bgCanvas = document.getElementById("bg");
const bgCtx = bgCanvas.getContext("2d");
function noise(x,y){
  const xi=Math.floor(x), yi=Math.floor(y), xf=x-xi, yf=y-yi;
  const u=smoothstep(xf), v=smoothstep(yf);
  const a=hash1(xi,yi), b=hash1(xi+1,yi), c=hash1(xi,yi+1), d=hash1(xi+1,yi+1);
  return lerp(lerp(a,b,u), lerp(c,d,u), v);
}
function valueNoise(x,y){
  return noise(x,y)*0.62 + noise(2.1*x+7,2.1*y+3)*0.28 + noise(4.3*x+1,4.3*y+9)*0.10;
}
function marchingSquares(ctx, w, h, cell, field, levels){
  // simple marching squares over a grid
  const cols = Math.ceil(w/cell)+1, rows = Math.ceil(h/cell)+1;
  const grid = new Float32Array(cols*rows);
  for(let j=0;j<rows;j++){
    for(let i=0;i<cols;i++){
      grid[j*cols+i] = field(i*cell, j*cell);
    }
  }
  ctx.strokeStyle = "rgba(194,200,206,.42)";
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  for(const iso of levels){
    for(let j=0;j<rows-1;j++){
      for(let i=0;i<cols-1;i++){
        const x0=i*cell, y0=j*cell;
        const a=grid[j*cols+i], b=grid[j*cols+i+1], c=grid[(j+1)*cols+i+1], d=grid[(j+1)*cols+i];
        let idx=0;
        if(a>iso) idx|=8; if(b>iso) idx|=4; if(c>iso) idx|=2; if(d>iso) idx|=1;
        if(idx===0||idx===15) continue;
        const lerpEdge=(v1,v2)=> cell*clamp((iso-v1)/((v2-v1)||1e-6),0,1);
        const top=[x0+lerpEdge(a,b), y0];
        const right=[x0+cell, y0+lerpEdge(b,c)];
        const bottom=[x0+lerpEdge(d,c), y0+cell];
        const left=[x0, y0+lerpEdge(a,d)];
        const segs=[];
        switch(idx){
          case 1: segs.push([left,bottom]); break;
          case 2: segs.push([bottom,right]); break;
          case 3: segs.push([left,right]); break;
          case 4: segs.push([top,right]); break;
          case 5: segs.push([left,top],[bottom,right]); break;
          case 6: segs.push([top,bottom]); break;
          case 7: segs.push([left,top]); break;
          case 8: segs.push([top,left]); break;
          case 9: segs.push([top,bottom]); break;
          case 10: segs.push([top,right],[left,bottom]); break;
          case 11: segs.push([top,right]); break;
          case 12: segs.push([left,right]); break;
          case 13: segs.push([bottom,right]); break;
          case 14: segs.push([left,bottom]); break;
        }
        for(const [p1,p2] of segs){
          ctx.moveTo(p1[0],p1[1]);
          ctx.lineTo(p2[0],p2[1]);
        }
      }
    }
  }
  ctx.stroke();
}
function drawContours(){
  const dpr = Math.min(window.devicePixelRatio||1, 2);
  bgCanvas.width = Math.floor(VW*dpr);
  bgCanvas.height = Math.floor(VH*dpr);
  bgCanvas.style.width = VW+"px";
  bgCanvas.style.height = VH+"px";
  bgCtx.setTransform(dpr,0,0,dpr,0,0);
  bgCtx.fillStyle = "#E4E8EC";
  bgCtx.fillRect(0,0,VW,VH);
  const levels=[];
  for(let l=0.18; l<=0.90+1e-6; l+=0.045) levels.push(l);
  const field=(px,py)=> valueNoise(px/380+3.2, py/380+1.7);
  marchingSquares(bgCtx, VW, VH, 6, field, levels);
}

/* ---------- three.js scene ---------- */
const glCanvas = document.getElementById("gl");
const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias:true, alpha:true, powerPreference:"high-performance" });
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
function sizeRenderer(){
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  renderer.setSize(VW, VH, false);
}
sizeRenderer();

const camera = new THREE.PerspectiveCamera(35, VW/VH, 0.1, 10000);
function cameraZ(){ return (VH/2)/Math.tan(THREE.MathUtils.degToRad(17.5)); }
camera.position.z = cameraZ();

const scene = new THREE.Scene();

/* ---------- textures & pool ---------- */
const textureLoader = new THREE.TextureLoader();
textureLoader.setCrossOrigin("anonymous");
let loadedCount = 0;
const baseTextures = [];
let allLoaded = false;

function loadAll(){
  return Promise.all(SHEETS.map((url,i)=> new Promise((resolve)=>{
    textureLoader.load(url, (tex)=>{
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      baseTextures[i] = tex;
      loadedCount++;
      resolve(tex);
    }, undefined, ()=>{ resolve(null); });
  })));
}

/* mesh pool */
const POOL_SIZE = 600;
const pool = [];
const planeGeo = new THREE.PlaneGeometry(1,1);
for(let i=0;i<POOL_SIZE;i++){
  const mat = new THREE.MeshBasicMaterial({ transparent:true, depthWrite:false, depthTest:false, opacity:0 });
  const mesh = new THREE.Mesh(planeGeo, mat);
  mesh.visible = false;
  mesh.renderOrder = 0;
  scene.add(mesh);
  pool.push(mesh);
}

/* ---------- state ---------- */
let visibleSet = PRODUCTS.slice();
let order = [];
let C=1, R=1;
function rebuildOrder(){
  order = visibleSet.map((p,idx)=>idx).sort((a,b)=> hash1(visibleSet[a].id,17) - hash1(visibleSet[b].id,17));
  const n = visibleSet.length;
  C = Math.max(1, Math.round(Math.sqrt(1.25*n)));
  R = Math.ceil(n/C);
}
rebuildOrder();

function cellProduct(i,j){
  const n = visibleSet.length;
  if(n===0) return null;
  const jj = ((j%R)+R)%R;
  const ii = ((i%C)+C)%C;
  const idx = (jj*C+ii)%n;
  return visibleSet[order[idx]];
}

let filters = { round:false, aviator:false, under150:false };
let material = "all"; // all | acetate | metal
function applyFilters(){
  let set = PRODUCTS.filter(p=>{
    if(filters.round && !p.round) return false;
    if(filters.aviator && !p.aviator) return false;
    if(filters.under150 && !p.under150) return false;
    if(material==="acetate" && !p.acetate) return false;
    if(material==="metal" && !p.metal) return false;
    return true;
  });
  if(set.length===0){
    material="all";
    set = PRODUCTS.filter(p=>{
      if(filters.round && !p.round) return false;
      if(filters.aviator && !p.aviator) return false;
      if(filters.under150 && !p.under150) return false;
      return true;
    });
  }
  if(set.length===0) return false; // ignore click
  visibleSet = set;
  rebuildOrder();
  return true;
}

/* ---------- interaction / layout state ---------- */
let pan = {x:0,y:0}, panTarget = {x:0,y:0};
let zoom=0, zoomTarget=0;
let focusV=0, focusTarget=0;
let flat=0, flatTarget=0;
let homeVis=1;
let intro=0, introTarget=0;
let cursorPresence=0, cursorPresenceTarget=0;
let cursorScreen = {x:VW/2,y:VH/2};
let cursorDamped = {x:VW/2,y:VH/2};
let pointerOnPage=false, isDragging=false;
let focusCell = null; // {i,j}
let hoveredCell = null;
let freeMode=false; // state 2 (grid parked)
let dragStart=null, dragPanStart=null, lastDragPos=null, lastDragTime=0, dragVel={x:0,y:0};
let changeAnim = null; // {phase:'out'|'in', t, fromSet...}
let lastTime = performance.now();

/* lens geometry constants recompute on resize */
let Rs=0, cy=0, s0=0;
function computeLensConsts(){
  const bp = breakpoint();
  if(bp==="phone"){
    Rs = Math.min(VW*0.44, VH*0.30);
  } else {
    Rs = Math.min(VW*0.36, VH*0.37);
  }
  cy = -0.02*VH;
  s0 = 0.30*Rs;
}
computeLensConsts();

function gridSpacing(){
  const bp = breakpoint();
  let sp;
  if(bp==="desktop") sp = VW/4.6;
  else if(bp==="tablet") sp = VW/3.5;
  else sp = VW/2.35;
  const rowSp = Math.max(0.29*VH, 0.62*sp);
  const slotW = 0.78*sp;
  return {sp, rowSp, slotW};
}

/* ---------- Lenis ---------- */
const lenis = new Lenis({ lerp:0.085, smoothWheel:true, syncTouch:false });

/* ---------- magnifier ---------- */
function magnifierParams(){
  const g = gridSpacing();
  const R0 = lerp(1.25*s0, 0.55*g.sp, zoom);
  const amp = lerp(0.55, 0.16, zoom);
  return {R0, amp};
}

/* ---------- per-frame layout compute ---------- */
const tmp = new THREE.Vector3();
function layoutSphere(u,v){
  const ax = u*s0, ay = v*s0*0.72;
  const d = Math.hypot(ax,ay);
  const theta = d/Rs;
  if(theta>1.62) return null;
  const s = d<1e-6 ? 1 : Math.sin(theta)/theta;
  const sx = ax*s, sy = cy - ay*s;
  const k = Math.max(0, Math.cos(theta))/ (s||1e-6);
  const ux = d<1e-6?0:ax/d, uy = d<1e-6?0:ay/d;
  const width = 0.86*s0*s*(1-(1-k)*ux*ux);
  const heightFactor = s*(1-(1-k)*uy*uy);
  const opacity = clamp((1.5-theta)/0.32, 0, 1);
  const z = Math.cos(Math.min(theta,1.57))*Rs;
  return { x:sx, y:sy, width, heightFactor, opacity, z, theta };
}
function layoutGrid(i,j){
  const g = gridSpacing();
  const x = i*g.sp;
  const y = -j*g.rowSp + 0.02*VH;
  return { x, y, width: g.slotW, heightFactor:1, opacity:1, z:0 };
}
function layoutFocusCentered(){
  const bp=breakpoint();
  let fw;
  if(bp==="desktop") fw = Math.min(0.27*VW, 420);
  else if(bp==="tablet") fw = 0.45*VW;
  else fw = Math.min(0.78*VW, 360);
  return { x:0, y:0.05*VH, fwBase: fw };
}

/* ---------- UI refs ---------- */
const pill = document.getElementById("pill");
const plusBtn = document.getElementById("plusBtn");
const minusBtn = document.getElementById("minus");
const shadowEl = document.getElementById("shadow");
const focusEl = document.getElementById("focus");
const focusName = focusEl.querySelector(".name");
const focusRow = focusEl.querySelector(".row");
const focusPrice = focusEl.querySelector(".price");
const focusBuy = focusEl.querySelector(".buy");
const closeBtn = document.getElementById("close");
const hoverTag = document.getElementById("hoverTag");
const hoverTagN = hoverTag.querySelector(".n");
const hoverTagP = hoverTag.querySelector(".p");

/* ---------- filter UI handlers ---------- */
pill.querySelectorAll(".toggle").forEach(btn=>{
  btn.addEventListener("click", ()=>{
    const key = btn.dataset.f;
    filters[key] = !filters[key];
    const ok = applyFilters();
    if(!ok){ filters[key] = !filters[key]; return; }
    btn.classList.toggle("active", filters[key]);
    triggerChangeAnim();
  });
});
pill.querySelectorAll(".seg-btn").forEach(btn=>{
  btn.addEventListener("click", ()=>{
    const prevMat = material;
    material = btn.dataset.m;
    const ok = applyFilters();
    if(!ok){ material = prevMat; return; }
    pill.querySelectorAll(".seg-btn").forEach(b=>b.classList.toggle("active", b.dataset.m===material));
    triggerChangeAnim();
  });
});
plusBtn.addEventListener("click", ()=>{
  flatTarget = flatTarget>0.5?0:1;
  plusBtn.classList.toggle("on", flatTarget>0.5);
});

function triggerChangeAnim(){
  changeAnim = { phase:"out", t:0 };
}

/* ---------- navigation: scroll sections ---------- */
function scrollToSection(n, duration){
  lenis.start();
  lenis.scrollTo(n*VH, { duration, easing:(t)=>easeInOutCubic(t), force:true });
}
minusBtn.addEventListener("click", ()=>{ scrollToSection(0, 0.9); });
closeBtn.addEventListener("click", ()=>{ exitFocus(); });
window.addEventListener("keydown",(e)=>{
  if(e.key==="Escape"){
    if(focusTarget>0.5) exitFocus();
    else if(zoomTarget>0.5) scrollToSection(0,0.9);
  }
  if(freeMode){
    const step=1;
    if(e.key==="ArrowLeft") panTarget.x -= step;
    if(e.key==="ArrowRight") panTarget.x += step;
    if(e.key==="ArrowUp") panTarget.y -= step;
    if(e.key==="ArrowDown") panTarget.y += step;
  }
});
function exitFocus(){
  focusTarget = 0;
  scrollToSection(1, 0.7);
}

/* ---------- scroll handling ---------- */
let idleTimer=null;
lenis.on("scroll", ({scroll})=>{
  const s = scroll/VH;
  zoomTarget = clamp(s,0,1);
  focusTarget = clamp(s-1,0,1);
  freeMode = s>=0.999 && focusTarget<0.001;
  glCanvas.classList.toggle("free", freeMode);
  if(freeMode) lenis.stop(); else { /* keep running otherwise */ }
  clearTimeout(idleTimer);
  idleTimer = setTimeout(()=>{
    if(!freeMode){
      const nearest = Math.round(s);
      scrollToSection(nearest, 0.55);
    }
  }, 220);
});
function rafLoop(t){
  lenis.raf(t);
  requestAnimationFrame(rafLoop);
}
requestAnimationFrame(rafLoop);

/* ---------- free-canvas panning (grid parked) ---------- */
glCanvas.addEventListener("wheel",(e)=>{
  if(!freeMode) return;
  e.preventDefault();
  if(e.ctrlKey && e.deltaY>4){ scrollToSection(0,0.9); return; }
  const g = gridSpacing();
  let dx=e.deltaX, dy=e.deltaY;
  if(e.deltaMode===1){ dx*=32; dy*=32; } else if(e.deltaMode===2){ dx*=VH; dy*=VH; }
  if(e.shiftKey && dx===0){ dx = dy; dy = 0; }
  panTarget.x -= dx/g.sp;
  panTarget.y -= dy/g.rowSp;
}, {passive:false});

glCanvas.addEventListener("pointerdown",(e)=>{
  isDragging = true;
  dragStart = {x:e.clientX, y:e.clientY};
  dragPanStart = {x: freeMode?pan.x:0, y: freeMode?pan.y:0};
  lastDragPos = {x:e.clientX, y:e.clientY};
  lastDragTime = performance.now();
  dragVel = {x:0,y:0};
  glCanvas.classList.add("drag");
  glCanvas.setPointerCapture(e.pointerId);
});
glCanvas.addEventListener("pointermove",(e)=>{
  cursorScreen = {x:e.clientX, y:e.clientY};
  pointerOnPage = true;
  if(isDragging){
    const now = performance.now();
    const dtms = Math.max(1, now-lastDragTime);
    if(freeMode){
      const g = gridSpacing();
      const dx = e.clientX-dragStart.x, dy=e.clientY-dragStart.y;
      panTarget.x = dragPanStart.x + dx/g.sp;
      panTarget.y = dragPanStart.y - dy/g.rowSp; // screen y down = world y? keep consistent
      pan.x = panTarget.x; pan.y = panTarget.y;
    } else if(zoom<0.05 && focusTarget<0.05){
      // drag on sphere turns it
      const dx = e.clientX-lastDragPos.x, dy=e.clientY-lastDragPos.y;
      panTarget.x += dx/s0;
      panTarget.y += dy/(0.72*s0);
      pan.x = panTarget.x; pan.y = panTarget.y;
    }
    dragVel.x = (e.clientX-lastDragPos.x)/dtms*1000;
    dragVel.y = (e.clientY-lastDragPos.y)/dtms*1000;
    lastDragPos = {x:e.clientX, y:e.clientY};
    lastDragTime = now;
  }
});
window.addEventListener("pointerup",(e)=>{
  if(isDragging){
    isDragging=false;
    glCanvas.classList.remove("drag");
    if(freeMode){
      const g = gridSpacing();
      const vx = clamp(dragVel.x,-2400,2400), vy = clamp(dragVel.y,-2400,2400);
      panTarget.x += (vx*0.22)/g.sp/60;
      panTarget.y -= (vy*0.22)/g.rowSp/60;
    }
  }
});
glCanvas.addEventListener("pointerleave", ()=>{ pointerOnPage=false; });
glCanvas.addEventListener("pointerenter", ()=>{ pointerOnPage=true; });

glCanvas.addEventListener("click",(e)=>{
  if(isDragging) return;
  if(hoveredCell){
    focusCell = hoveredCell;
    scrollToSection(2, zoom<0.5 ? 1.05 : 0.7);
  } else if(zoomTarget>0.9 && focusTarget<0.05){
    // empty space in grid: nothing
  } else if(focusTarget>0.5){
    exitFocus();
  }
});

/* ---------- resize ---------- */
function onResize(){
  VW = window.innerWidth; VH = window.innerHeight;
  camera.aspect = VW/VH;
  camera.position.z = cameraZ();
  camera.updateProjectionMatrix();
  sizeRenderer();
  computeLensConsts();
  drawContours();
}
window.addEventListener("resize", onResize);

/* ---------- raycasting for hover using screen-space math (cheaper than three raycaster since all planes face camera) ---------- */
const activeSlots = []; // filled each frame: {screenX,screenY,screenW,screenH,product,i,j}

function screenToWorld(px,py){
  // orthographic-ish mapping: world x/y equal to centered pixel offsets (camera z picked so 1 unit = 1 px at z=0)
  return { x: px - VW/2, y: VH/2 - py };
}

function findHover(){
  if(isDragging) return null;
  const w = screenToWorld(cursorScreen.x, cursorScreen.y);
  let best=null, bestZ=-Infinity;
  for(const slot of activeSlots){
    const hw = slot.width/2, hh = slot.height/2;
    if(Math.abs(w.x-slot.x)<=hw && Math.abs(w.y-slot.y)<=hh){
      if(slot.z>bestZ){ bestZ=slot.z; best=slot; }
    }
  }
  return best;
}

/* ---------- main update ---------- */
function update(dt){
  const now = performance.now();

  // intro fade
  introTarget = allLoaded ? 1 : 0;
  intro = damp(intro, introTarget, 0.45, dt);

  cursorPresenceTarget = (pointerOnPage && !isDragging && focusTarget<0.5) ? 1 : 0;
  cursorPresence = damp(cursorPresence, cursorPresenceTarget, 0.25, dt);
  cursorDamped = dampV(cursorDamped, cursorScreen, 0.10, dt);

  zoom = damp(zoom, zoomTarget, 0.16, dt);
  focusV = damp(focusV, focusTarget, 0.16, dt);
  flat = damp(flat, flatTarget, 0.30, dt);
  homeVis = damp(homeVis, clamp(1-zoom-focusV,0,1), 0.16, dt);

  // idle turn + rim turn (sphere only)
  if(zoomTarget<0.05){
    const idleAdd = dt*0.06*(1-cursorPresence);
    panTarget.x += idleAdd; // slow turn
    // rim turning
    const w = screenToWorld(cursorScreen.x, cursorScreen.y);
    const mx = (w.x)/Rs, my=(w.y-cy)/Rs; // approximate lens-centered
    const rr = Math.hypot(mx,my);
    const ww = smoothstep((rr-0.85)/0.3) * clamp((1.45-rr)/0.25,0,1);
    if(pointerOnPage && !isDragging){
      const hoverTargetOffsetX = -mx*2.4*ww;
      const hoverTargetOffsetY = -my*2.4*ww;
      panTarget.x += hoverTargetOffsetX*dt*0; // offset applied via damped pan below
      pan.x = damp(pan.x, panTarget.x - hoverTargetOffsetX*0, 0.55, dt);
    }
  }
  if(!freeMode || zoomTarget<0.05){
    if(zoomTarget<0.05 && !isDragging){
      pan = dampV(pan, panTarget, 0.55, dt);
    } else if(freeMode) {
      pan = dampV(pan, panTarget, 0.28, dt);
    } else {
      pan.x = damp(pan.x, panTarget.x, 0.3, dt);
      pan.y = damp(pan.y, panTarget.y, 0.3, dt);
    }
  }

  // change animation phase handling
  let changeOutT=0, changeFade=1, changeOffsetMul=0;
  if(changeAnim){
    changeAnim.t += dt;
    if(changeAnim.phase==="out"){
      const t = clamp(changeAnim.t/0.45,0,1);
      changeOutT = easeInOutCubic(t);
      changeFade = 1-smoothstep(1.1*t);
      changeOffsetMul = changeOutT;
      if(t>=1){
        changeAnim = { phase:"in", t:0 };
      }
    } else if(changeAnim.phase==="in"){
      const t = clamp(changeAnim.t/0.4,0,1);
      changeFade = smoothstep(t);
      if(t>=1) changeAnim = null;
    }
  }

  const g = gridSpacing();
  const mag = magnifierParams();
  activeSlots.length = 0;

  // determine visible cell range
  const centerI = Math.round(pan.x), centerJ = Math.round(pan.y);
  const spanI = zoomTarget<0.5 ? 14 : Math.ceil(VW/g.sp)+3;
  const spanJ = zoomTarget<0.5 ? 10 : Math.ceil(VH/g.rowSp)+3;

  let poolIdx=0;
  const drawList = [];

  for(let jj=-spanJ; jj<=spanJ; jj++){
    for(let ii=-spanI; ii<=spanI; ii++){
      const i = centerI+ii, j = centerJ+jj;
      const product = cellProduct(i,j);
      if(!product) continue;

      const u = i-pan.x, v = j-pan.y;
      const sphereL = layoutSphere(u,v);
      if(!sphereL && zoomTarget<0.999 && zoom<0.999) {
        if(zoom<0.02) continue;
      }
      const gridL = layoutGrid(u, v);

      let x,y,width,heightFactor,opacity,z;
      if(sphereL){
        x = lerp(sphereL.x, gridL.x, easeInOutCubic(zoom));
        y = lerp(sphereL.y, gridL.y, easeInOutCubic(zoom));
        width = lerp(sphereL.width, gridL.width, easeInOutCubic(zoom));
        heightFactor = lerp(sphereL.heightFactor, gridL.heightFactor, easeInOutCubic(zoom));
        opacity = lerp(sphereL.opacity, gridL.opacity, easeInOutCubic(zoom));
        z = lerp(sphereL.z, gridL.z||0, easeInOutCubic(zoom));
      } else {
        x = gridL.x; y = gridL.y; width = gridL.width; heightFactor = gridL.heightFactor;
        opacity = gridL.opacity * zoom; z = 0;
      }

      // flat layout override
      if(flat>0.01){
        const fs = Math.min(0.2*Rs, 0.84*VW/11);
        const cols = C, rows=R;
        const totalW = cols*1.22*fs, totalH = rows*0.7*fs;
        const bi = ((i%C)+C)%C, bj = ((j%R)+R)%R;
        const onlyTile = (Math.floor(i/C)===0 && Math.floor(j/R)===0);
        const flatX = (bi - (cols-1)/2)*1.22*fs;
        const flatY = (bj - (rows-1)/2)*0.7*fs + cy;
        if(onlyTile){
          x = lerp(x, flatX, flat);
          y = lerp(y, flatY, flat);
          width = lerp(width, fs, flat);
          heightFactor = lerp(heightFactor, 1, flat);
        } else {
          opacity *= (1-flat);
        }
      }

      // change anim outward scatter
      if(changeAnim){
        const hh = hash1(i,j);
        const dirx = (i-centerI)||1, diry=(j-centerJ)||0.0001;
        const dlen = Math.hypot(dirx,diry)||1;
        const dist = Rs*(0.35+0.45*hh);
        x += (dirx/dlen)*dist*changeOutT;
        y += (diry/dlen)*dist*changeOutT;
        opacity *= changeFade;
      }

      // magnifier
      const w = screenToWorld(cursorDamped.x, cursorDamped.y);
      const r = Math.hypot(x-w.x, y-w.y);
      const gAmt = Math.exp(-(r/mag.R0)*(r/mag.R0))*cursorPresence;
      const growWidth = width*(1+mag.amp*gAmt);
      const moveMul = mag.amp*gAmt*0.55;
      const mx2 = x - w.x, my2 = y - w.y;
      const mdist = Math.hypot(mx2,my2)||1;
      const fx = x + (mx2/mdist)*mag.amp*gAmt*0.55*mdist*0; // keep simple: move outward proportional
      let fx2 = x + mx2*moveMul;
      let fy2 = y + my2*moveMul;

      const aspect = product.h/product.w;
      const planeW = growWidth;
      const planeH = planeW*aspect*heightFactor;

      // focus override
      const isFocused = focusCell && i===focusCell.i && j===focusCell.j;
      const fc = layoutFocusCentered();
      if(focusTarget>0.001 || focusV>0.001){
        if(isFocused){
          const fw = fc.fwBase*(product.w/850);
          fx2 = lerp(fx2, fc.x, easeInOutCubic(focusV));
          fy2 = lerp(fy2, fc.y, easeInOutCubic(focusV));
          const finalW = lerp(planeW, fw, easeInOutCubic(focusV));
          const finalH = finalW*aspect;
          opacity = lerp(opacity, 1, easeInOutCubic(focusV));
          drawList.push({x:fx2,y:fy2,width:finalW,height:finalH,opacity,z:100000,product,i,j,focused:true});
          continue;
        } else {
          // dim others, hide ones under the focused pair's screen slot
          const dimmed = lerp(opacity, opacity*0.25, easeInOutCubic(focusV));
          if(focusCell){
            const ffw = fc.fwBase*(product.w/850);
            if(Math.abs(fx2-fc.x) < 0.75*ffw && Math.abs(fy2-fc.y) < 0.9*ffw*aspect){
              opacity = lerp(dimmed, 0, easeInOutCubic(focusV));
            } else {
              opacity = dimmed;
            }
          }
        }
      }

      if(opacity<0.003) continue;
      const zOrder = isFocused?100000: Math.round(10*z)+Math.round(5000*gAmt);
      drawList.push({x:fx2,y:fy2,width:planeW,height:planeW*aspect*heightFactor,opacity, z:zOrder, product, i, j, focused:false});
      activeSlots.push({x:fx2,y:fy2,width:planeW,height:planeW*aspect*heightFactor,z:zOrder,product,i,j});
    }
  }

  drawList.sort((a,b)=>a.z-b.z);
  const n = Math.min(drawList.length, POOL_SIZE);
  for(let k=0;k<n;k++){
    const d = drawList[k];
    const mesh = pool[k];
    mesh.visible = true;
    mesh.position.set(d.x, d.y, 0);
    mesh.scale.set(d.width, d.height, 1);
    mesh.renderOrder = d.z;
    mesh.material.opacity = clamp(d.opacity,0,1) * intro;
    const tex = mesh.userData.tex;
    if(mesh.userData.productId !== d.product.id){
      const base = baseTextures[d.product.sheet];
      if(base){
        const clone = base.clone();
        clone.needsUpdate = true;
        clone.repeat.set(d.product.w/3840, d.product.h/2160);
        clone.offset.set(d.product.x/3840, 1-(d.product.y+d.product.h)/2160);
        clone.colorSpace = THREE.SRGBColorSpace;
        mesh.material.map = clone;
        mesh.material.needsUpdate = true;
        mesh.userData.productId = d.product.id;
      }
    }
  }
  for(let k=n;k<POOL_SIZE;k++){ pool[k].visible=false; }

  // hover
  hoveredCell = (zoomTarget>0.9 ? findHover() : (zoomTarget<0.1 ? findHover() : null));
  updateDOM();
}

function updateDOM(){
  // pill
  pill.style.opacity = homeVis;
  pill.style.transform = `translateY(${(1-homeVis)*8}px)`;
  pill.style.pointerEvents = homeVis>0.5 ? "auto":"none";

  // shadow
  const shadowW = 1.5*Rs, shadowH = 60;
  shadowEl.style.width = shadowW+"px";
  shadowEl.style.height = shadowH+"px";
  shadowEl.style.left = (VW/2 - shadowW/2)+"px";
  shadowEl.style.top = (VH/2 - cy + 1.02*Rs)+"px";
  shadowEl.style.opacity = homeVis*(1-flat)*0.9;

  // minus button
  const minusOp = clamp((zoom-0.7)/0.3,0,1) * clamp(1-3*focusV,0,1);
  minusBtn.style.opacity = minusOp;
  minusBtn.style.pointerEvents = minusOp>0.5?"auto":"none";

  // hover tag
  if(hoveredCell && zoomTarget>0.9 && focusTarget<0.05 && !isDragging){
    hoverTagN.textContent = hoveredCell.product.name;
    hoverTagP.textContent = "$"+hoveredCell.product.price;
    hoverTag.style.left = hoveredCell.x + VW/2 + "px";
    hoverTag.style.top = (VH/2 - hoveredCell.y + hoveredCell.height/2 + 10) + "px";
    hoverTag.style.opacity = 1;
  } else {
    hoverTag.style.opacity = 0;
  }
  glCanvas.classList.toggle("hot", !!hoveredCell && !isDragging);

  // focus overlay
  const focusOpacity = clamp((focusV-0.55)/0.45,0,1);
  focusName.style.opacity = focusOpacity;
  focusRow.style.opacity = focusOpacity;
  const riseY = (1-focusOpacity)*8;
  if(focusCell){
    const product = cellProduct(focusCell.i, focusCell.j);
    if(product){
      focusName.textContent = product.name;
      focusPrice.textContent = "$"+product.price;
    }
    const fc = layoutFocusCentered();
    const fw = fc.fwBase*((product?product.w:850)/850);
    const aspect = product ? product.h/product.w : 0.4;
    const bottomEdge = VH/2 - fc.y + (fw*aspect)/2;
    focusName.style.top = (bottomEdge + 26 - riseY) + "px";
    focusRow.style.top = (bottomEdge + 62 - riseY) + "px";
    closeBtn.style.left = (VW/2 + fc.x + fw/2 - 6) + "px";
    closeBtn.style.top = (bottomEdge - (fw*aspect) - 34) + "px";
  }
  closeBtn.style.opacity = focusOpacity;
  closeBtn.style.pointerEvents = focusOpacity>0.5?"auto":"none";

  plusBtn.classList.toggle("on", flatTarget>0.5);
}

focusBuy.addEventListener("click", ()=>{ /* no backend; purely visual */ });

/* ---------- boot ---------- */
function loop(){
  const now = performance.now();
  const dt = Math.min(0.05, (now-lastTime)/1000);
  lastTime = now;
  update(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

onResize();
loadAll().then(()=>{ allLoaded = true; });
requestAnimationFrame(loop);
