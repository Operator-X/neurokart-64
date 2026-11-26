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
import { TelemetryHUD, type MPView } from './ui/TelemetryHUD.ts';
import { DEFAULT_ROSTER, Race, onlineRoster, type Racer, type RacerSpec } from './game/Race.ts';
import { Multiplayer, roomFromURL, roomLink } from './net/Multiplayer.ts';
import { RemoteKart, SEND_HZ, encodeKart } from './net/RemoteKart.ts';
import { NUM_INPUTS, NUM_RAYS, senseInto } from './ai/Sensors.ts';
import { LiveEvolution, type GenerationStats } from './ai/LiveEvolution.ts';
import { GhostView } from './render/GhostView.ts';
import { AudioEngine } from './audio/AudioEngine.ts';

const app = document.getElementById('app')!;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 4000);
const pipeline = new RenderPipeline(app, scene, camera);

// --- World
const track = new SplineTrack(600);
const trackVisual = buildTrackMesh(track);
scene.add(trackVisual.group);
const trackBox = new THREE.Box3().setFromObject(trackVisual.group);
const center = trackBox.getCenter(new THREE.Vector3());
const trackSpan = trackBox.getSize(new THREE.Vector3()).length();
const env = createEnvironment(scene, center);
const sparks = new SparkSystem(scene);

// --- Race: 3 pre-trained neural rivals + the player (or 1v1 online: player + remote)
let race!: Race;
let meshes: KartMesh[] = [];
let player!: Racer;
let rivals: Racer[] = []; // AI-driven karts
let remoteRacer: Racer | null = null;
let manualFocus: Racer | null = null;

function buildRace(roster: RacerSpec[]): void {
  for (const m of meshes) scene.remove(m.root);
  race = new Race(track, roster);
  meshes = race.racers.map((r) => {
    const mesh = new KartMesh(r.spec.colors, sparks);
    if (!r.spec.isPlayer) mesh.root.add(makeNameTag(r.spec.name, r.spec.colors.body));
    scene.add(mesh.root);
    return mesh;
  });
  player = race.player!;
  rivals = race.racers.filter((r) => !r.spec.isPlayer && !r.spec.isRemote);
  remoteRacer = race.racers.find((r) => r.spec.isRemote) ?? null;
  manualFocus = null;
}
buildRace(DEFAULT_ROSTER);

const chase = new ChaseCamera(camera);
chase.snap(player.kart, player.kart.position);

// --- Explainable-AI overlay: lidar of the focused rival (bright) + what the
// same sensors read from the player's kart (dim).
const focusLidar = new LidarViz(scene, 1);
const playerLidar = new LidarViz(scene, 0.45);
const playerSense = new Float32Array(NUM_INPUTS);
const playerRays = new Float32Array(NUM_RAYS);
let telemetryOn = true;

/** Default focus: the best-placed AI kart (online: the remote rival). */
function focusRacer(): Racer {
  if (manualFocus) return manualFocus;
  return race.standings().find((r) => !r.spec.isPlayer && !r.spec.isRemote) ?? remoteRacer ?? player;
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
  remote.reset();
  chase.snap(player.kart, player.kart.position);
}
function setTelemetry(on: boolean): void {
  telemetryOn = on;
  focusLidar.visible = on;
  playerLidar.visible = on && !learnMode;
  hud.setTelemetry(on);
}
function cycleFocus(): void {
  if (rivals.length === 0) return;
  const cur = focusRacer();
  manualFocus = rivals[(rivals.indexOf(cur) + 1) % rivals.length];
}

// --- "Watch AI Learn": live neuroevolution of 20 ghost karts
const SPEEDS = [1, 10, 40];
let evo: LiveEvolution | null = null; // created on first open
const ghosts = new GhostView(20);
scene.add(ghosts.group);
let learnMode = false;
let learnSpeed = 10;
let learnFollow = false;
let learnAcc = 0;
let genPause = 0;
let camAngle = -0.6;
let followYaw = 0;
let milestone = 0; // 1 = someone completed a lap, 2 = someone finished both laps

