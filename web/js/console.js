// Reference-drawn HVAC fascia and molded centre-console controls.
// Dimensions are metres in the donor rig; artwork uses a 1000 x 530 design grid.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FONT } from './instrument-face.js';

const INK = '#d4d2bd';
const texture = (w, h, draw) => {
  const c = document.createElement('canvas'); c.width=w; c.height=h;
  draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; t.anisotropy=8;
  return t;
};
function label(c, text, x, y, size=17, align='center') {
  c.fillStyle=INK; c.font=`500 ${size}px ${FONT}`; c.textAlign=align; c.textBaseline='middle'; c.fillText(text,x,y);
}
function line(c, points, width=2) {
  c.lineWidth=width; c.beginPath(); points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y)); c.stroke();
}
function icon(c, name, x, y, size=24, color=INK) {
  c.save(); c.translate(x,y); c.scale(size/32,size/32); c.strokeStyle=color; c.fillStyle=color; c.lineJoin='round'; c.lineCap='round'; c.lineWidth=2;
  if(name==='hazard') {
    for(const r of [16,10]) { c.beginPath(); c.moveTo(0,-r); c.lineTo(r*.9,r*.7); c.lineTo(-r*.9,r*.7); c.closePath(); c.stroke(); }
  } else if(name==='headlamp') {
    c.beginPath(); c.moveTo(-3,-11); c.bezierCurveTo(18,-13,18,13,-3,11); c.closePath(); c.stroke();
    for(let y=-10;y<=10;y+=5)line(c,[[-15,y],[-7,y]]);
  } else if(name==='snow') {
    for(let i=0;i<6;i++) {c.rotate(Math.PI/3);line(c,[[0,0],[0,-13]],3);line(c,[[-4,-8],[0,-5],[4,-8]],2);}
  } else if(name==='defrost'||name==='rearDefrost') {
    line(c,name==='defrost'?[[-14,10],[-17,-10],[0,-14],[17,-10],[14,10],[-14,10]]:[[-16,11],[-16,-12],[16,-12],[16,11],[-16,11]]);
    for(const x of [-8,0,8]) {line(c,[[x,7],[x,-6]]);line(c,[[x-3,-2],[x,-6],[x+3,-2]]);}
  } else if(name==='window') {
    line(c,[[-13,9],[-12,-10],[12,-10],[13,9],[-13,9]]);
    line(c,[[-8,4],[8,4]]); line(c,[[0,-5],[0,1]]);line(c,[[-3,-2],[0,-5],[3,-2]]);
  } else if(name==='windowArrows') {
    // hollow arrows: one end of the rocker raises the glass, the other lowers it
    for(const s of [-1,1])line(c,[[-4,s*3],[-4,s*8],[-8,s*8],[0,s*15],[8,s*8],[4,s*8],[4,s*3],[-4,s*3]],1.6);
  } else if(name==='fan') {
    c.beginPath();c.arc(0,0,3,0,Math.PI*2);c.fill();
    for(let i=0;i<4;i++){c.rotate(Math.PI/2);c.beginPath();c.moveTo(2,-2);c.bezierCurveTo(18,-18,18,7,4,3);c.closePath();c.fill();}
  } else if(name==='air') {
    for(let y=-8;y<=8;y+=8){c.beginPath();c.moveTo(-14,y);c.bezierCurveTo(-4,y-6,4,y+6,10,y);c.stroke();}line(c,[[14,-12],[14,12]]);
  }
  c.restore();
}

