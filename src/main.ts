import * as THREE from 'three';
import './style.css';
import { SplineTrack } from './track/SplineTrack.ts';
import { buildTrackMesh } from './render/TrackMesh.ts';
import { createEnvironment } from './render/Environment.ts';
import { RenderPipeline } from './render/RenderPipeline.ts';
import { TrackInspector } from './ui/TrackInspector.ts';
import { KartEvent, PHYSICS_DT, createInput, lerpAngle } from './physics/KartPhysics.ts';
import { KartMesh, makeNameTag } from './render/KartMesh.ts';
import { SparkSystem } from './render/Particles.ts';
import { ChaseCamera } from './render/ChaseCamera.ts';
import { LidarViz } from './render/LidarViz.ts';
import { KeyboardInput } from './ui/Input.ts';
import { TelemetryHUD } from './ui/TelemetryHUD.ts';
import { Race, type Racer } from './game/Race.ts';
import { NUM_INPUTS, NUM_RAYS, senseInto } from './ai/Sensors.ts';

const app = document.getElementById('app')!;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 4000);
const pipeline = new RenderPipeline(app, scene, camera);

// --- World
const track = new SplineTrack(600);
const trackVisual = buildTrackMesh(track);
scene.add(trackVisual.group);
const center = new THREE.Box3().setFromObject(trackVisual.group).getCenter(new THREE.Vector3());
const env = createEnvironment(scene, center);
const sparks = new SparkSystem(scene);

// --- Race: 3 pre-trained neural rivals + the player
const race = new Race(track);
const meshes = race.racers.map((r) => {
  const mesh = new KartMesh(r.spec.colors, sparks);
  if (!r.spec.isPlayer) mesh.root.add(makeNameTag(r.spec.name, r.spec.colors.body));
  scene.add(mesh.root);
  return mesh;
});
const player = race.player!;
const rivals = race.racers.filter((r) => !r.spec.isPlayer);

const chase = new ChaseCamera(camera);
chase.snap(player.kart, player.kart.position);

// --- Explainable-AI overlay: lidar of the focused rival (bright) + what the
// same sensors read from the player's kart (dim).
const focusLidar = new LidarViz(scene, 1);
const playerLidar = new LidarViz(scene, 0.45);
const playerSense = new Float32Array(NUM_INPUTS);
const playerRays = new Float32Array(NUM_RAYS);
let manualFocus: Racer | null = null;
let telemetryOn = true;

/** Default focus: the best-placed AI kart. */
function focusRacer(): Racer {
  if (manualFocus) return manualFocus;
  return race.standings().find((r) => !r.spec.isPlayer) ?? rivals[0];
}

// --- UI
const keyboard = new KeyboardInput();
const input = createInput();
const inspector = new TrackInspector(track, scene, camera, pipeline.renderer.domElement);

function startRace(): void {
  if (hud.splashVisible) hud.hideSplash();
  if (race.phase === 'ready') race.start();
}
function restartRace(): void {
  race.reset();
  chase.snap(player.kart, player.kart.position);
}
function setTelemetry(on: boolean): void {
  telemetryOn = on;
  focusLidar.visible = on;
  playerLidar.visible = on;
  hud.setTelemetry(on);
}
function cycleFocus(): void {
  const cur = focusRacer();
  manualFocus = rivals[(rivals.indexOf(cur) + 1) % rivals.length];
}

const hud = new TelemetryHUD({
  toggleTelemetry: () => setTelemetry(!telemetryOn),
  openLearn: () => hud.toast('LIVE NEUROEVOLUTION: COMING SOON'),
  toggleTech: () => hud.setTechOpen(!hud.techOpen),
  cycleFocus,
  start: startRace,
});
setTelemetry(true);

keyboard.on('Enter', () => {
  if (hud.splashVisible || race.phase === 'ready') startRace();
  else restartRace();
});
keyboard.on('KeyT', () => setTelemetry(!telemetryOn));
keyboard.on('KeyL', () => hud.toast('LIVE NEUROEVOLUTION: COMING SOON'));
keyboard.on('Slash', () => hud.setTechOpen(!hud.techOpen));
keyboard.on('Escape', () => hud.setTechOpen(false));
keyboard.on('KeyV', cycleFocus);
keyboard.on('KeyR', () => {
  if (inspector.active || race.phase !== 'racing') return;
  player.kart.respawn();
  chase.snap(player.kart, player.kart.position);
});
keyboard.on('KeyB', () => {
  pipeline.bloomEnabled = !pipeline.bloomEnabled;
});
keyboard.on('KeyO', () => {
  inspector.setActive(!inspector.active);
  hud.setVisible(!inspector.active);
  focusLidar.visible = playerLidar.visible = telemetryOn && !inspector.active;
  if (!inspector.active) {
    camera.fov = 65;
    camera.updateProjectionMatrix();
    chase.snap(player.kart, player.kart.position);
  }
});

// --- Fixed-timestep simulation with render interpolation
const timer = new THREE.Timer();
timer.connect(document);
let accumulator = 0;

pipeline.renderer.setAnimationLoop((time) => {
  timer.update(time);
  const dt = Math.min(timer.getDelta(), 0.1);
  const elapsed = timer.getElapsed();

  accumulator += dt;
  let steps = 0;
  while (accumulator >= PHYSICS_DT && steps < 6) {
    keyboard.read(input);
    if (inspector.active || hud.techOpen) {
      input.throttle = input.brake = input.steer = 0;
      input.hop = false;
    }
    race.step(input);
    accumulator -= PHYSICS_DT;
    steps++;
  }
  if (steps === 6) accumulator = 0; // tab was stalled; don't spiral
  const alpha = accumulator / PHYSICS_DT;

  for (const r of race.racers) {
    const mesh = meshes[r.index];
    mesh.handleEvents(r.events, r.kart);
    if (r === player) {
      if (r.events & KartEvent.BOOST) chase.kick(r.kart.boostStage === 2 ? 1 : 0.6);
      if (r.events & KartEvent.LAP && r.finishPlace === 0) {
        hud.flash(r.kart.lap.lapsCompleted === 2 ? 'FINAL LAP!' : `LAP ${r.kart.lap.lapsCompleted + 1}`);
      }
    }
    r.events = 0;
    mesh.update(r.kart, alpha, dt, elapsed);
  }

  const focus = focusRacer();
  if (telemetryOn && !inspector.active) {
    const fk = focus.kart;
    // Before GO the agents aren't acting yet; sense anyway so the overlay is live.
    if (race.phase === 'ready' || race.phase === 'countdown') {
      senseInto(fk, focus.agent.mlp.input, focus.agent.rayDist);
      focus.agent.mlp.forward();
    }
    focusLidar.update(fk, meshes[focus.index].root.position, lerpAngle(fk.prevYaw, fk.yaw, alpha), focus.agent.rayDist);
    senseInto(player.kart, playerSense, playerRays);
    playerLidar.update(
      player.kart,
      meshes[player.index].root.position,
      lerpAngle(player.kart.prevYaw, player.kart.yaw, alpha),
      playerRays,
    );
  }

  sparks.update(dt);
  if (inspector.active) inspector.update(dt);
  else chase.update(player.kart, meshes[player.index].root.position, dt);
  hud.update(race, focus, dt);

  trackVisual.update(elapsed);
  env.update(elapsed, camera);
  pipeline.render();
});
