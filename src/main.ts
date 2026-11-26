import * as THREE from 'three';
import './style.css';
import { SplineTrack } from './track/SplineTrack.ts';
import { buildTrackMesh, type TrackVisual } from './render/TrackMesh.ts';
import { TRACKS, TRACKS_BY_DIFFICULTY, TRAINING_TRACK, trackById, type TrackDef } from './track/trackLayout.ts';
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
import { DEFAULT_ROSTER, Race, roomRoster, type Racer, type RacerSpec } from './game/Race.ts';
import { MAX_PLAYERS, Multiplayer, roomFromURL, roomLink, type LobbyPlayer, type NetMessage, type RoomSettings, type StartSlot } from './net/Multiplayer.ts';
import { RemoteKart, SEND_HZ, encodeKart } from './net/RemoteKart.ts';
import { NUM_INPUTS, NUM_RAYS, senseInto } from './ai/Sensors.ts';
import { LiveEvolution, type GenerationStats } from './ai/LiveEvolution.ts';
import { GhostView } from './render/GhostView.ts';
import { AudioEngine } from './audio/AudioEngine.ts';
import { rivalsBestLap } from './ai/brains.ts';
import { CinematicCamera } from './render/CinematicCamera.ts';
import { Tutorial } from './game/Tutorial.ts';
import { MainMenu, PauseMenu, TutorialPanel, type MenuInfo, type MenuItemId } from './ui/Menus.ts';

const app = document.getElementById('app')!;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 4000);
const pipeline = new RenderPipeline(app, scene, camera);

