// Real multi-touch browser input, not synthetic calls to the camera implementation.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--headless=new', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-features=Vulkan'] });
const url = new URL(process.env.URL || 'http://localhost:8123/web/'); url.searchParams.set('still', '1');
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url.href);
  await page.waitForFunction(() => window.app?.ready, null, { timeout: 90000 });
  assert.equal(await page.locator('[data-model]').count(), 0);
  const tick = (n=120) => page.evaluate(n => window.app.tick(n), n);
  const mode = async name => { await page.locator(`[data-cam="${name}"]`).tap(); await tick(); };
  const state = () => page.evaluate(() => {
    const a=window.app; return { p:a.camera.position.toArray(), yaw:a.rig.yaw, pitch:a.rig.pitch, fov:a.camera.fov,
      q:a.camera.quaternion.toArray(), pointers:a.rig.pointers.size, mode:a.rig.mode };
  });
  const distance = (a,b) => Math.hypot(...a.map((v,i)=>v-b[i]));
  const cdp = await context.newCDPSession(page);
  const touch = (type,points) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints:points.map(([x,y],id)=>({id,x,y,radiusX:2,radiusY:2,force:1}))});
  const gesture = async (start,end) => {
    await touch('touchStart',start);
    for(let i=1;i<=8;i++) { await touch('touchMove',start.map(([x,y],j)=>[x+(end[j][0]-x)*i/8,y+(end[j][1]-y)*i/8])); await tick(1); }
    await touch('touchEnd',[]);await tick(60);
  };
  await mode('free'); assert(await page.locator('#free-touch-help').isVisible());
  let before=await state();
  await gesture([[150,180]],[[220,210]]);let after=await state();
  assert(Math.abs(after.yaw-before.yaw)>.1 && Math.abs(after.pitch-before.pitch)>.05,'One-finger look failed');
  assert(distance(before.p,after.p)<.001,'Looking moved the camera');
  before=after;await gesture([[120,170],[220,170]],[[160,210],[260,210]]);after=await state();
  assert(distance(before.p,after.p)>.1,'Two-finger pan failed');
  assert(Math.abs(after.yaw-before.yaw)<.001 && Math.abs(after.pitch-before.pitch)<.001,'Pan changed look direction');
  before=after;await gesture([[140,180],[240,180]],[[105,180],[275,180]]);after=await state();
  assert(distance(before.p,after.p)>.15,'Pinch did not move closer');
  const inward=after.p.map((v,i)=>v-before.p[i]);
  before=after;await gesture([[105,180],[275,180]],[[140,180],[240,180]]);after=await state();
  assert(after.p.reduce((sum,v,i)=>sum+(v-before.p[i])*inward[i],0)<0,'Reverse pinch did not move farther');
  // Looking after moving must rotate at the new position, even with residual drift.
  before=after;
  await page.evaluate(()=>window.app.rig.vel.set(.2,0,.1));
  await gesture([[150,180]],[[200,200]]);after=await state();
  assert(distance(before.p,after.p)<.001,'Rotation drifted away from the current position');
  assert(distance(before.q,after.q)>.03,'Rotation after pan and pinch failed');
  await touch('touchStart',[[130,170],[230,170]]);await touch('touchCancel',[]);assert.equal((await state()).pointers,0);
  before=await state();await gesture([[150,180]],[[170,180]]);after=await state();
  assert(Math.abs(after.yaw-before.yaw)>.02 && Math.abs(after.yaw-before.yaw)<.2,'Fresh drag jumped after cancellation');
  // A mode change while a pointer is held must discard the old gesture.
  await touch('touchStart',[[150,180]]);
  await page.evaluate(()=>window.app.rig.setMode('driver',true));
  assert.equal((await state()).pointers,0);await touch('touchEnd',[]);await tick();
  // The donor Recaros moved forward: seat views must start ahead of the
  // headrests, including when looking down at the dashboard on a phone.
  const seatClear = await page.evaluate(() => {
    const a=window.app,T=window.THREE,blocked=[];
    for(const mode of ['driver','passenger']) {
      a.rig.setMode(mode,true);
      for(const pitch of [-.12,-.55]) {
        a.rig.pitch=pitch;a.tick(120);
        for(const x of [-.65,0,.65])for(const y of [-.8,-.4,0,.4]) {
          const ray=new T.Raycaster();ray.setFromCamera(new T.Vector2(x,y),a.camera);ray.far=.20;
          if(ray.intersectObject(a.car.root,true).some(h=>h.object.name==='seat_leather'))blocked.push([mode,pitch,x,y]);
        }
      }
    }
    a.rig.setMode('driver',true);a.tick(120);
    return blocked;
  });
  assert.deepEqual(seatClear,[],'Seat or headrest blocks the seated camera');
  before=await state();await gesture([[140,180],[240,180]],[[100,180],[280,180]]);after=await state();
  assert(after.fov<before.fov-5,'Seat pinch zoom failed');assert(distance(before.p,after.p)<.001,'Seat zoom left the seat');
  await mode('orbit');assert(!(await page.locator('#free-touch-help').isVisible()));
  const exterior=()=>page.evaluate(()=>{
    const a=window.app,T=window.THREE,centre=a.car.root.localToWorld(new T.Vector3(0,.6,0));
    return {inside:a.rig.inside,distance:a.camera.position.distanceTo(centre),target:a.rig.orbit.target.distanceTo(centre)};
  });
  let orbit=await exterior();
  assert(!orbit.inside&&orbit.distance>4&&orbit.target<1e-5,'Seat-to-orbit transition stayed inside');
  // Seat and exterior views must remain relative to the car away from world origin.
  await page.evaluate(()=>{const r=window.app.car.root;r.position.set(30,0,-20);r.rotation.y=.4;});await tick();
  for(const seat of ['driver','passenger']){
    await mode(seat);await mode('orbit');orbit=await exterior();
    assert(!orbit.inside&&orbit.distance>4&&orbit.target<1e-5,`${seat}-to-orbit missed relocated car`);
  }
  // Preset transitions use the same orbit destination mechanism.
  const presetError=await page.evaluate(()=>{
    const a=window.app,T=window.THREE,p=new T.Vector3(4,2,3),t=new T.Vector3(0,.6,0);
    a.rig.goto(p,t,40);a.tick(120);return a.camera.position.distanceTo(a.car.root.localToWorld(p));
  });
  assert(presetError<.01,'Orbit preset drifted toward its starting position');
  await page.evaluate(()=>{const r=window.app.car.root;r.position.set(0,0,0);r.rotation.y=0;});
  await mode('driver');await mode('orbit');
  before=await state();await gesture([[110,180],[270,180]],[[140,180],[240,180]]);after=await state();
  assert(distance(before.p,after.p)>.1,'Orbit pinch regressed');
  assert.deepEqual(errors,[]);
  console.log('Mobile: look, pan, pinch in/out, cancellation, mode changes, seat zoom and orbit passed; selector absent.');
  await context.close();

  const desktop=await browser.newPage({viewport:{width:1280,height:900}});
  desktop.on('pageerror',e=>errors.push(e.message));await desktop.goto(url.href);
  await desktop.waitForFunction(()=>window.app?.ready,null,{timeout:90000});
  await desktop.locator('[data-cam="free"]').click();await desktop.evaluate(()=>window.app.tick(120));
  const desktopState=()=>desktop.evaluate(()=>({yaw:window.app.rig.yaw,fov:window.app.camera.fov,p:window.app.camera.position.toArray()}));
  before=await desktopState();await desktop.mouse.move(300,200);await desktop.mouse.down();await desktop.mouse.move(360,230);await desktop.mouse.up();
  await desktop.mouse.wheel(0,-200);await desktop.keyboard.down('w');await desktop.evaluate(()=>window.app.tick(60));await desktop.keyboard.up('w');
  after=await desktopState();assert(after.yaw<before.yaw);assert(after.fov<before.fov);assert(distance(before.p,after.p)>.5);
  assert.deepEqual(errors,[]);console.log('Desktop: mouse look, wheel zoom and keyboard movement passed.');

  // Whatever way the car is turned, at the largest distance too, nothing of the set may come between.
  const hidden=await desktop.evaluate(async()=>{
    const a=window.app,T=window.THREE,ray=new T.Raycaster(),bad=[];
    a.rig.setMode('orbit',true);a.tick(1);
    const target=a.rig.orbit.target.clone(),rad=T.MathUtils.degToRad;
    for(const scene of ['showroom','studio','day','sunset','dusk','night']) {
      await a.setEnv(scene);
      for(const far of [.55,1]) for(const polar of [0,20,40,60,75,89]) for(let azimuth=0;azimuth<360;azimuth+=45) {
        const r=a.rig.orbit.maxDistance*far;
        a.camera.position.setFromSphericalCoords(r,rad(polar),rad(azimuth)).add(target);
        a.tick(2);a.scene.updateMatrixWorld(true);
        const eye=a.camera.getWorldPosition(new T.Vector3());
        ray.set(eye,target.clone().sub(eye).normalize());ray.camera=a.camera;
        const hit=ray.intersectObjects(a.scene.children,true).find(h=>{for(let o=h.object;o;o=o.parent)if(!o.visible)return false;return true;});
        let o=hit?.object;while(o&&o!==a.car.body)o=o.parent;
        if(!o||eye.y<=0)bad.push(`${scene} ${polar} deg ${azimuth} deg ${r.toFixed(1)} m: ${hit?.object.name||hit?.object.type||'nothing'}`);
      }
    }
    return bad;
  });
  assert.deepEqual(hidden,[],'The set hides the car');
  console.log('Orbit: car in sight from every direction in all scenes.');

  // Read actual view depths used for temporal reprojection. From 2 m up,
  // looking down -Z, the middle sees the opposite wall and the bottom sees ground.
  const depths=await desktop.evaluate(async()=>{
    const {pipeline,renderer,env}=window.app,T=window.THREE;
    const camera=new T.PerspectiveCamera(60,1,.03,600),pixel=new Uint16Array(4),results=[];
    pipeline.backdrop=env.skybox;
    for (const z of [5,20]) {
      camera.position.set(0,2,z);
      pipeline.measureBackdrop(camera);
      const target=pipeline.far.target;
      for (const v of [.5,.1]) {
        const y=Math.floor(target.height*v);
        renderer.readRenderTargetPixels(target,Math.floor(target.width/2),y,1,1,pixel);
        const slope=(1-2*(y+.5)/target.height)*Math.tan(Math.PI/6);
        results.push([T.DataUtils.fromHalfFloat(pixel[0]),v===.5 ? z+52 : 2/slope]);
      }
    }
    renderer.setRenderTarget(null);pipeline.backdrop=null;
    await window.app.setEnv('showroom');
    return results;
  });
  for (const [got,want] of depths) assert(Math.abs(got-want)<=Math.max(.05,want/1024),`Backdrop depth ${got}, expected ${want}`);
  console.log('Reprojection: ground and panorama depths passed in orbit and free view.');

  for(const [width,height] of [[1870,984],[1024,640],[844,390],[390,844],[320,568]]) {
    await desktop.setViewportSize({width,height});
    for(const lang of ['en','de']) {
      if(await desktop.locator('html').getAttribute('lang')!==lang)await desktop.locator('[data-lang="'+lang+'"]').click();
      const bounds=await desktop.evaluate(()=>['#grip','#reset','#race','#snd','#ui-toggle','#lang','#help-btn'].map(s=>{
        const el=document.querySelector('.rail '+s),r=el.getBoundingClientRect();
        return {s,left:r.left,right:r.right,top:r.top,height:r.height,overflow:el.scrollWidth-el.clientWidth};
      }));
      for(const [i,b] of bounds.entries())assert(b.left>=0 && b.right<=width && b.height>=32 && b.overflow<=1 &&
        (!i || bounds[i-1].right<=b.left && Math.abs(bounds[i-1].top-b.top)<2),
        `${lang} header ${b.s} at ${width}x${height}: ${JSON.stringify(bounds)}`);
    }
  }
  assert.equal(await desktop.locator('#hud').count(),0);
  await desktop.locator('#help-btn').click();
  assert(await desktop.locator('#help').isVisible());
  assert.match(await desktop.locator('#help .credits').textContent(), /Gelände, Luftbilder und Gebäude/);
  assert.equal(await desktop.locator('#help .credits a').count(),7);
  await desktop.keyboard.press('Escape');
  assert(!await desktop.locator('#help').isVisible());
  await desktop.keyboard.press('Tab');
  assert.equal(await desktop.evaluate(()=>document.activeElement.dataset.cam),'orbit');
  await desktop.keyboard.press('Shift+Slash');
  assert(await desktop.locator('#help').isVisible());
  assert(!await desktop.evaluate(()=>app.lamps.state.hazard));
  await desktop.locator('#help-close').click();
  await desktop.locator('#ui-toggle').click();
  assert(!await desktop.locator('#rack').isVisible());
  await desktop.locator('#ui-show').click();
  assert(await desktop.locator('.rack-body').isVisible());
  await desktop.locator('#grip').click();
  assert(await desktop.locator('#snd').isVisible() && !await desktop.locator('.rack-body').isVisible());
  await desktop.locator('#grip').click();
  await desktop.setViewportSize({width:1280,height:800});
  const firstDim = await desktop.evaluate(()=>{
    const slider=document.querySelector('#illum');
    slider.value=25; slider.dispatchEvent(new Event('input'));
    return [app.lamps.state.headlights, app.lamps.state.dimmer];
  });
  assert.deepEqual(firstDim,[1,.25]);
  for(const seat of ['driver','passenger']) {
    const bad = await desktop.evaluate(seat=>{
      const a=window.app, A=a.ui.actions, T=window.THREE, failures=[];
      a.rig.setMode(seat,true);
      function check(action, ...points) {
        action(); a.tick(60); a.camera.updateMatrixWorld();
        for(const xyz of points) {
          const p=new T.Vector3(...xyz).applyMatrix4(a.car.body.matrixWorld).project(a.camera);
          if(Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))>=1) failures.push([xyz,p.toArray()]);
        }
      }
      A.wipe('off');
      check(()=>A.wipe('low'),[.24,.67,-.17],[.72,.97,0]);
      check(()=>A.toll('L'),[-.055,.53,-.048],[-.015,.82,-.77]);
      check(()=>A.toll('R'),[-.055,.53,.025],[-.015,.82,.77]);
      check(()=>A.cabin('on'),[.005,1.077,0]);
      check(()=>A.dimmer(.6),[.265,.52,-.063],[.4,.76,-.4]);
      check(()=>A.fan(2),[.35,.55,.025]);
      check(()=>A.flap('glove'),[.58,.7,.38]);
      check(()=>A.flap('visor'),[.05,1.04,-.27],[.05,1.04,.27]);
      check(()=>A.radio('power'),[.36,.64,0]);
      const menu = (selector, ...points) => {
        const button=document.querySelector(selector), hold=button.classList.contains('hold');
        check(()=>hold ? button.dispatchEvent(new PointerEvent('pointerdown')) : button.click(), ...points);
        if(hold) button.dispatchEvent(new PointerEvent('pointerup'));
        if(a.rig.mode!==seat || !a.rig.inside) failures.push([selector,'left seat']);
      };
      menu('#hbrake',[.17,.43,-.65]);
      menu('[data-gear="2"]',[.14,.53,-.02],[.1,.69,-.02]);
      menu('[data-gear="R"]',[.10,.68,-.06]);
      menu('[data-lights="2"]',[.34,.59,-.075],[.4,.76,-.4]);
      menu('#turnL',[.25,.67,-.57]);
      menu('#hazard',[.34,.59,.053]);
      menu('#turnR',[.25,.71,-.57]);
      menu('[data-lights="3"]',[.25,.69,-.57]);
      menu('#flash',[.25,.69,-.57]);
      menu('#horn',[.25,.69,-.57]);
      for (const [part,point] of [['hood',[1.4,1.25,0]],['lid',[-.94,1.02,0]]]) {
        menu('[data-panel="'+part+'"]',point);
        menu('[data-panel="'+part+'"]',point);
      }
      for (const side of ['L','R']) {
        const selector='[data-panel="door'+side+'"]', z=side==='L'?-.8:.8;
        menu(selector,[0,1.31,z]);
        const up=a.rig.pitch;
        menu(selector,[0,.75,z]);
        if(up-a.rig.pitch<.4) failures.push([selector,'did not follow the door']);
      }
      return failures;
    },seat);
    assert.deepEqual(bad,[],seat+' cockpit framing');
  }
  await desktop.evaluate(async()=>{
    const A=app.ui.actions;
    A.panel('doorL'); A.gear('3'); A.rain(1); A.trim('grey'); await A.env('night'); A.toll('L'); app.tick(120);
  });
  await desktop.locator('#reset').click();
  await desktop.waitForFunction(()=>app.env.current==='showroom');
  const defaults=await desktop.evaluate(()=>{
    app.tick(90);
    return [app.state.trim,app.state.rain,app.state.sound,app.state.radio.on,app.controls.hvac.fan,app.sim.gear,
      app.sim.ignition,app.car.doorL.latched,app.car.wipers.phase,app.car.toll.L.pos,app.lamps.state.headlights,
      app.lamps.state.dimmer,app.rig.mode,document.documentElement.lang===(/^de/i.test(navigator.language)?'de':'en')];
  });
  assert.deepEqual(defaults,['black',0,true,false,0,'N',0,true,0,0,0,.8,'orbit',true]);
  assert.deepEqual(errors,[]);console.log('Layout: both languages, header, folding and UI visibility passed.');
} finally { await browser.close(); }
