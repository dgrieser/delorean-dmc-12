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
    assert.deepEqual(errors,[]);console.log(`${model}: both toll panes lower and raise via touch/keyboard; ignition supplied, engine stays off.`);
  }
}finally{await browser.close();}
