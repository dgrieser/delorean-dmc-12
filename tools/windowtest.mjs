// Power-window UI: an unpowered press supplies ignition, without starting the engine.
// Serve the repository on :8123, then: node tools/windowtest.mjs
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
  args:['--headless=new','--enable-gpu','--ignore-gpu-blocklist','--use-angle=vulkan','--enable-features=Vulkan']});
try {
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  for(const model of ['donor','original']){
    await page.goto(`http://localhost:8123/web/?still=1&model=${model}`);
    await page.waitForFunction(()=>document.title==='READY',null,{timeout:90000});
    const tick=()=>page.evaluate(()=>window.app.tick(180));
    const state=()=>page.evaluate(()=>{
      const a=window.app;return {ignition:a.sim.ignition,engine:a.sim.engine,
        panes:Object.fromEntries(Object.entries(a.car.toll).map(([k,t])=>[k,{pos:t.pos,target:t.target,offset:t.mesh.position.distanceTo(t.base)}]))};
    });
    for(const side of ['L','R']){
      await page.evaluate(()=>window.app.sim.setIgnition(0));
      await page.locator(`[data-toll="${side}"]`).tap();await tick();
      let s=await state();assert.equal(s.ignition,2);assert.equal(s.engine,'off');
      assert(s.panes[side].pos>.99&&s.panes[side].offset>.05,'Window failed to lower from ignition off');
      assert.equal(s.panes[side==='L'?'R':'L'].pos,0,'Other pane moved');
      // An explicit power-off still stops the motor; keyboard can power and raise it.
      await page.evaluate(()=>window.app.sim.setIgnition(0));await tick();
      assert.equal((await state()).panes[side].pos,1);
      await page.keyboard.press(side==='L'?'BracketLeft':'BracketRight');await tick();
      s=await state();assert.equal(s.ignition,2);assert.equal(s.engine,'off');
      assert.equal(s.panes[side].pos,0);assert(s.panes[side].offset<1e-7);
    }
    // Render only the pane in red: lowering must progressively remove pixels,
    // including with gull-wing doors open and the car rotated/translated.
    const masks=await page.evaluate(()=>{
      const a=window.app,T=window.THREE,out=[];
      const rt=new T.WebGLRenderTarget(128,128),pixels=new Uint8Array(128*128*4);
      const oldTarget=a.renderer.getRenderTarget();
      for(const open of [false,true])for(const side of ['L','R']){
        a.car.root.parent.position.set(12,0,-7);a.car.root.parent.rotation.y=.6;a.tick(1);
        const door=a.car['door'+side];door.theta=open?1.1:0;door.apply();
        const t=a.car.toll[side],m=t.mesh,counts=[];
        for(const pos of [0,.5,1,0]){
          m.position.copy(t.base).addScaledVector(t.dir,pos*t.travel);
          a.scene.updateMatrixWorld(true);m.onBeforeRender();
          const scene=new T.Scene();scene.background=new T.Color(0);
          const mat=new T.MeshBasicMaterial({color:0xff0000,side:T.DoubleSide,clippingPlanes:[t.clipPlane]});
          const pane=new T.Mesh(m.geometry,mat);pane.matrixAutoUpdate=false;pane.matrix.copy(m.matrixWorld);scene.add(pane);
          const box=new T.Box3().setFromObject(pane),centre=box.getCenter(new T.Vector3()),r=box.getSize(new T.Vector3()).length()*.65;
          const cam=new T.OrthographicCamera(-r,r,r,-r,.01,10);
          const normal=new T.Vector3(0,0,side==='L'?-1:1).transformDirection(m.matrixWorld);
          cam.position.copy(centre).addScaledVector(normal,2);cam.lookAt(centre);cam.updateMatrixWorld();
          a.renderer.setRenderTarget(rt);a.renderer.render(scene,cam);a.renderer.readRenderTargetPixels(rt,0,0,128,128,pixels);
          let count=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i]>100&&pixels[i+1]<20)count++;
          counts.push(count);mat.dispose();
        }
        out.push({open,side,counts});
      }
      a.renderer.setRenderTarget(oldTarget);rt.dispose();return out;
    });
    for(const {open,side,counts:[closed,half,down,returned]} of masks){
      assert(closed>100,`${side}/${open}: missing closed pane`);
      assert(half>0&&half<closed*.9,`${side}/${open}: pane did not progressively enter door`);
      assert.equal(down,0,`${side}/${open}: lowered glass remains outside door`);
      assert.equal(returned,closed,`${side}/${open}: closing did not restore glass`);
    }
    assert.deepEqual(errors,[]);console.log(`${model}: window controls and rendered clipping passed for both panes, open/closed doors and moved car.`,masks);
  }
}finally{await browser.close();}
