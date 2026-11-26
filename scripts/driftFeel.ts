/**
 * Drift-feel probe: `node scripts/driftFeel.ts`
 * A simple "human-like" driver drifts from many points on the track and steers
 * to stay off the walls (into the drift when drifting wide, counter-steer when
 * the wall gets close). Reports how often it reaches ORANGE / ULTRA before the
 * drift dies, and the turn radius at neutral / counter / into steer.
 */
import { SplineTrack } from '../src/track/SplineTrack.ts';
import { KartPhysics, KartEvent, createInput, DEFAULT_TUNING } from '../src/physics/KartPhysics.ts';

const track = new SplineTrack(600);
const tu = DEFAULT_TUNING;
// Optional overrides for tuning sweeps: --driftBase 0.6 --driftRange 0.4 …
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i].replace(/^--/, '') as keyof typeof tu;
  if (key in tu) (tu as unknown as Record<string, number>)[key] = Number(argv[i + 1]);
}
const v = tu.maxSpeed;
const sf = Math.min(1, v / 6) * (1 - 0.35); // speedFactor at top speed
for (const [name, into] of [['counter', -1], ['neutral', 0], ['into', 1]] as const) {
  const w = tu.turnRate * sf * (tu.driftBase + tu.driftRange * into);
  console.log(`drift radius ${name.padEnd(7)} ${(v / w).toFixed(1)} m`);
}

/** Heading error vs. track tangent (rad, + = pointing right of the road). */
function angle(k: KartPhysics): number {
  const t = k.proj.tangent;
  const h = Math.atan2(t.z, t.x);
  let d = k.yaw - h;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

let orange = 0;
let ultra = 0;
let walls = 0;
const N = 60;
for (let i = 0; i < N; i++) {
  const k = new KartPhysics(track);
  k.reset(i / N, 0);
  const inp = createInput();
  // get up to speed along the centre line
  for (let s = 0; s < 240; s++) {
    inp.throttle = 1;
    inp.steer = Math.max(-1, Math.min(1, -k.proj.lateral * 0.25 + (track.curvature[k.proj.index] * 25)));
    inp.hop = false;
    k.step(inp, 1 / 60);
  }
  // pick drift direction from upcoming curvature (like a player would)
  const ahead = track.curvature[(k.proj.index + 12) % track.samples];
  const dir = ahead >= 0 ? 1 : -1;
  let best = 0;
  let hitWall = false;
  for (let s = 0; s < 60 * 3; s++) {
    // steer: aim to keep lateral offset near 0 using drift intensity
    const lat = k.proj.lateral; // + = right
    if (s < 3 || !k.isDrifting) {
      inp.steer = dir;
    } else {
      // Competent player: pick drift intensity so the arc matches the road,
      // plus a correction back toward the centre line.
      const kAhead = track.curvature[(k.proj.index + 5) % track.samples];
      const needYaw = kAhead * k.speed - lat * 0.06 - Math.sin(angle(k)) * 1.5;
      const sfNow = Math.min(1, k.speed / 6) * (1 - 0.35 * Math.min(1, k.speed / tu.maxSpeed));
      const x = needYaw / (k.driftDir * tu.turnRate * sfNow);
      inp.steer = Math.max(-1, Math.min(1, ((x - tu.driftBase) / tu.driftRange) * k.driftDir));
    }
    inp.throttle = 1;
    inp.hop = true;
    k.step(inp, 1 / 60);
    const e = k.consumeEvents();
    if (e & KartEvent.WALL && k.lastWallImpact > 3) hitWall = true;
    best = Math.max(best, k.driftStage);
    if (s > 40 && !k.isDrifting) break;
  }
  if (best >= 1) orange++;
  if (best >= 2) ultra++;
  if (hitWall) walls++;
}
console.log(`reached ORANGE ${((orange / N) * 100).toFixed(0)}%  ULTRA ${((ultra / N) * 100).toFixed(0)}%  hard wall hit ${((walls / N) * 100).toFixed(0)}%  (thresholds ${tu.miniTurbo1}/${tu.miniTurbo2} s)`);