// --- Persistent settings / progress (localStorage, failure-tolerant)
const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`neurokart.${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(`neurokart.${key}`, value);
    } catch {
      /* storage blocked: progress just isn't remembered */
    }
  },
};

// --- World (rebuilt when the track changes)
let track!: SplineTrack;
let trackVisual!: TrackVisual;
const center = new THREE.Vector3();
let trackSpan = 0;

function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      mat.dispose();
    }
  });
}
function buildWorld(def: TrackDef): void {
  if (trackVisual) {
    scene.remove(trackVisual.group);
    disposeObject(trackVisual.group);
  }
  track = new SplineTrack(600, def);
  trackVisual = buildTrackMesh(track);
  scene.add(trackVisual.group);
  const box = new THREE.Box3().setFromObject(trackVisual.group);
  box.getCenter(center);
  trackSpan = box.getSize(new THREE.Vector3()).length();
}
buildWorld(trackById(store.get('track')));
const env = createEnvironment(scene, center);
const sparks = new SparkSystem(scene);

// --- Race: 3 pre-trained neural rivals + the player (or an online room: up to 4 humans + bots)
let race!: Race;
let meshes: KartMesh[] = [];
let player!: Racer;
let rivals: Racer[] = []; // AI-driven karts
/** Online karts driven by network snapshots (other humans; bots on guests). */
let remoteRacers: Racer[] = [];
let manualFocus: Racer | null = null;
let meshPositions: THREE.Vector3[] = [];
let rosterKind: 'default' | 'tutorial' | 'online' = 'default';
const TUTORIAL_ROSTER: RacerSpec[] = DEFAULT_ROSTER.filter((r) => r.isPlayer);

function buildRace(roster: RacerSpec[], kind: typeof rosterKind = 'default', laps?: number): void {
  rosterKind = kind;
  for (const m of meshes) scene.remove(m.root);
  race = new Race(track, roster, laps);
  meshes = race.racers.map((r) => {
    const mesh = new KartMesh(r.spec.colors, sparks);
    if (!r.spec.isPlayer) mesh.root.add(makeNameTag(r.spec.name, r.spec.colors.body));
    scene.add(mesh.root);
    return mesh;
  });
  meshPositions = meshes.map((m) => m.root.position);
  player = race.player!;
  rivals = race.racers.filter((r) => !r.spec.isPlayer && !r.spec.isRemote);
  remoteRacers = race.racers.filter((r) => r.spec.isRemote);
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
  return race.standings().find((r) => !r.spec.isPlayer && !r.spec.isRemote) ?? remoteRacers.at(0) ?? player;
}

// --- UI
const keyboard = new KeyboardInput();
const input = createInput();
let inspector = new TrackInspector(track, scene, camera, pipeline.renderer.domElement);

function restartRace(): void {
  race.reset();
  for (const rk of remotes.values()) rk.reset();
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
  if (on && net.inRoom) {
    hud.toast('LEAVE THE ROOM FIRST');
    return;
  }
  learnMode = on;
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
    if (learnFromMenu) {
      learnFromMenu = false;
      enterMenu();
    }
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
  learnFromMenu = false;
  setLearn(false);
  startGrandPrix({ top: last.top, label: `G${last.generation + 1}` });
  hud.toast(`GEN ${last.generation + 1} BRAINS`);
}
function racePretrained(): void {
  learnFromMenu = false;
  setLearn(false);
  startGrandPrix(null);
}
function toggleLearnCam(): void {
  learnFollow = !learnFollow;
  if (evo) followYaw = evo.leader().kart.yaw;
}

// --- Online rooms (PeerJS, up to 4, host = hub): every human simulates its own
// kart and streams 25 Hz snapshots; the host relays them and runs the bots.
const net = new Multiplayer();
/** Room slot → interpolation buffer for each remotely driven kart. */
const remotes = new Map<number, RemoteKart>();
/** Racer index → room slot for the current online race. */
let slotOfRacer: number[] = [];
let lastRoomRoster: RacerSpec[] = [];
let lastRoomLaps = 3;
let mpOpen = false;
let copied = false;
let epoch = 0; // race instance id, so stale snapshots from a previous race are ignored
let sendTimer = 0;
const sendEvents: number[] = [];
const SP_HINT = 'The neural net has taken your wheel. <kbd>Enter</kbd> race again · <kbd>Esc</kbd> menu';
const BOT_NAMES = ['AXON', 'SYNAPSE', 'DENDRITE'];
const LAP_CHOICES = [1, 2, 3, 4, 5, 0]; // 0 = random
const roomSettings: RoomSettings = { track: 'rainbow', laps: 3, bots: true };
let lobbyPlayers: LobbyPlayer[] = [];
let guestSettings: RoomSettings | null = null;

const slotName = (slot: number) => (slot === 0 ? 'HOST' : `P${slot + 1}`);
function trackLabel(id: string): string {
  return id === 'random' ? '🎲 Random' : trackById(id).name;
}
/** Lobby minimaps, computed once per circuit. */
const minimapCache = new Map<string, { d: string; sx: number; sy: number }>();
function minimapFor(id: string): { d: string; sx: number; sy: number } | null {
  if (id === 'random') return null;
  let m = minimapCache.get(id);
  if (!m) {
    m = minimapPath(id === track.def.id ? track : new SplineTrack(600, trackById(id)));
    minimapCache.set(id, m);
  }
  return m;
}
function hostLobbyPlayers(): LobbyPlayer[] {
  return net.humanSlots.map((slot) => ({ slot, name: slotName(slot) }));
}
function mpView(): MPView {
  const settings = net.isHost ? roomSettings : (guestSettings ?? roomSettings);
  const players = net.isHost ? hostLobbyPlayers() : lobbyPlayers;
  return {
    open: mpOpen,
    state: net.state,
    inRoom: net.inRoom,
    code: net.code,
    link: net.code ? roomLink(net.code) : '',
    isHost: net.isHost,
    mySlot: net.mySlot,
    ping: net.ping,
    error: net.error,
    copied,
    players,
    maxPlayers: MAX_PLAYERS,
    trackName: trackLabel(settings.track),
    trackMap: minimapFor(settings.track),
    trackInfo:
      settings.track === 'random'
        ? 'Rolled when the host starts the race'
        : `${['', 'EASY', 'MEDIUM', 'HARD', 'NIGHTMARE'][trackById(settings.track).difficulty]} · ${trackById(settings.track).tagline.replace(/^(easy|medium|hard|nightmare):\s*/i, '')}`,
    trackNightmare: settings.track !== 'random' && trackById(settings.track).walls === false,
    laps: settings.laps === 0 ? '🎲 Random' : String(settings.laps),
    bots: settings.bots,
    botNames: BOT_NAMES,
  };
}
function refreshMP(): void {
  hud.renderMP(mpView());
}
function broadcastLobby(): void {
  if (net.isHost && net.inRoom) net.send({ t: 'lobby', players: hostLobbyPlayers(), settings: { ...roomSettings } });
}
function clearRoomParam(): void {
  if (location.search) history.replaceState(null, '', location.pathname);
}

/** Every client builds the same grid from the host's start message. */
function startRoomRace(m: Extract<NetMessage, { t: 'start' }>): void {
  if (learnMode) {
    learnFromMenu = false;
    setLearn(false);
  }
  if (mode !== 'race') leaveMenuTo('race');
  setPaused(false);
  env.setMode('cosmic');
  applyTrack(trackById(m.track));
  epoch = m.e;
  const ordered = [...m.slots].sort((a, b) => a.slot - b.slot);
  slotOfRacer = ordered.map((x) => x.slot);
  lastRoomRoster = roomRoster(m.slots, net.mySlot, net.isHost);
  lastRoomLaps = m.laps;
  buildRace(lastRoomRoster, 'online', m.laps);
  race.catchUp = 0; // no rubber-banding between humans
  remotes.clear();
  for (const r of remoteRacers) remotes.set(slotOfRacer[r.index], new RemoteKart());
  sendEvents.length = 0;
  race.reset();
  chase.snap(player.kart, player.kart.position);
  hud.resultsHint = net.isHost
    ? '<kbd>Enter</kbd> back to the lobby for a rematch.'
    : 'The neural net has taken your wheel. Waiting for the host…';
  mpOpen = false;
  refreshMP();
  hud.toast(`${trackById(m.track).name.toUpperCase()} · ${m.laps} LAP${m.laps === 1 ? '' : 'S'}`);
}
function hostStart(): void {
  if (!net.isHost || !net.inRoom) return;
  const humans = net.humanSlots;
  const slots: StartSlot[] = humans.map((slot) => ({ slot, kind: 'human', name: slotName(slot) }));
  if (roomSettings.bots) {
    let b = 0;
    for (let slot = 0; slot < MAX_PLAYERS; slot++) {
      if (!humans.includes(slot)) slots.push({ slot, kind: 'bot', name: BOT_NAMES[b++ % BOT_NAMES.length] });
    }
  }
  const trackId = roomSettings.track === 'random' ? TRACKS[Math.floor(Math.random() * TRACKS.length)].id : roomSettings.track;
  const laps = roomSettings.laps === 0 ? 1 + Math.floor(Math.random() * 5) : roomSettings.laps;
  const msg: Extract<NetMessage, { t: 'start' }> = { t: 'start', e: epoch + 1, track: trackId, laps, slots };
  net.send(msg);
  startRoomRace(msg);
}
function goOffline(msg: string): void {
  hud.resultsHint = SP_HINT;
  remotes.clear();
  if (mode === 'menu') return; // enterMenu() rebuilds the attract race itself
  if (rosterKind === 'online') {
    buildRace(DEFAULT_ROSTER);
    race.toGrid();
    chase.snap(player.kart, player.kart.position);
  }
  if (msg) hud.toast(msg.toUpperCase());
}
net.onStateChange = () => {
  if (!net.inRoom && rosterKind === 'online') goOffline(net.error || 'Left the room');
  if (net.isHost && net.state === 'waiting') broadcastLobby();
  if (net.state === 'error') mpOpen = true;
  refreshMP();
};
net.onPeersChange = (left) => {
  if (left !== undefined) hud.toast(`${slotName(left)} LEFT THE ROOM`);
  else audio.ui('step');
  broadcastLobby();
  refreshMP();
};
net.onMessage = (m, from) => {
  switch (m.t) {
    case 'lobby':
      lobbyPlayers = m.players;
      guestSettings = m.settings;
      refreshMP();
      break;
    case 'start':
      if (!net.isHost) startRoomRace(m);
      break;
    case 's':
      // Host: a guest's kart → our buffer, relayed to everyone else.
      if (!net.isHost || m.d[20] !== epoch) return;
      remotes.get(from)?.push(m.d);
      net.broadcast({ t: 'S', k: [[from, m.d]] }, from);
      break;
    case 'S':
      for (const [slot, d] of m.k) if (slot !== net.mySlot && d[20] === epoch) remotes.get(slot)?.push(d);
      break;
  }
};
function hostSetting(act: string): void {
  if (!net.isHost) return;
  const ids = ['random', ...TRACKS_BY_DIFFICULTY.map((t) => t.id)];
  if (act === 'track-prev' || act === 'track-next') {
    const i = ids.indexOf(roomSettings.track);
    roomSettings.track = ids[(i + (act === 'track-next' ? 1 : ids.length - 1)) % ids.length];
  } else if (act === 'laps-prev' || act === 'laps-next') {
    const i = LAP_CHOICES.indexOf(roomSettings.laps);
    roomSettings.laps = LAP_CHOICES[(i + (act === 'laps-next' ? 1 : LAP_CHOICES.length - 1)) % LAP_CHOICES.length];
  } else if (act === 'bots') {
    roomSettings.bots = !roomSettings.bots;
  } else if (act === 'randomise') {
    roomSettings.track = TRACKS[Math.floor(Math.random() * TRACKS.length)].id;
    roomSettings.laps = 1 + Math.floor(Math.random() * 5);
  } else {
    return;
  }
  audio.ui('move');
  broadcastLobby();
}
function mpAction(act: string): void {
  switch (act) {
    case 'create':
      clearRoomParam();
      copied = false;
      mpOpen = true;
      roomSettings.track = selectedTrack.id;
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
      enterMenu();
      break;
    case 'close':
      mpOpen = false;
      break;
    default:
      hostSetting(act);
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
  const m = audio.toggleMute();
  hud.setMuted(m);
  menu.setMuted(m);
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
});
setTelemetry(true);
hud.setMuted(audio.muted);

// --- Front end: main menu (over a live attract race), pause, tutorial
type Mode = 'menu' | 'race' | 'tutorial';
let mode: Mode = 'menu';
let paused = false;
let learnFromMenu = false;
let tutEvents = 0;
let tutDoneSounded = false;
let tutorial = new Tutorial(track.length);
const cine = new CinematicCamera(camera);
const menu = new MainMenu();
const pause = new PauseMenu();
const tutPanel = new TutorialPanel();

function readPB(id: string): { race: number; lap: number } {
  try {
    return { race: 0, lap: 0, ...JSON.parse(store.get(`pb.${id}`) ?? '{}') };
  } catch {
    return { race: 0, lap: 0 };
  }
}
/** SVG path of the current track seen from above, fitted into a 220×120 box. */
function minimapPath(t: SplineTrack): { d: string; sx: number; sy: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < t.samples; i++) {
    const x = t.pos[i * 3], z = t.pos[i * 3 + 2];
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  const k = Math.min(204 / (maxX - minX), 104 / (maxZ - minZ));
  const ox = (220 - (maxX - minX) * k) / 2, oy = (120 - (maxZ - minZ) * k) / 2;
  const pt = (i: number) => `${(ox + (t.pos[i * 3] - minX) * k).toFixed(1)},${(oy + (t.pos[i * 3 + 2] - minZ) * k).toFixed(1)}`;
  let d = `M${pt(0)}`;
  for (let i = 4; i < t.samples; i += 4) d += `L${pt(i)}`;
  return { d: d + 'Z', sx: ox + (t.pos[0] - minX) * k, sy: oy + (t.pos[2] - minZ) * k };
}
function menuInfo(): MenuInfo {
  const def = track.def;
  const pb = readPB(def.id);
  const map = minimapPath(track);
  return {
    pbRace: pb.race,
    pbLap: pb.lap,
    tutorialDone: store.get('tutorial') === '1',
    muted: audio.muted,
    track: {
      index: TRACKS_BY_DIFFICULTY.indexOf(def),
      count: TRACKS.length,
      name: def.name,
      tagline: def.tagline,
      difficulty: def.difficulty,
      path: map.d,
      start: [map.sx, map.sy],
      rivalsBest: rivalsBestLap(def.id),
      laps: def.laps ?? 3,
      walls: def.walls !== false,
    },
  };
}
/** Switch circuits: rebuild the world, race, inspector and learning population. */
/** The player's chosen race circuit (the tutorial temporarily swaps in its own). */
let selectedTrack: TrackDef = track.def;

function selectTrack(def: TrackDef, persist = true): void {
  selectedTrack = def;
  if (persist) store.set('track', def.id);
  applyTrack(def);
}
/** Back on the selected race circuit, in the full synthwave world. */
function ensureRaceTrack(): void {
  env.setMode('cosmic');
  if (track.def !== selectedTrack) applyTrack(selectedTrack);
}
function applyTrack(def: TrackDef): void {
  if (def.id === track.def.id) return;
  buildWorld(def);
  inspector.dispose(scene);
  inspector = new TrackInspector(track, scene, camera, pipeline.renderer.domElement);
  evo = null;
  milestone = 0;
  if (rosterKind === 'online') buildRace(lastRoomRoster, 'online', lastRoomLaps);
  else buildRace(rosterKind === 'tutorial' ? TUTORIAL_ROSTER : DEFAULT_ROSTER, rosterKind);
  if (mode === 'menu') {
    race.autopilot = true;
    race.reset();
    race.skipCountdown();
    cine.reset(race);
    menu.show(menuInfo());
  } else {
    chase.snap(player.kart, player.kart.position);
  }
}
function savePersonalBest(): void {
  const prev = readPB(track.def.id);
  const info = { pbRace: prev.race, pbLap: prev.lap };
  const raceT = player.finishTime;
  const lap = player.kart.lap.bestLapTime;
  const pb = {
    race: info.pbRace > 0 ? Math.min(info.pbRace, raceT) : raceT,
    lap: Number.isFinite(lap) ? (info.pbLap > 0 ? Math.min(info.pbLap, lap) : lap) : info.pbLap,
  };
  store.set(`pb.${track.def.id}`, JSON.stringify(pb));
  if (pb.race === raceT && raceT < (info.pbRace || Infinity)) hud.toast('NEW PERSONAL BEST');
}

function setPaused(on: boolean): void {
  paused = on;
  if (on) pause.show(mode === 'tutorial' ? 'Restart tutorial' : 'Restart race');
  else pause.hide();
}
function leaveMenuTo(next: Mode): void {
  menu.hide();
  hud.setMenuMode(false);
  cine.release();
  race.autopilot = false;
  setPaused(false);
  tutPanel.setVisible(next === 'tutorial');
  hud.setTutorialMode(next === 'tutorial');
  mode = next;
}
function enterMenu(): void {
  mode = 'menu';
  setPaused(false);
  tutPanel.setVisible(false);
  hud.setTutorialMode(false);
  hud.setReadyHint(null);
  if (learnMode) {
    learnFromMenu = false;
    setLearn(false);
  }
  if (net.state !== 'idle') net.leave();
  mpOpen = false;
  refreshMP();
  ensureRaceTrack();
  if (rosterKind !== 'default') buildRace(DEFAULT_ROSTER);
  race.setRivalBrains(null);
  race.autopilot = true;
  race.reset();
  race.skipCountdown();
  hud.setMenuMode(true);
  menu.show(menuInfo());
  cine.reset(race);
}
function startGrandPrix(brains: { top: Float32Array[]; label: string } | null = null): void {
  leaveMenuTo('race');
  ensureRaceTrack();
  if (rosterKind !== 'default') buildRace(DEFAULT_ROSTER);
  race.setRivalBrains(brains?.top ?? null, brains?.label);
  hud.resultsHint = SP_HINT;
  restartRace();
}
function startTutorial(): void {
  leaveMenuTo('tutorial');
  applyTrack(TRAINING_TRACK);
  env.setMode('training');
  buildRace(TUTORIAL_ROSTER, 'tutorial');
  tutorial = new Tutorial(track.length);
  race.reset();
  race.skipCountdown();
  chase.snap(player.kart, player.kart.position);
  tutorial.start(player.kart);
  tutEvents = 0;
  tutDoneSounded = false;
  setTelemetry(true);
}
function openOnline(): void {
  leaveMenuTo('race');
  ensureRaceTrack();
  if (rosterKind !== 'default') buildRace(DEFAULT_ROSTER);
  race.toGrid();
  chase.snap(player.kart, player.kart.position);
  mpOpen = true;
  refreshMP();
}
function openLearnFromMenu(): void {
  leaveMenuTo('race');
  ensureRaceTrack();
  learnFromMenu = true;
  setLearn(true);
}

menu.onMove = () => audio.ui('move');
menu.onTrack = (dir: number) => {
  audio.ui('move');
  const order = TRACKS_BY_DIFFICULTY;
  const i = order.indexOf(track.def);
  selectTrack(order[(i + dir + order.length) % order.length]);
};
menu.onMute = toggleMute;
menu.isBlocked = () => hud.techOpen || mpOpen;
menu.onSelect = (id: MenuItemId) => {
  audio.ui('select');
  if (id === 'gp') startGrandPrix();
  else if (id === 'tutorial') startTutorial();
  else if (id === 'learn') openLearnFromMenu();
  else if (id === 'online') openOnline();
  else hud.setTechOpen(true);
};
pause.onAction = (a) => {
  audio.ui(a === 'resume' ? 'back' : 'select');
  if (a === 'resume') setPaused(false);
  else if (a === 'menu') enterMenu();
  else if (mode === 'tutorial') startTutorial();
  else {
    setPaused(false);
    restartRace();
  }
};
tutPanel.onAction = (a) => {
  if (a === 'skip') tutorial.skip();
  else if (a === 'gp') startGrandPrix();
  else if (a === 'replay') startTutorial();
  else enterMenu();
};

keyboard.on('Enter', () => {
  if (learnMode || mode === 'menu' || paused || mpOpen || hud.techOpen) return;
  if (mode === 'tutorial') {
    if (tutorial.step.info && !tutorial.done) tutorial.skip();
    return;
  }
  if (net.inRoom) {
    if (net.isHost) {
      mpOpen = true; // back to the lobby: settings + Start
      refreshMP();
    } else hud.toast('THE HOST STARTS THE RACE');
    return;
  }
  if (race.phase === 'ready') race.start();
  else restartRace();
});
keyboard.on('KeyT', () => setTelemetry(!telemetryOn));
keyboard.on('KeyL', () => {
  if (mode === 'menu') menu.onSelect('learn');
  else if (mode === 'race' && !paused) setLearn(!learnMode);
});
keyboard.on('KeyC', () => {
  if (learnMode) toggleLearnCam();
});
keyboard.on('Slash', () => hud.setTechOpen(!hud.techOpen));
keyboard.on('KeyN', toggleMute);
keyboard.on('KeyM', () => {
  if (learnMode || inspector.active || paused || mode === 'tutorial') return;
  if (mode === 'menu') return menu.onSelect('online');
  mpOpen = !mpOpen;
  refreshMP();
});
keyboard.on('Escape', () => {
  if (hud.techOpen) hud.setTechOpen(false);
  else if (mpOpen) mpAction('close');
  else if (learnMode) setLearn(false);
  else if (inspector.active || mode === 'menu') return;
  else if (net.inRoom) {
    mpOpen = true; // online: the lobby card has "Leave room"
    refreshMP();
  } else {
    audio.ui(paused ? 'back' : 'select');
    setPaused(!paused);
  }
});
keyboard.on('KeyV', () => {
  if (!learnMode && mode === 'race') cycleFocus();
});
keyboard.on('KeyR', () => {
  if (inspector.active || learnMode || paused || mode === 'menu' || race.phase !== 'racing') return;
  player.kart.respawn();
  chase.snap(player.kart, player.kart.position);
});
keyboard.on('KeyB', () => {
  pipeline.bloomEnabled = !pipeline.bloomEnabled;
});
keyboard.on('KeyO', () => {
  if (learnMode || mode !== 'race' || paused) return;
  inspector.setActive(!inspector.active);
  hud.setVisible(!inspector.active);
  focusLidar.visible = playerLidar.visible = telemetryOn && !inspector.active;
  if (!inspector.active) {
    camera.fov = 65;
    camera.updateProjectionMatrix();
    chase.snap(player.kart, player.kart.position);
  }
});

// Arriving via a shared ?room=CODE link: skip the menu and join; else main menu.
const joinCode = roomFromURL();
if (joinCode) {
  openOnline();
  void net.join(joinCode);
} else {
  enterMenu();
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

  if (!paused) {
    for (const r of remoteRacers) {
      const rk = remotes.get(slotOfRacer[r.index]);
      if (!rk) continue;
      rk.apply(r.kart, dt);
      r.events |= rk.events;
      rk.events = 0;
      if (rk.finishTime > 0 && r.finishPlace === 0) race.remoteFinished(r, rk.finishTime);
    }
  }

  accumulator = paused ? 0 : accumulator + dt;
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
    if (!r.spec.isRemote) sendEvents[r.index] = (sendEvents[r.index] ?? 0) | r.events;
    if (r === player && mode !== 'menu') {
      tutEvents |= r.events;
      audio.events(r.events, r.kart);
      if (r.events & KartEvent.BOOST) chase.kick(r.kart.boostStage === 2 ? 1 : 0.6);
      if (r.events & KartEvent.FALL) hud.flash('INTO THE VOID', 1.1);
      if (r.events & KartEvent.RESPAWN) chase.snap(r.kart, r.kart.position);
      if (mode === 'race' && r.events & KartEvent.LAP && r.finishPlace === 0) {
        audio.lapChime(r.kart.lap.lapsCompleted === race.laps - 1);
        hud.flash(r.kart.lap.lapsCompleted === race.laps - 1 ? 'FINAL LAP!' : `LAP ${r.kart.lap.lapsCompleted + 1}`);
      }
    }
    r.events = 0;
    mesh.update(r.kart, alpha, dt, elapsed);
  }

  if (net.inRoom && rosterKind === 'online') {
    sendTimer += dt;
    if (sendTimer >= 1 / SEND_HZ) {
      sendTimer %= 1 / SEND_HZ;
      const snap = (r: Racer) => {
        const d = encodeKart(r.kart, sendEvents[r.index] ?? 0, r.finishTime);
        sendEvents[r.index] = 0;
        d.push(epoch);
        return d;
      };
      if (net.isHost) {
        // Our kart + every bot (the host is the only one simulating them).
        const k: [number, number[]][] = race.racers.filter((r) => !r.spec.isRemote).map((r) => [slotOfRacer[r.index], snap(r)]);
        net.send({ t: 'S', k });
      } else {
        net.send({ t: 's', d: snap(player) });
      }
    }
  }

  // Attract mode loops forever.
  if (mode === 'menu' && race.phase === 'finished') {
    race.reset();
    race.skipCountdown();
  }

  // Tutorial coach
  if (mode === 'tutorial') {
    if (!paused) {
      tutorial.update(player.kart, tutEvents, dt);
      tutEvents = 0;
      if (tutorial.completedNow) audio.ui('step');
      if (tutorial.done && !tutDoneSounded) {
        tutDoneSounded = true;
        store.set('tutorial', '1');
        audio.fanfare(true);
      }
    }
    tutPanel.update(tutorial);
  }

  // Ready prompt on the grid
  hud.setReadyHint(
    mode === 'race' && race.phase === 'ready' && !mpOpen
      ? net.inRoom
        ? net.isHost
          ? 'PRESS <kbd>ENTER</kbd> FOR THE ROOM LOBBY'
          : 'WAITING FOR THE HOST TO START…'
        : 'PRESS <kbd>ENTER</kbd> TO RACE'
      : null,
  );

  // Audio: engine/screech follow the player's kart; countdown + finish cues.
  audio.update(mode === 'menu' || paused ? null : player.kart);
  if (mode !== 'race') {
    lastBeep = 99;
  } else if (race.phase === 'countdown') {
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
    if (mode === 'race') {
      audio.fanfare(race.positionOf(player) === 1);
      if (rosterKind !== 'online') savePersonalBest();
    }
  } else if (player.finishPlace === 0) {
    finishSounded = false;
  }

  const focus = focusRacer();
  const showPlayerLidar = focus !== player && mode !== 'menu';
  playerLidar.visible = telemetryOn && !inspector.active && showPlayerLidar;
  focusLidar.visible = telemetryOn && !inspector.active && mode !== 'menu';
  if (telemetryOn && !inspector.active && mode !== 'menu') {
    const fk = focus.kart;
    // Before GO the agents aren't acting yet (and an online rival / the player
    // in the tutorial is human): run the net on those sensors anyway, i.e.
    // "what our AI would do in that seat".
    if (race.phase === 'ready' || race.phase === 'countdown' || focus.spec.isRemote || (focus === player && player.finishPlace === 0)) {
      focus.agent.observe(fk);
    }
    focusLidar.update(fk, meshes[focus.index].root.position, lerpAngle(fk.prevYaw, fk.yaw, alpha), focus.agent.rayDist);
    if (showPlayerLidar) {
      senseInto(player.kart, playerSense, playerRays);
      playerLidar.update(
        player.kart,
        meshes[player.index].root.position,
        lerpAngle(player.kart.prevYaw, player.kart.yaw, alpha),
        playerRays,
      );
    }
  }

  sparks.update(dt);
  if (inspector.active) inspector.update(dt);
  else if (mode === 'menu') cine.update(race, meshPositions, dt);
  else chase.update(player.kart, meshes[player.index].root.position, dt);
  if (mode !== 'menu') hud.update(race, focus, dt);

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
if (import.meta.env.DEV) Object.assign(window, { __nk: { audio, cine, get race() { return race; } } });