function setLearn(on: boolean): void {
  if (on === learnMode || inspector.active) return;
  if (on && remoteRacer) {
    hud.toast('LEAVE THE 1v1 ROOM FIRST');
    return;
  }
  learnMode = on;
  if (on && hud.splashVisible) hud.hideSplash();
  if (on && !evo) evo = new LiveEvolution(track);
  hud.setLearnMode(on);
  ghosts.visible = on;
  for (const m of meshes) m.root.visible = !on;
  playerLidar.visible = telemetryOn && !on;
  if (on) {
    followYaw = evo!.leader().kart.yaw;
  } else {
    camera.fov = 65;
    camera.updateProjectionMatrix();
    chase.snap(player.kart, player.kart.position);
  }
}
function onGeneration(s: GenerationStats): void {
  ghosts.resetTrails();
  if (milestone < 2 && s.finishers > 0) {
    milestone = 2;
    hud.flash(`GEN ${s.generation + 1}: FIRST FINISH`, 1.8);
  } else if (milestone < 1 && s.bestLaps > 0) {
    milestone = 1;
    hud.flash(`GEN ${s.generation + 1}: FIRST LAP`, 1.8);
  }
}
function raceEvolved(): void {
  const last = evo?.history.at(-1);
  if (!last) return;
  race.setRivalBrains(last.top, `G${last.generation + 1}`);
  setLearn(false);
  restartRace();
  hud.toast(`GEN ${last.generation + 1} BRAINS`);
}
function racePretrained(): void {
  race.setRivalBrains(null);
  setLearn(false);
  restartRace();
}
function toggleLearnCam(): void {
  learnFollow = !learnFollow;
  if (evo) followYaw = evo.leader().kart.yaw;
}

// --- 1v1 online (PeerJS): each side simulates its own kart, streams it at 25 Hz
const net = new Multiplayer();
const remote = new RemoteKart();
let mpOpen = false;
let copied = false;
let epoch = 0; // race instance id, so stale snapshots from a previous race are ignored
let sendTimer = 0;
let sendEvents = 0;
const SP_HINT = 'The neural net has taken your wheel. Press <kbd>Enter</kbd> to race again.';

function mpView(): MPView {
  return {
    open: mpOpen,
    state: net.state,
    code: net.code,
    link: net.code ? roomLink(net.code) : '',
    isHost: net.isHost,
    ping: net.ping,
    error: net.error,
    copied,
  };
}
function refreshMP(): void {
  hud.renderMP(mpView());
}
function clearRoomParam(): void {
  if (location.search) history.replaceState(null, '', location.pathname);
}
function goOnline(): void {
  if (learnMode) setLearn(false);
  if (hud.splashVisible) hud.hideSplash();
  buildRace(onlineRoster(net.isHost));
  remote.reset();
  epoch = 0;
  chase.snap(player.kart, player.kart.position);
  hud.resultsHint = net.isHost
    ? 'Press <kbd>Enter</kbd> for a rematch.'
    : 'The neural net has taken your wheel. Waiting for the host to start a rematch…';
  mpOpen = true;
}
function goOffline(msg: string): void {
  buildRace(DEFAULT_ROSTER);
  remote.reset();
  chase.snap(player.kart, player.kart.position);
  hud.resultsHint = SP_HINT;
  hud.toast(msg.toUpperCase());
}
net.onStateChange = () => {
  if (net.connected && !remoteRacer) goOnline();
  else if (!net.connected && remoteRacer) goOffline(net.error || 'Left the room');
  refreshMP();
};
net.onMessage = (m) => {
  if (m.t === 'start') {
    epoch = m.e;
    restartRace();
    mpOpen = false;
    refreshMP();
  } else if (m.t === 's') {
    if (m.d[20] === epoch) remote.push(m.d);
  }
};
function hostStart(): void {
  if (!net.isHost || !net.connected) return;
  epoch++;
  net.send({ t: 'start', e: epoch });
  restartRace();
  mpOpen = false;
  refreshMP();
}
function mpAction(act: string): void {
  switch (act) {
    case 'create':
      clearRoomParam();
      copied = false;
      mpOpen = true;
      void net.host();
      break;
    case 'copy':
      void navigator.clipboard?.writeText(roomLink(net.code)).then(() => {
        copied = true;
        refreshMP();
      });
      break;
    case 'start':
      hostStart();
      break;
    case 'leave':
      clearRoomParam();
      mpOpen = false;
      net.leave();
      break;
    case 'close':
      mpOpen = false;
      break;
  }
  refreshMP();
}