// Rocker cap: a shallow dish from front to back with rolled edges, as moulded on the real switches.
function rockerGeometry(w, l) {
  // one skin: down the side, round the edge, across the top and down again
  const span=(size,n)=>{const r=.0022,h=size/2,edge=[[-h,-.0055],[-h,-r],[-h+r*.12,-r*.52],[-h+r*.5,-r*.13],[-h+r,0]],out=[...edge];
    for(let i=1;i<n;i++)out.push([-h+r+(size-2*r)*i/n,0]);
    return out.concat(edge.map(([p,d])=>[-p,d]).reverse());};
  const U=span(w,2),V=span(l,18),pos=[],uv=[],idx=[];
  for(const [y,dy]of V)for(const [x,dx]of U){const t=y/(l/2);pos.push(x,y,.0046+.0026*t*t+Math.min(dx,dy));uv.push(x*28,y*28);}
  for(let j=0;j<V.length-1;j++)for(let i=0;i<U.length-1;i++){const a=j*U.length+i,b=a+U.length;idx.push(a,a+1,b,b,a+1,b+1);}
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx);g.computeVertexNormals();
  return g;
}

function hvacArtwork(c, glow=false) {
  c.setTransform(2,0,0,2,0,0); c.fillStyle=glow?'#000':'#121314';c.fillRect(0,0,1000,530);
  if(!glow) {
    let s=71;
    for(let i=0;i<26000;i++){s=(Math.imul(s,1664525)+1013904223)>>>0;const x=s%1000;s=(Math.imul(s,1664525)+1013904223)>>>0;c.fillStyle=i%2?'#ffffff05':'#0000000a';c.fillRect(x,s%530,.7,.7);}
    c.strokeStyle='#313234'; c.lineWidth=1; c.strokeRect(2,2,996,526);
  }
  // Mode dial: the left-hand legends and right-hand pictograms are separate arcs.
  for(const [s,x,y] of [['DEFROST',382,179],['HEATER',383,218],['VENT',389,258],['BI-LEVEL',407,298],['NORM',437,333],['MAX',484,367],['OFF',543,367]]) {
    label(c,s,x-8,y,17,'right');c.fillStyle=INK;c.beginPath();c.arc(x,y,2.8,0,Math.PI*2);c.fill();
  }
  label(c,'0',499,62,23);icon(c,'snow',548,70,24,'#367aa3');icon(c,'snow',591,92,24);
  c.fillStyle='#367aa3';c.fillRect(614,119,24,8);c.fillStyle='#a33a2b';c.fillRect(614,130,24,8);
  icon(c,'air',644,169,26);c.fillStyle=INK;c.beginPath();c.moveTo(636,198);c.lineTo(661,198);c.lineTo(648,223);c.fill();
  icon(c,'defrost',643,254,27);
  // Temperature arc ends match the photographed physical knob, with an ivory outline.
  const arc=(r,color,start,end,width)=>{c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.arc(207,395,r,start*Math.PI/180,end*Math.PI/180);c.stroke();};
  arc(121,INK,145,377,12);arc(121,'#a52f25',145,278,7);arc(121,'#326b99',278,377,7);
  label(c,'HEAT',99,482,16);label(c,'COOL',323,444,16);
  for(const [s,x,y]of [['0',790,270],['1',839,279],['2',882,309],['3',938,382],['4',921,447]])label(c,s,x,y,24);
  icon(c,'fan',922,333,27);
  // Unlit warning legends are muted red, not permanently glowing lamps.
  if(!glow) {
    c.fillStyle='#713b31';c.font=`500 16px ${FONT}`;c.textAlign='center';
    for(const [s,x,y]of [['COOLING',401,431],['FAN FAIL',401,450],['LOCK',639,431],['DOORS',639,450],['REAR DEF.',520,482]])c.fillText(s,x,y);
    c.fillStyle='#5e2d20';c.fillRect(493,421,54,34);icon(c,'rearDefrost',520,439,22);
  }
}

