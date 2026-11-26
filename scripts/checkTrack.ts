/**
 * Headless track sanity check: `npm run check:track`
 * Prints geometry stats, fails (exit 1) on self-intersection / kinks / twists,
 * and verifies grid projection agrees with brute force on random points.
 */
import * as THREE from 'three';
import { SplineTrack, createProjection } from '../src/track/SplineTrack.ts';
import { TRACKS, TRAINING_TRACK } from '../src/track/trackLayout.ts';

let allOk = true;
let track = new SplineTrack(600);
for (const def of [...TRACKS, TRAINING_TRACK]) {
  track = new SplineTrack(600, def);
  const v = track.validate();
  console.log(`Track validation: ${def.name}`);
  console.log(`  length           ${v.length.toFixed(1)} m`);
  console.log(`  min radius       ${v.minRadius.toFixed(1)} m  (t=${v.minRadiusT.toFixed(3)})`);
  console.log(`  max bank         ${v.maxBankDeg.toFixed(1)}°`);
  console.log(`  max grade        ${v.maxGradePct.toFixed(1)} %`);
  console.log(`  max frame twist  ${v.maxFrameTwistDeg.toFixed(2)}° / sample`);
  console.log(
    `  min clearance    ${v.minClearance.toFixed(1)} m (need > ${v.requiredClearance.toFixed(1)})  at t=${v.minClearanceT.map((x) => x.toFixed(3)).join(' & ')}`,
  );

  // Projection correctness: grid vs brute force on random on-track points.
  const proj = createProjection();
  const p = new THREE.Vector3();
  let mismatches = 0;
  let maxErr = 0;
  const trials = 5000;
  for (let k = 0; k < trials; k++) {
    const t = Math.random();
    const lat = (Math.random() * 2 - 1) * 11;
    track.pointAt(t, lat, p, Math.random() * 2);
    track.project(p, proj);
    let dt = Math.abs(proj.t - t);
    dt = Math.min(dt, 1 - dt);
    maxErr = Math.max(maxErr, Math.abs(proj.lateral - lat));
    if (dt * track.length > 1.5) mismatches++;
  }
  console.log(`  projection       ${trials - mismatches}/${trials} correct, max lateral err ${maxErr.toFixed(3)} m`);

  const okT = v.ok && mismatches === 0;
    allOk &&= okT;
  console.log(okT ? '✅ Track OK\n' : '❌ Track FAILED checks\n');

}
const ok = allOk;

if (process.argv.includes('--dump')) {
  const rows: string[] = [];
  for (let i = 0; i < track.samples; i++) {
    rows.push(
      [0, 1, 2].map((c) => track.pos[i * 3 + c].toFixed(2)).join(',') +
        `,${track.halfWidth[i].toFixed(2)},${track.bank[i].toFixed(3)}`,
    );
  }
  const fs = await import('node:fs');
  fs.writeFileSync(process.argv[process.argv.indexOf('--dump') + 1], rows.join('\n'));
}
process.exit(ok ? 0 : 1);
