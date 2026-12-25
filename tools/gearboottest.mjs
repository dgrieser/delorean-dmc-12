// Verify the leather hem stays on the console while its neck follows every gear.
// Serve the repository on :8123, then: node tools/gearboottest.mjs
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const browser = await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--headless=new','--enable-gpu','--ignore-gpu-blocklist','--use-angle=vulkan','--enable-features=Vulkan']});
try {
  const page=await browser.newPage(); const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://localhost:8123/web/?still=1');
  await page.waitForFunction(()=>document.title==='READY',null,{timeout:90000});
  const result=await page.evaluate(()=>{
    const a=window.app,T=window.THREE,c=a.car,s=c.nodes.shifter;
    a.sim.gear='N';a.tick(180);
    a.scene.updateMatrixWorld(true);
    const deck=[];c.root.traverse(o=>{if(o.isMesh&&o.material.name==='Donor_ConsoleTrim')deck.push(o);});
    const deckHits=(x,z)=>new T.Raycaster(new T.Vector3(x,.7,z),new T.Vector3(0,-1,0),0,.25).intersectObjects(deck).length;
    const openingClear=[[.138,-.008],[.1,-.03],[.2,.02]].every(([x,z])=>deckHits(x,z)===0);
    const rimIntact=deckHits(.138,-.075)>0;
    const meshes=[]; c.root.traverse(o=>{if(o.isMesh&&o.name.startsWith('gear_boot_'))meshes.push(o);});
    const rest=meshes.map(m=>m.geometry.attributes.position.array.slice());
    const anchor=new T.Vector3(-.0046,.0824,.0013);
    const neck=()=>anchor.clone().applyQuaternion(s.quaternion).add(s.position);
    const initialNeck=neck(),restPos=s.position.clone(),unturn=s.quaternion.clone().invert(); let fixed=0,top=0,maxBase=0,maxNeck=0,maxNormal=0,maxReturn=0,movement=0;
    for(const gear of ['1','2','3','4','5','R','N']){
      a.sim.gear=gear;a.tick(180);const delta=neck().sub(initialNeck);movement=Math.max(movement,delta.length());
      const turn=s.quaternion.clone().multiply(unturn);
      meshes.forEach((m,k)=>{
        const p=m.geometry.attributes.position,n=m.geometry.attributes.normal,r=rest[k];
        for(let i=0;i<p.count;i++){
          const j=i*3,d=new T.Vector3(p.getX(i)-r[j],p.getY(i)-r[j+1],p.getZ(i)-r[j+2]);
          if(r[j+1]<=.511){fixed++;maxBase=Math.max(maxBase,d.length());}
          // the collar and everything above it is one rigid piece with the lever
          if(r[j+1]>=.6124){top++;const rigid=new T.Vector3(r[j],r[j+1],r[j+2]).sub(restPos).applyQuaternion(turn).add(s.position);
            maxNeck=Math.max(maxNeck,rigid.distanceTo(new T.Vector3(p.getX(i),p.getY(i),p.getZ(i))));}
          maxNormal=Math.max(maxNormal,Math.abs(Math.hypot(n.getX(i),n.getY(i),n.getZ(i))-1));
          if(gear==='N')maxReturn=Math.max(maxReturn,d.length());
        }
      });
    }
    return {meshes:meshes.length,fixed,top,maxBase,maxNeck,maxNormal,maxReturn,movement,openingClear,rimIntact};
  });
  assert.equal(result.meshes,3); assert(result.fixed>100&&result.top>100);
  assert(result.openingClear,'Console still fills the recessed boot opening');
  assert(result.rimIntact,'Console surround was cut away');
  assert.equal(result.maxBase,0,'Hem moved off console');
  assert(result.maxNeck<2e-6,'Collar detached from lever');
  assert(result.maxNormal<1e-6,'Invalid deformed normals');
  assert(result.maxReturn<1e-6,'Boot failed to return to neutral');
  assert(result.movement>.02,'Gear lever did not move');
  assert.deepEqual(errors,[]);
  console.log('All six gears and neutral: fixed hem, attached collar, valid normals and return pose passed.',result);
} finally {await browser.close();}
