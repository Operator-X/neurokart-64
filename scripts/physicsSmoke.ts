/**
 * Headless physics smoke test: `node scripts/physicsSmoke.ts`
 *  1. Pure-pursuit bot drives 3 laps → checks lap counting + barrier stability.
 *  2. Scripted hop → drift → hold → release sequences → checks mini-turbo stages.
 *  3. Head-on wall ram → checks restitution keeps the kart inside the barrier.
 */
import { SplineTrack } from '../src/track/SplineTrack.ts';
import { KartPhysics, KartEvent, PHYSICS_DT, angleDelta, createInput } from '../src/physics/KartPhysics.ts';
import { TRACK_CURB_WIDTH } from '../src/track/trackLayout.ts';
import * as THREE from 'three';

const track = new SplineTrack(600);
let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '✅' : '❌'} ${msg}`);
  if (!ok) failures++;
};

// --- 1. Pure-pursuit laps ----------------------------------------------------
{
  const kart = new KartPhysics(track);
  kart.reset(1 - 10 / track.length);
  const input = createInput();
  const target = new THREE.Vector3();
  let maxLat = 0;
  let steps = 0;
  let laps = 0;
  const lapTimes: number[] = [];
  while (laps < 3 && steps < 60 * 400) {
    const look = 14 + kart.speed * 0.5;
    track.pointAt(kart.proj.t + look / track.length, 0, target);
    const want = Math.atan2(target.z - kart.position.z, target.x - kart.position.x);
    input.steer = THREE.MathUtils.clamp(angleDelta(want, kart.yaw) * 2.5, -1, 1);
    input.throttle = Math.abs(input.steer) > 0.9 && kart.speed > 24 ? 0 : 1;
    kart.step(input, PHYSICS_DT);
    const e = kart.consumeEvents();
    if (e & KartEvent.LAP) {
      laps++;
      lapTimes.push(kart.lap.lastLapTime);
    }
    maxLat = Math.max(maxLat, Math.abs(kart.proj.lateral) - (kart.proj.halfWidth + TRACK_CURB_WIDTH));
    steps++;
  }
  check(laps === 3, `bot completed ${laps}/3 laps in ${(steps * PHYSICS_DT).toFixed(1)} s`);
  console.log(`   lap times: ${lapTimes.map((t) => t.toFixed(2)).join(' / ')} s, wall hits ${kart.wallHits}`);
  check(maxLat <= 0.01, `never left the barrier (max overshoot ${maxLat.toFixed(3)} m)`);
}

// --- 2. Hop / drift / mini-turbo ---------------------------------------------
function driftTest(holdSeconds: number, steer: number): { stage: number; boosted: boolean; peak: number; base: number } {
  const kart = new KartPhysics(track);
  kart.reset(0.02);
  kart.barriers = false;
  const input = createInput();
  input.throttle = 1;
  for (let i = 0; i < 60 * 3; i++) kart.step(input); // get up to speed on the straight
  const base = kart.speed;
  input.hop = true;
  input.steer = steer;
  let stage = 0;
  let boosted = false;
  for (let i = 0; i < Math.round(holdSeconds * 60) + 30; i++) {
    kart.step(input);
    stage = Math.max(stage, kart.driftStage);
  }
  input.hop = false;
  input.steer = 0;
  kart.step(input);
  boosted = (kart.consumeEvents() & KartEvent.BOOST) !== 0;
  let peak = 0;
  for (let i = 0; i < 30; i++) {
    kart.step(input);
    peak = Math.max(peak, kart.speed);
  }
  return { stage, boosted, peak, base };
}
{
  const short = driftTest(0.4, 0.6);
  check(short.stage === 0 && !short.boosted, `short drift (0.4 s): stage ${short.stage}, no boost`);
  const mt = driftTest(0.85, 0.0001 + 0.6);
  check(mt.stage === 1 && mt.boosted, `0.85 s drift: stage ${mt.stage} (ORANGE), boost=${mt.boosted}, ${mt.base.toFixed(1)}→${mt.peak.toFixed(1)} m/s`);
  const ultra = driftTest(1.6, 0.6);
  check(ultra.stage === 2 && ultra.boosted, `1.6 s drift: stage ${ultra.stage} (ULTRA), boost=${ultra.boosted}, ${ultra.base.toFixed(1)}→${ultra.peak.toFixed(1)} m/s`);
  check(ultra.peak > mt.peak, 'ultra mini-turbo is stronger than orange');

  // Counter-steer widens the arc: compare yaw rates.
  const k = new KartPhysics(track);
  k.reset(0.02);
  k.barriers = false;
  const inp = createInput();
  inp.throttle = 1;
  for (let i = 0; i < 180; i++) k.step(inp);
  inp.hop = true;
  inp.steer = 1;
  for (let i = 0; i < 40; i++) k.step(inp);
  const driftDir = k.driftDir;
  for (let i = 0; i < 10; i++) k.step(inp);
  const into = k.yawRate;
  inp.steer = -1;
  for (let i = 0; i < 20; i++) k.step(inp);
  const counter = k.yawRate;
  check(
    driftDir === 1 && into > counter && counter > 0,
    `drift right: into-steer yaw rate ${into.toFixed(2)} > counter-steer ${counter.toFixed(2)} > 0 (still drifting: ${k.driftDir === 1})`,
  );
}

// --- 3. Wall ram ---------------------------------------------------------------
{
  const kart = new KartPhysics(track);
  kart.reset(0.05);
  kart.yaw += Math.PI / 2; // face the right-hand wall
  const input = createInput();
  input.throttle = 1;
  let hits = 0;
  let maxImpact = 0;
  for (let i = 0; i < 60 * 4; i++) {
    kart.step(input);
    if (kart.consumeEvents() & KartEvent.WALL) {
      hits++;
      maxImpact = Math.max(maxImpact, kart.lastWallImpact);
    }
  }
  const inside = Math.abs(kart.proj.lateral) <= kart.proj.halfWidth + TRACK_CURB_WIDTH;
  check(hits > 0 && inside, `wall ram: ${hits} impacts (max ${maxImpact.toFixed(1)} m/s), kart stayed inside`);
}

console.log(failures === 0 ? '\nAll physics checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