function helpers() {
  const plastic=new THREE.MeshStandardMaterial({color:0x191a1b,roughness:.54,metalness:.03});
  const edge=new THREE.MeshStandardMaterial({color:0x252627,roughness:.46,metalness:.05});
  const recess=new THREE.MeshStandardMaterial({color:0x050605,roughness:.95});
  const ivory=new THREE.MeshStandardMaterial({color:0xc7c0a1,roughness:.65});
  const chrome=new THREE.MeshStandardMaterial({color:0x9da39e,roughness:.25,metalness:.88});
  const grain=texture(256,256,c=>{
    const p=c.createImageData(256,256);let s=47;
    for(let i=0;i<p.data.length;i+=4){s=(Math.imul(s,1664525)+1013904223)>>>0;const v=112+(s>>>27);p.data[i]=p.data[i+1]=p.data[i+2]=v;p.data[i+3]=255;}c.putImageData(p,0,0);
  });
  grain.colorSpace=THREE.NoColorSpace;
  plastic.bumpMap=grain;plastic.bumpScale=.00010;
  function mesh(parent,geometry,material,x=0,y=0,z=0) {const m=new THREE.Mesh(geometry,material);m.position.set(x,y,z);parent.add(m);return m;}
  function box(parent,w,h,d,x,y,z,material=plastic,r=.0008) {
    return mesh(parent,new RoundedBoxGeometry(w,h,d,2,Math.min(r,w/3,h/3,d/3)),material,x,y,z);
  }
  function cylinder(parent,r,d,x,y,z,material=plastic) {
    const m=mesh(parent,new THREE.CylinderGeometry(r,r,d,64),material,x,y,z);m.rotation.x=Math.PI/2;return m;
  }
  function torus(parent,r,t,x,y,z,material=edge) {return mesh(parent,new THREE.TorusGeometry(r,t,8,64),material,x,y,z);}
  function plane(parent,w,h,x,y,z,map,name,emissive=false) {
    const mat=new THREE.MeshStandardMaterial({map,roughness:.64,metalness:.03,transparent:true,depthWrite:false,
      emissive:emissive?0xffffff:0,emissiveMap:emissive?map:null,emissiveIntensity:0});
    const m=mesh(parent,new THREE.PlaneGeometry(w,h),mat,x,y,z);m.name=name;return m;
  }
  return {plastic,edge,recess,ivory,chrome,mesh,box,cylinder,torus,plane};
}

// Freeze only geometry sharing one material. The console adds a handful of draw calls rather than
// one per vent slat, rib or molded edge. Live parts (knobs, buttons, rockers) are batched on their
// own and stay separate nodes, so controls.js can move them.
// Merge a group's fixed meshes into one per material; parts marked `live` keep their own node.
export function batch(group) {
  group.updateMatrixWorld(true);
  const inv=group.matrixWorld.clone().invert(), buckets=new Map(), live=[];
  const walk=o=>{
    if(o!==group&&(o.userData.live||o.isInstancedMesh)){live.push(o);return;}
    if(o.isMesh){
      const g=o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv,o.matrixWorld));
      const key=o.material; if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(g);
      o.geometry.dispose();
    }
    o.children.forEach(walk);
  };
  walk(group);group.clear();
  for(const [mat,geos]of buckets) {
    const flat=geos.map(g=>g.index?g.toNonIndexed():g);
    const geometry=mergeGeometries(flat);
    const m=new THREE.Mesh(geometry,mat);m.name=group.name+'Surface';group.add(m);
    flat.forEach((g,i)=>{if(g!==geos[i])g.dispose();});
    geos.forEach(g=>g.dispose());
  }
  for(const o of live){group.add(o);if(!o.isMesh)batch(o);}
}
// A movable part: its own node at the pivot, `press`/`turn` axes are local +Z (out of the panel).
function livePart(parent,name,x,y,z=0) {
  const g=new THREE.Group();g.name=name;g.userData.live=true;g.position.set(x,y,z);parent.add(g);return g;
}

function mount(body,name,x,y,z,tilted=true) {
  const g=new THREE.Group();g.name=name;g.position.set(x,z,-y);
  g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0,0,1),new THREE.Vector3(tilted ? .224 : 1,tilted ? .97459 : 0,0).normalize(),
    new THREE.Vector3(tilted ? -.97459 : 0,tilted ? .224 : 1,0).normalize()));
  body.add(g);return g;
}

