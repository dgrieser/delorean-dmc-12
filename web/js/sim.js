// Vehicle systems simulation for the DMC-12: ignition & electrics, PRV ZMJ-159 2.85 L V6 (130 hp @
// 5500 rpm), cooling, lubrication, fuel (51.6 L tank). How the car moves is the business of
// race/physics.js: while a race runs it sets speed, rpm, gear, steer, throttle, brake and limiterCut
// here (`external`), and everything else goes on from those.
export const IDLE_HOT = 775, IDLE_COLD = 1150, LIMIT = 6400;

export class VehicleSim {
  constructor() {
    this.ignition = 0;          // 0 OFF, 1 ACC, 2 ON, 3 START (momentary)
    this.engine = 'off';        // off | cranking | running | stalling
    this.rpm = 0;
    this.crankT = 0;
    this.catchAt = 1.2;
    this.throttle = 0;          // pedal 0..1 (user)
    this.brake = 0;
    this.clutch = 0;            // pedal 0..1 (1 = disengaged)
    this.handbrake = 1;
    this.gear = 'N';
    this.speed = 0;             // m/s (forward +)
    this.accel = 0; this.latAccel = 0;       // what the parked body leans to; the race moves the whole car itself
    this.steer = 0;             // road wheel angle (rad), + = left
    this.odometer = 23571.4;    // km... shown in miles on the US cluster
    this.trip = 128.6;
    this.coolant = 18;          // deg C (ambient start)
    this.ambient = 18;
    this.oil = 0;               // bar
    this.volts = 12.55;
    this.battery = 12.62;
    this.fuel = 0.64;           // tank fraction
    this.loadAmps = 0;
    this.shake = 0;
    this.firingHz = 0;
    this.bulbCheck = 0;
    this.external = false;      // set by the race: it owns speed, engine speed, gear and pedals
    this.events = [];
    this.limiterCut = false;
  }

  emit(e) { this.events.push(e); }

  setIgnition(pos) {
    pos = Math.max(0, Math.min(3, pos));
    const prev = this.ignition;
    this.ignition = pos;
    if (pos >= 2 && prev < 2) { this.bulbCheck = 2.2; this.emit('ignOn'); }
    if (pos === 3 && this.engine === 'off') {
      this.engine = 'cranking'; this.crankT = 0;
      // colder engines take longer to fire (K-Jetronic cold start valve)
      this.catchAt = 0.75 + Math.max(0, (60 - this.coolant) / 60) * 0.9 + Math.random() * 0.35;
      this.emit('crank');
    }
    if (pos < 3 && this.engine === 'cranking') { this.engine = 'off'; this.emit('crankStop'); }
    if (pos < 2 && this.engine === 'running') { this.engine = 'stalling'; this.emit('stop'); }
  }

  get running() { return this.engine === 'running'; }
  get electrics() { return this.ignition >= 2; }                              // main relay: gauges, wipers, indicators
  get accessory() { return this.ignition === 1 || this.ignition === 2; }     // drops out while cranking: windows, fan, radio, mirrors

  idleTarget() {
    const w = Math.min(1, Math.max(0, (this.coolant - 20) / 60));
    return IDLE_COLD + (IDLE_HOT - IDLE_COLD) * w;
  }

