/**
 * Jump tuning check: `node scripts/jumpCheck.ts`
 * For every jump on every track, drives a kart at the ramp at the speeds that
 * matter and checks the jump demands exactly what it advertises:
 *   needs 'speed' → clears at top speed, falls just below ~25 m/s (lifted off)
 *   needs 'ultra' → falls at top speed and with an orange boost, clears with ULTRA
 */
import { SplineTrack, type TrackJump } from '../src/track/SplineTrack.ts';
import { TRACKS } from '../src/track/trackLayout.ts';
import { KartEvent, KartPhysics, createInput } from '../src/physics/KartPhysics.ts';

function attempt(track: SplineTrack, j: TrackJump, speed: number, mult: number, dur: number, throttle: number, runUp = 25): string {
  const k = new KartPhysics(track);
  k.reset((j.rampStartS - runUp) / track.length, 0);
  k.vx = Math.cos(k.yaw) * speed;
  k.vz = Math.sin(k.yaw) * speed;
  k.boostMult = mult;
  k.boostTimer = dur;
  const inp = createInput();
  inp.throttle = throttle;
  let launched = 0;
  for (let s = 0; s < 300; s++) {
    // Keep to the centre line like a player would (no effect while airborne).
    const t = k.proj.tangent;
    let he = k.yaw - Math.atan2(t.z, t.x);
    he = Math.atan2(Math.sin(he), Math.cos(he));
    inp.steer = Math.max(-1, Math.min(1, -k.proj.lateral * 0.15 - he * 2));
    k.step(inp, 1 / 60);
    const e = k.consumeEvents();
    if (e & KartEvent.HOP && !launched) launched = k.speed;
    if (e & KartEvent.FALL) return `fell (launch ${launched.toFixed(1)} m/s)`;
    if (e & KartEvent.LAND && launched) return `cleared by ${(k.proj.s - j.gapEndS).toFixed(1)} m (launch ${launched.toFixed(1)} m/s)`;
  }
  return 'no result';
}

let ok = true;
for (const def of TRACKS) {
  const track = new SplineTrack(600, def);
  track.jumps.forEach((j, n) => {
    const top = new KartPhysics(track).tuning.maxSpeed;
    const cases: [string, number, number, number, number, boolean, number?][] =
      j.needs === 'speed'
        ? [
            ['top speed', top, 0, 0, 1, true],
            ['lifted 24 m/s', 24.5, 0, 0, 0, false, 1],
          ]
        : [
            ['top speed', top, 0, 0, 1, false],
            ['orange', top * 1.25, 0.25, 1.1, 1, false],
            ['ULTRA', top * 1.4, 0.4, 1.6, 1, true],
          ];
    for (const [name, v, mult, dur, thr, shouldClear, runUp] of cases) {
      const r = attempt(track, j, v, mult, dur, thr, runUp);
      const pass = r.startsWith('cleared') === shouldClear;
      ok &&= pass;
      console.log(`${pass ? '✅' : '❌'} ${def.name} jump ${n + 1} (${j.needs}, gap ${(j.gapEndS - j.lipS).toFixed(0)} m) ${name.padEnd(12)} → ${r}`);
    }
  });
}
process.exit(ok ? 0 : 1);