// --- Procedural audio (unlocked by the first key press / click)
const audio = new AudioEngine();
for (const ev of ['keydown', 'pointerdown'] as const) window.addEventListener(ev, () => audio.unlock(), { capture: true });
let lastBeep = 99; // countdown number last beeped
let finishSounded = false;
function toggleMute(): void {
  audio.unlock();
  hud.setMuted(audio.toggleMute());
}

const hud = new TelemetryHUD({
  toggleMute,
  toggleMP: () => {
    mpOpen = !mpOpen;
    refreshMP();
  },
  mpAction,
  toggleTelemetry: () => setTelemetry(!telemetryOn),
  openLearn: () => setLearn(!learnMode),
  learnRace: raceEvolved,
  learnPretrained: racePretrained,
  learnSpeed: () => (learnSpeed = SPEEDS[(SPEEDS.indexOf(learnSpeed) + 1) % SPEEDS.length]),
  learnCam: toggleLearnCam,
  learnReset: () => {
    evo?.reset();
    ghosts.resetTrails();
    milestone = 0;
    genPause = 0;
  },
  toggleTech: () => hud.setTechOpen(!hud.techOpen),
  cycleFocus,
  start: startRace,
});
setTelemetry(true);
hud.setMuted(audio.muted);

keyboard.on('Enter', () => {
  if (learnMode) return;
  if (remoteRacer) {
    if (net.isHost) hostStart();
    else hud.toast('HOST STARTS THE RACE');
    return;
  }
  if (hud.splashVisible || race.phase === 'ready') startRace();
  else restartRace();
});
keyboard.on('KeyT', () => setTelemetry(!telemetryOn));
keyboard.on('KeyL', () => setLearn(!learnMode));
keyboard.on('KeyC', () => {
  if (learnMode) toggleLearnCam();
});
keyboard.on('Slash', () => hud.setTechOpen(!hud.techOpen));
keyboard.on('KeyN', toggleMute);
keyboard.on('KeyM', () => {
  if (learnMode || inspector.active) return;
  mpOpen = !mpOpen;
  refreshMP();
});
keyboard.on('Escape', () => {
  if (hud.techOpen) hud.setTechOpen(false);
  else if (mpOpen) mpAction('close');
  else setLearn(false);
});
keyboard.on('KeyV', () => {
  if (!learnMode) cycleFocus();
});
keyboard.on('KeyR', () => {
  if (inspector.active || learnMode || race.phase !== 'racing') return;
  player.kart.respawn();
  chase.snap(player.kart, player.kart.position);
});
keyboard.on('KeyB', () => {
  pipeline.bloomEnabled = !pipeline.bloomEnabled;
});
keyboard.on('KeyO', () => {
  if (learnMode) return;
  inspector.setActive(!inspector.active);
  hud.setVisible(!inspector.active);
  focusLidar.visible = playerLidar.visible = telemetryOn && !inspector.active;
  if (!inspector.active) {
    camera.fov = 65;
    camera.updateProjectionMatrix();
    chase.snap(player.kart, player.kart.position);
  }
});

// Arriving via a shared ?room=CODE link: skip the title card and join.
const joinCode = roomFromURL();
if (joinCode) {
  hud.hideSplash();
  mpOpen = true;
  void net.join(joinCode);
}
refreshMP();

// --- Fixed-timestep simulation with render interpolation
const timer = new THREE.Timer();
timer.connect(document);
let accumulator = 0;