export function createConsole(body, shifter) {
  const h=helpers(), {plastic,edge,recess,ivory,chrome,box,cylinder,torus,plane,mesh}=h;
  const vinyl=texture(128,128,c=>{
    const p=c.createImageData(128,128);let s=109;
    for(let i=0;i<p.data.length;i+=4){s=(Math.imul(s,1664525)+1013904223)>>>0;const v=80+(s>>>25);p.data[i]=p.data[i+1]=p.data[i+2]=v;p.data[i+3]=255;}c.putImageData(p,0,0);
  });
  vinyl.colorSpace=THREE.NoColorSpace;vinyl.wrapS=vinyl.wrapT=THREE.RepeatWrapping;
  body.traverse(o=>{
    if(!o.isMesh||o.material.name!=='Donor_ConsoleTrim')return;
    // The retained deck has no printed atlas anymore. Give its grain a physical
    // scale instead of stretching a tiny atlas island over the whole console.
    const p=o.geometry.attributes.position,uv=new Float32Array(p.count*2);
    for(let i=0;i<p.count;i++){uv[i*2]=p.getX(i)*28;uv[i*2+1]=p.getZ(i)*28;}
    o.geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
    o.material.bumpMap=vinyl;o.material.bumpScale=.00045;o.material.needsUpdate=true;
  });
  const fascia=mount(body,'DetailedHVAC',.354,.0107,.5635);
  const map=texture(2000,1060,c=>hvacArtwork(c));
  const glow=texture(2000,1060,c=>hvacArtwork(c,true));
  box(fascia,.200,.106,.005,0,0,-.0025);
  const faceMaterial=new THREE.MeshStandardMaterial({map,roughness:.92,emissive:0xffe6b8,emissiveMap:glow,emissiveIntensity:0});
  mesh(fascia,new THREE.PlaneGeometry(.200,.106),faceMaterial,0,0,.0003);
  const px=x=>(x-500)*.0002, py=y=>(265-y)*.0002;
  function dial(name,x,y,angle) {
    cylinder(fascia,.0218,.002,px(x),py(y),.0005,recess);torus(fascia,.0207,.0006,px(x),py(y),.002,edge);
    const g=livePart(fascia,name,px(x),py(y));g.rotation.z=angle;
    // Lathed dish gives a rounded rim, recessed face and soft inward shoulder.
    const points=[[0,.002],[.013,.002],[.017,.003],[.0193,.005],[.020,.007],[.0197,.008],[.019,.0084],[.018,.006],[.015,.004],[0,.0035]].map(p=>new THREE.Vector2(...p));
    const bowl=mesh(g,new THREE.LatheGeometry(points,64),plastic);
    // Lathe +Y becomes local +Z, towards the cabin.
    bowl.rotation.x=Math.PI/2;
    box(g,.0058,.034,.008,0,0,.009,plastic,.002);
    box(g,.0018,.010,.0007,0,.0105,.0133,ivory,.0003);
    box(g,.0013,.005,.0006,0,-.0115,.0132,ivory,.0003);
  }
  dial('Ctl_HvacMode',500,220,0);dial('Ctl_HvacTemp',207,395,1.12);dial('Ctl_HvacFan',802,390,-.42);
  for(const [name,x,y]of [['headlamp',178,130],['hazard',814,130]]) {
    cylinder(fascia,.017,.002,px(x),py(y),.001,recess);
    const shape=[[0,.001],[.011,.001],[.014,.003],[.0155,.007],[.0147,.011],[.011,.013],[.0095,.011],[0,.011]].map(p=>new THREE.Vector2(...p));
    const g=livePart(fascia,name==='hazard'?'Ctl_Hazard':'Ctl_Headlamp',px(x),py(y));
    const m=mesh(g,new THREE.LatheGeometry(shape,64),plastic);m.rotation.x=Math.PI/2;
    cylinder(g,.0093,.0003,0,0,.0111,recess);
    const t=texture(256,256,c=>{c.clearRect(0,0,256,256);icon(c,name,128,128,158);});
    plane(g,.016,.016,0,0,.0115,t,name+'Icon',true);
  }
  // tell-tales along the lower edge: the printed legends light up red
  const telltales={};
  for(const [key,x,y,rows]of [['fan',401,440,['COOLING','FAN FAIL']],['lock',639,440,['LOCK','DOORS']],['rear',520,482,['REAR DEF.']]]) {
    const t=texture(256,128,c=>{c.setTransform(2,0,0,2,64*2-0,0);c.fillStyle='#ff4a26';c.font=`600 15px ${FONT}`;c.textAlign='center';c.textBaseline='middle';
      rows.forEach((s,i)=>c.fillText(s,0,rows.length>1?22.5+i*19:32));});
    const m=new THREE.MeshStandardMaterial({color:0,transparent:true,depthWrite:false,emissive:0xffffff,emissiveMap:t,emissiveIntensity:0,blending:THREE.AdditiveBlending});
    const p=mesh(fascia,new THREE.PlaneGeometry(128*.0002,64*.0002),m,px(x),py(y),.0007);p.name='TellTale_'+key;p.userData.live=true;telltales[key]=m;
  }
  batch(fascia);

  const vents=mount(body,'DetailedCentreVents',.378,.0107,.6995);
  box(vents,.204,.060,.008,0,0,-.004,recess,.002);
  for(const x of [-.051,.051]) {
    box(vents,.099,.057,.004,x,0,0,edge,.002);
    box(vents,.095,.053,.004,x,0,.001,plastic,.002);
    box(vents,.085,.048,.002,x,0,.003,recess,.002);
    for(const dx of [-.023,0,.023])box(vents,.0011,.046,.004,x+dx,0,.001,plastic);
    for(let j=0;j<5;j++) {
      const slat=box(vents,.083,.002,.007,x,(j-2)*.0085,.0065,plastic,.0006);slat.rotation.x=-.14;
    }
    box(vents,.013,.0045,.003,x,0,.011,plastic);
    for(let j=0;j<12;j++)box(vents,.00035,.0035,.0007,x+(j-5.5)*.00095,0,.0128,edge,.0001);
    const side=x+Math.sign(x)*.046;
    box(vents,.005,.037,.004,side,0,.004,plastic);
    for(let j=0;j<20;j++)box(vents,.004,.0006,.001,side,(j-9.5)*.0015,.0065,edge,.0002);
  }
  batch(vents);

  const lower=mount(body,'DetailedLowerConsole',0,0,0,false);
  // In the horizontal frame: u=-sourceY, v=sourceX, depth=sourceZ.
  cylinder(lower,.022,.003,-.063,.263,.518,recess);
  torus(lower,.020,.0008,-.063,.263,.520,chrome);
  const dimmerProfile=[[0,0],[.018,0],[.020,.004],[.020,.007],[.019,.010],[.018,.010],[.016,.007],[0,.006]].map(p=>new THREE.Vector2(...p));
  // instrument dimmer (the photographed car carries a boost gauge in this place)
  const dimmer=livePart(lower,'Ctl_Dimmer',-.063,.263,.520);
  const dimmerKnob=mesh(dimmer,new THREE.LatheGeometry(dimmerProfile,64),plastic);dimmerKnob.rotation.x=Math.PI/2;
  torus(dimmer,.0188,.0004,0,0,.010,edge);
  box(dimmer,.0045,.031,.006,0,0,.011,plastic,.0015);
  box(dimmer,.0013,.009,.0005,0,.0095,.0141,ivory,.0002);
  // Smoked clock lens in the recess alongside the dimmer; live digits attach
  // to ClockFace_Pivot, so time and ignition behavior remain in ConsoleDisplays.
  box(lower,.070,.038,.005,.036,.273,.516,recess,.002);
  box(lower,.065,.033,.002,.036,.273,.519,edge,.002);
  box(lower,.061,.029,.001,.036,.273,.520,recess,.001);
  for(const x of [.016,.056])cylinder(lower,.0016,.001,x,.260,.521,plastic);
  // Five fitted rockers: window switches flank the heated rear-window switch;
  // the outer two locations are blanking plates, as on the donor console.
  box(lower,.190,.060,.014,-.012,-.055,.521,recess,.002);
  for(let i=0;i<5;i++) {
    const x=-(.0847-i*.0366);
    box(lower,.0345,.054,.004,x,-.055,.529,edge,.001);
    // the rocker tips about its own middle, 5 mm below its face
    const working=i===1||i===2||i===3;
    const seat=working?livePart(lower,['','Ctl_WindowL','Ctl_RearDefrost','Ctl_WindowR'][i],x,-.055,.532):lower;
    const [rx,ry,rz]=working?[0,0,0]:[x,-.055,.532];
    const rocker=mesh(seat,rockerGeometry(.0315,.050),plastic,rx,ry,rz);
    if(working) {
      const t=texture(256,256,c=>{c.clearRect(0,0,256,256);icon(c,i===2?'rearDefrost':'windowArrows',128,128,126);});
      plane(seat,.017,.017,0,0,.0052,t,'ConsoleSwitchIcon',true);
    } else rocker.rotation.x=.03;
  }
  // Cigar lighter in its green lit ring, at the passenger's end just ahead of the rockers.
  cylinder(lower,.0165,.004,.058,.016,.5335,recess);
  torus(lower,.0152,.0009,.058,.016,.5358,chrome);
  const ring=mesh(lower,new THREE.TorusGeometry(.0125,.0011,10,48),new THREE.MeshStandardMaterial({color:0x173a24,roughness:.35,emissive:0x37d07a,emissiveIntensity:0}),.058,.016,.5358);
  ring.userData.live=true;ring.name='LighterRing';
  const lighter=livePart(lower,'Ctl_Lighter',.058,.016,.5355);
  const lighterProfile=[[0,0],[.0106,0],[.0108,.006],[.0113,.0085],[.0110,.0100],[.0098,.0108],[.0080,.0100],[0,.0094]].map(p=>new THREE.Vector2(...p));
  const lighterKnob=mesh(lighter,new THREE.LatheGeometry(lighterProfile,48),plastic);lighterKnob.rotation.x=Math.PI/2;
  const smoke=texture(128,128,c=>{c.clearRect(0,0,128,128);c.strokeStyle=INK;c.lineCap='round';line(c,[[34,84],[86,84],[86,72],[34,72],[34,84]],4);line(c,[[96,84],[96,72]],4);
    c.lineWidth=4;c.beginPath();c.moveTo(94,60);c.bezierCurveTo(84,50,104,44,94,32);c.stroke();});
  plane(lighter,.012,.012,0,0,.0097,smoke,'LighterIcon',true);
  // Ashtray: slatted cover that slides rearwards in its frame, over a dark tray.
  box(lower,.086,.160,.0012,.0333,-.1903,.5494,recess,.0005);
  for(const x of [-.0435,.0435])box(lower,.004,.164,.0065,.0333+x,-.1903,.5525,plastic,.0012);
  for(const y of [-.0800,.0800])box(lower,.091,.004,.0065,.0333,-.1903+y,.5525,plastic,.0012);
  for(let i=7;i<14;i++)box(lower,.082,.0104,.0022,.0333,-.119-i*.01095,.5545,plastic,.0010);
  const lid=livePart(lower,'Ctl_Ashtray',.0333,-.1128,.5516);           // the front half slides back under the rear half
  for(let i=0;i<7;i++)box(lid,.082,.0104,.0026,0,-.0062-i*.01095,0,plastic,.0011);
  box(lid,.030,.0034,.0030,0,-.0100,.0022,plastic,.0012);
  batch(lower);
  // printed symbols on the live switches glow with the panel lighting
  const symbols=[];
  for(const g of [fascia,lower])g.traverse(o=>{if(o.isMesh&&o.material.emissiveMap&&o.material!==faceMaterial&&!Object.values(telltales).includes(o.material)&&!symbols.includes(o.material))symbols.push(o.material);});

  if(shifter) {
    const knob=new THREE.Group();knob.name='DetailedGearKnob';knob.position.set(-.0046,.1024,.0013);shifter.add(knob);
    // Worn black knob: soft satin highlights and fine surface grain, distinct
    // from the moulded console switches. Keep engraving conformed to its crown.
    const gripMaterial=new THREE.MeshPhysicalMaterial({color:0x171715,roughness:.32,
      clearcoat:.20,clearcoatRoughness:.38,bumpMap:vinyl,bumpScale:.000035});
    const ball=mesh(knob,new THREE.SphereGeometry(.0232,64,40),gripMaterial);ball.scale.y=.94;
    const pattern=texture(512,512,c=>{
      c.clearRect(0,0,512,512);c.strokeStyle=INK;
      line(c,[[178,202],[178,346]],8);line(c,[[282,202],[282,346]],8);line(c,[[386,202],[386,274],[74,274],[74,346]],8);
      for(const [s,x,y]of [['1',178,157],['3',282,157],['5',386,157],['2',178,397],['4',282,397],['R',74,397]])label(c,s,x,y,60);
    });
    // Conform the white engraving to the crown rather than floating a flat card.
    const cap=new THREE.SphereGeometry(.02324,48,12,0,Math.PI*2,0,.42);
    const p=cap.attributes.position,uv=cap.attributes.uv;
    for(let i=0;i<p.count;i++)uv.setXY(i,.5+p.getZ(i)/.019,.5+p.getX(i)/.019);
    const marking=mesh(knob,cap,new THREE.MeshStandardMaterial({map:pattern,transparent:true,depthWrite:false,roughness:.42}));marking.scale.y=.94;
  }

  const ready=document.fonts.load('500 40px "Barlow Semi Condensed"').catch(()=>{}).then(()=>{
    hvacArtwork(map.image.getContext('2d'));hvacArtwork(glow.image.getContext('2d'),true);map.needsUpdate=true;glow.needsUpdate=true;
  });
  return {faceTexture:map,glowTexture:glow,faceMaterial,ready,
    update(sim,lights,cabin={}) {
      faceMaterial.emissiveIntensity=lights.panel ? lights.dimmer*.7 : 0;   // from the light switch, whatever the key says
      ring.material.emissiveIntensity=lights.panel ? .4+lights.dimmer*1.4 : 0;
      telltales.rear.emissiveIntensity=sim.accessory&&cabin.defrost ? 2.4 : 0;
      telltales.lock.emissiveIntensity=sim.accessory&&!cabin.locked ? 1.6 : 0;
      telltales.fan.emissiveIntensity=sim.bulbCheck>0 ? 2.4 : 0;
      for(const m of symbols)m.emissiveIntensity=faceMaterial.emissiveIntensity;
    }};
}

