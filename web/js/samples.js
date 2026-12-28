// End frames in the 32 kHz mono FLAC files. A single lossless decode per
// scene keeps short transients and loop boundaries free of codec padding.
export const CAR = {
  idle: 148881,
  low: 238161,
  cruise: 358859,
  load: 463355,
  engage: 473595,
  crank: 493556,
  catch: 522164,
  stop: 572852,
  key: 583572,
  relay: 590612,
  switch: 597684,
  lever: 605684,
  stalk: 622324,
  lock: 640564,
  shift: 659444,
  select: 680884,
  ratchet: 712244,
  latch: 721812,
  release: 746452,
  door: 779412,
  hood: 804372,
  lid: 830996,
  shell: 844660,
  strut: 879860,
  window: 946476,
  shut: 957260,
  horn: 1019779,
  fan: 1077761,
  room: 1263681,
  dial: 1271809,
  power: 1290337,
  staticFM: 1371331,
  seek: 1476923,
  rain: 1614523,
  roof: 1780823,
  glass: 1923223,
  rubber: 1933879,
  returnStroke: 1944471,
  sweep: 1965797,
  pump: 1981615,
  jet: 2003215,
  leaves: 2148815,
  blackbird0: 2170906,
  blackbird1: 2211421,
  robin0: 2252410,
  robin1: 2308568,
  greattit0: 2402485,
  greattit1: 2527043,
  chaffinch0: 2601924,
  chaffinch1: 2679045,
};

export const RACE = {
  asphalt: 77735,
  gravel: 262464,
  grass: 404864,
  spray: 475264,
  wind: 629916,
  skid: 666666,
  pads: 764202,
  gearbox: 812946,
  bump: 819826,
  joint: 828338,
  metal: 873586,
  car: 912210,
  stone: 944370,
  wood: 975474,
  earth: 1021746,
  straw: 1056242,
  hedge: 1102290,
  crush: 1141010,
  scrape: 1253862,
  brook: 1441862,
  chassis: 1458502,
  signal: 1480302,
  tire: 1493422,
  grit: 1510062,
  strutStop: 1533742,
  roofSlam: 1567342,
  roofSnap: 1582702,
  cow0: 1649262,
  cow1: 1711982,
};

export async function decode(ctx, file) {
  const response = await fetch(new URL('../assets/audio/' + file, import.meta.url));
  if (!response.ok) throw Error(file + ' HTTP ' + response.status);
  return ctx.decodeAudioData(await response.arrayBuffer());
}

// Offsets in ms to the main strike, past any room tone or precursor.
// Trim once at decode time, keeping the absolute FLAC cue boundaries.
const LEAD = { bump: 12, car: 271, metal: 27, stone: 53, wood: 6, earth: 18, straw: 184, hedge: 17, crush: 368 };

export async function loadSamples(ctx, cues) {
  try {
    // Keep an older cached bank from being decoded with the extended cue list.
    const data = await decode(ctx, cues === CAR ? 'car.flac' : 'race.flac?v=' + RACE.cow1);
    const samples = {}, source = data.getChannelData(0);
    // decodeAudioData resamples to the device rate. Round absolute positions
    // so fractional frames don't accumulate as we work through the file.
    let start = 0;
    for (const [name, frame] of Object.entries(cues)) {
      const end = Math.round(frame * ctx.sampleRate / 32000);
      if (end > source.length + 1) throw Error('Truncated audio at ' + name);
      if (cues === RACE && LEAD[name]) start += Math.round(LEAD[name] * ctx.sampleRate / 1000);
      const buffer = ctx.createBuffer(1, end - start, ctx.sampleRate);
      buffer.copyToChannel(source.subarray(start, end), 0);
      if (cues === RACE && LEAD[name]) {
        const d = buffer.getChannelData(0), fade = Math.round(ctx.sampleRate * 0.001);
        for (let i = 0; i < fade; i++) d[i] *= i / fade;
      }
      samples[name] = buffer;
      start = end;
    }
    return samples;
  } catch (error) {
    console.warn('Using synthesized sounds', error);
    return {};
  }
}