pipeline.renderer.setAnimationLoop((time) => {
  timer.update(time);
  const dt = Math.min(timer.getDelta(), 0.1);
  const elapsed = timer.getElapsed();

  if (learnMode && evo) {
    stepLearn(evo, dt, elapsed);
    return;
  }

  if (remoteRacer) {
    remote.apply(remoteRacer.kart, dt);
    remoteRacer.events |= remote.events;
    remote.events = 0;
    if (remote.finishTime > 0 && remoteRacer.finishPlace === 0) race.remoteFinished(remoteRacer, remote.finishTime);
  }

  accumulator += dt;
  let steps = 0;
  while (accumulator >= PHYSICS_DT && steps < 6) {
    keyboard.read(input);
    if (inspector.active || hud.techOpen || mpOpen) {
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
      sendEvents |= r.events;
      audio.events(r.events, r.kart);
      if (r.events & KartEvent.LAP && r.finishPlace === 0) audio.lapChime(r.kart.lap.lapsCompleted === 2);
      if (r.events & KartEvent.BOOST) chase.kick(r.kart.boostStage === 2 ? 1 : 0.6);
      if (r.events & KartEvent.LAP && r.finishPlace === 0) {
        hud.flash(r.kart.lap.lapsCompleted === 2 ? 'FINAL LAP!' : `LAP ${r.kart.lap.lapsCompleted + 1}`);
      }
    }
    r.events = 0;
    mesh.update(r.kart, alpha, dt, elapsed);
  }

  if (net.connected) {
    sendTimer += dt;
    if (sendTimer >= 1 / SEND_HZ) {
      sendTimer %= 1 / SEND_HZ;
      const d = encodeKart(player.kart, sendEvents, player.finishTime);
      d.push(epoch);
      net.send({ t: 's', d });
      sendEvents = 0;
    }
  }

  // Audio: engine/screech follow the player's kart; countdown + finish cues.
  audio.update(player.kart);
  if (race.phase === 'countdown') {
    const n = Math.ceil(race.countdown);
    if (n <= 3 && n < lastBeep) audio.countdownBeep(false);
    lastBeep = n;
  } else if (race.phase === 'racing' && lastBeep <= 3) {
    audio.countdownBeep(true);
    lastBeep = 99;
  } else if (race.phase === 'ready') {
    lastBeep = 99;
  }
  if (player.finishPlace > 0 && !finishSounded) {
    finishSounded = true;
    audio.fanfare(race.positionOf(player) === 1);
  } else if (player.finishPlace === 0) {
    finishSounded = false;
  }

  const focus = focusRacer();
  if (telemetryOn && !inspector.active) {
    const fk = focus.kart;
    // Before GO the agents aren't acting yet (and an online rival is human):
    // run the net on its sensors anyway, i.e. "what our AI would do in that seat".
    if (race.phase === 'ready' || race.phase === 'countdown' || focus.spec.isRemote) {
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

/** One render frame of "Watch AI Learn" (the race is paused meanwhile). */
function stepLearn(evo: LiveEvolution, dt: number, elapsed: number): void {
  if (genPause > 0) {
    genPause -= dt;
  } else {
    learnAcc += dt * learnSpeed;
    const t0 = performance.now();
    while (learnAcc >= PHYSICS_DT) {
      learnAcc -= PHYSICS_DT;
      const stats = evo.step();
      if (stats) {
        onGeneration(stats);
        genPause = 0.6;
        learnAcc = 0;
        break;
      }
      if (performance.now() - t0 > 10) {
        learnAcc = 0; // CPU budget: never let the sim starve rendering
        break;
      }
    }
  }
  audio.update(null);
  const leader = evo.leader();
  ghosts.update(evo, leader);
  if (telemetryOn) {
    const k = leader.kart;
    focusLidar.update(k, k.position, k.yaw, leader.agent.rayDist);
  }

  if (learnFollow) {
    // Rigidly attached (a spring can't keep up at 10–40× sim speed); only the
    // heading is smoothed so leader swaps and drifts don't whip the view.
    const k = leader.kart;
    followYaw = lerpAngle(followYaw, k.yaw, 1 - Math.exp(-dt * 3));
    const cx = Math.cos(followYaw);
    const cz = Math.sin(followYaw);
    camera.position.set(k.position.x - cx * 15, k.position.y + 7.5, k.position.z - cz * 15);
    camera.lookAt(k.position.x + cx * 8, k.position.y + 1, k.position.z + cz * 8);
    if (camera.fov !== 62) {
      camera.fov = 62;
      camera.updateProjectionMatrix();
    }
  } else {
    camAngle += dt * 0.04;
    const r = trackSpan * 0.32;
    camera.position.set(center.x + Math.cos(camAngle) * r, center.y + trackSpan * 0.86, center.z + Math.sin(camAngle) * r);
    camera.lookAt(center);
    if (camera.fov !== 50) {
      camera.fov = 50;
      camera.updateProjectionMatrix();
    }
  }
  hud.updateLearn(evo, leader, dt, {
    speed: learnSpeed,
    camLabel: learnFollow ? 'Follow leader' : 'Overview',
    pausedFor: genPause,
  });
  sparks.update(dt);
  trackVisual.update(elapsed);
  env.update(elapsed, camera);
  pipeline.render();
}

// Dev-only handle for debugging from the console (stripped from production builds).
if (import.meta.env.DEV) Object.assign(window, { __nk: { audio, get race() { return race; } } });