// Green VFD clock, using polygons rather than a font that may not be installed.
export function drawClock(c,w,h,hours,minutes,colon) {
  c.setTransform(w/512,0,0,h/200,0,0);c.fillStyle='#000';c.fillRect(0,0,512,200);
  const digits=['abcdef','bc','abged','abgcd','fgbc','afgcd','afgecd','abc','abcdefg','abfgcd'];
  const value=String(hours).padStart(2,' ')+String(minutes).padStart(2,'0');
  for(let i=0;i<4;i++) {
    const x=40+i*106+(i>1?14:0), on=digits[Number(value[i])]||'';
    for(const [id,dx,dy,vertical]of [['a',8,20,0],['b',68,28,1],['c',68,103,1],['d',8,172,0],['e',0,103,1],['f',0,28,1],['g',8,96,0]]) {
      c.save();c.translate(x+dx,dy);if(vertical)c.rotate(Math.PI/2);
      c.fillStyle=value[i]!==' '&&on.includes(id)?'#71dfa5':'#06140c';
      c.beginPath();c.moveTo(6,0);c.lineTo(54,0);c.lineTo(60,5);c.lineTo(54,10);c.lineTo(6,10);c.lineTo(0,5);c.closePath();c.fill();c.restore();
    }
  }
  c.fillStyle=colon?'#71dfa5':'#06140c';c.fillRect(245,64,8,8);c.fillRect(245,128,8,8);
}