  step(dt) {
    dt = Math.min(Math.max(dt, 1e-4), 0.05);
    const ig = this.ignition;
    // ---------------- engine speed
    if (this.engine === 'cranking') {
      this.crankT += dt;
      const target = 190 + 25 * Math.sin(this.crankT * 30);
      this.rpm += (target - this.rpm) * Math.min(1, dt * 8);
      if (this.crankT > this.catchAt && this.fuel > 0.005) { this.engine = 'running'; this.emit('fire'); this.rpm = 650; this.flare = 1; }
    } else if (this.engine === 'running') {
      if (!this.external) {
        // free revving: rise ~3000 rpm/s at WOT, fall ~1500 rpm/s
        const idle = this.idleTarget(), thr = this.throttle;
        const tgt = idle + thr * (LIMIT + 200 - idle) + (this.flare || 0) * 600;
        const rate = tgt > this.rpm ? 2.2 + thr * 3 : 1.4;
        this.rpm += (tgt - this.rpm) * Math.min(1, dt * rate);
        // rev limiter: fuel cut bounce
        if (this.rpm > LIMIT) { this.limiterCut = true; this.rpm -= 350; this.emit('limiter'); } else this.limiterCut = false;
      }
      this.flare = Math.max(0, (this.flare || 0) - dt * 0.9);
      if (ig < 2) { this.engine = 'stalling'; this.emit('stop'); }
    } else if (this.engine === 'stalling' || this.engine === 'off') {
      this.rpm += (0 - this.rpm) * Math.min(1, dt * 3.5);
      if (this.rpm < 20) { this.rpm = 0; this.engine = 'off'; }
    }
    this.firingHz = this.rpm / 60 * 3;
    this.shake = this.engine === 'running' ? (this.rpm < 1300 ? 1.0 : 0.5) : this.engine === 'cranking' ? 1.6 : this.rpm > 50 ? 0.8 : 0;

    // ---------------- electrics
    const lampLoad = this.loadAmps;
    let v;
    if (ig < 2) v = 0;
    else if (this.engine === 'cranking') v = this.battery - 2.3 - 0.4 * Math.sin(this.crankT * 30) ** 2;
    else if (this.engine === 'running' && this.rpm > 700) v = 14.15 - lampLoad * 0.012 + Math.max(0, 1100 - this.rpm) * -0.0006;
    else v = this.battery - lampLoad * 0.018;
    this.volts += (v - this.volts) * Math.min(1, dt * 6);
    if (this.engine === 'running') this.battery += (12.75 - this.battery) * dt * 0.01;
    else if (ig >= 1) this.battery -= lampLoad * dt * 2e-6;

    // ---------------- cooling (lumped heat capacity, thermostat at 88 C, fans above 98 C)
    const heat = this.engine === 'running' ? (6.0 + this.rpm / 1000 * 2.4 + this.throttle * 9) : 0;
    const thermostat = Math.min(1, Math.max(0, (this.coolant - 82) / 10));
    const fan = this.coolant > 98 ? 1 : 0;
    const airflow = Math.abs(this.speed) * 0.08;
    const cool = (this.coolant - this.ambient) * (0.012 + thermostat * (0.10 + airflow + fan * 0.12));
    this.coolant += (heat - cool) * dt * 0.03;     // ~5 min to operating temperature at idle

    // ---------------- lubrication (relief valve ~5 bar; thinner oil when hot)
    const visc = 1.0 + Math.max(0, (70 - this.coolant) / 70) * 0.9;
    const oilT = this.rpm > 100 ? Math.min(5.0, (0.6 + this.rpm / 1000 * 1.25) * visc) : 0;
    this.oil += (oilT - this.oil) * Math.min(1, dt * 4);

    // ---------------- fuel (BSFC-ish)
    if (this.engine === 'running') {
      const lph = 1.1 + this.rpm / 1000 * 0.6 + this.throttle * this.rpm / 1000 * 2.4;
      this.fuel = Math.max(0, this.fuel - lph / 3600 * dt / 51.6);
      if (this.fuel <= 0 && !this.external) { this.engine = 'stalling'; this.emit('stall'); }
    }

    // ---------------- distance
    if (this.external) { const km = Math.abs(this.speed) * dt / 1000; this.odometer += km; this.trip += km; }
    else this.speed = 0;
    this.bulbCheck = Math.max(0, this.bulbCheck - dt);
  }

  get speedMph() { return Math.abs(this.speed) * 2.23694; }
  get coolantF() { return this.coolant * 9 / 5 + 32; }
  get oilPsi() { return this.oil * 14.5038; }
}
