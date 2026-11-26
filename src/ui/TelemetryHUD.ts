import { DRIFT_STAGE_NAMES, type KartPhysics } from '../physics/KartPhysics.ts';
import type { Race, Racer } from '../game/Race.ts';
import { NUM_WEIGHTS } from '../ai/NeuralAgent.ts';
import { TRACKS } from '../track/trackLayout.ts';
import { PRETRAINED_BEST_LAP } from '../ai/pretrainedWeights.ts';
import type { Ghost, LiveEvolution } from '../ai/LiveEvolution.ts';
import { NetworkViz } from './NetworkViz.ts';

/**
 * Race HUD + explainable-AI telemetry overlay.
 *  - Race panel: position, lap, timer, live standings
 *  - Speedometer gauge + mini-turbo charge bar
 *  - Action pills: [T] telemetry, [L] watch AI learn, [?] tech architecture
 *  - Telemetry panel: live neural-network activations of the focused AI kart,
 *    vehicle dynamics of the player (slip, lateral G, drift state, spline t)
 *    and a g-g (friction circle) plot
 *  - Title card, countdown, lap flashes, results, tech modal
 */
export function fmtTime(t: number): string {
  if (!isFinite(t) || t <= 0) return '--:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

export function ordinal(n: number): string {
  return n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;
}

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
const GAUGE_MAX_KMH = 160;
const GAUGE_ARC = 270; // degrees

export interface HUDActions {
  toggleTelemetry(): void;
  openLearn(): void;
  toggleTech(): void;
  cycleFocus(): void;
  learnRace(): void;
  learnPretrained(): void;
  learnSpeed(): void;
  learnCam(): void;
  learnReset(): void;
  toggleMP(): void;
  toggleMute(): void;
  mpAction(act: string): void;
}

export interface MPView {
  open: boolean;
  state: 'idle' | 'creating' | 'waiting' | 'joining' | 'connected' | 'error';
  inRoom: boolean;
  code: string;
  link: string;
  isHost: boolean;
  mySlot: number;
  ping: number;
  error: string;
  copied: boolean;
  players: { slot: number; name: string }[];
  maxPlayers: number;
  trackName: string;
  trackMap: { d: string; sx: number; sy: number } | null;
  trackInfo: string;
  trackNightmare: boolean;
  laps: string;
  bots: boolean;
  botNames: string[];
}

export interface LearnViewState {
  speed: number;
  camLabel: string;
  pausedFor: number;
}

export class TelemetryHUD {
  private readonly root: HTMLDivElement;
  private readonly el: Record<string, HTMLElement> = {};
  private readonly nn = new NetworkViz(300, 190);
  private readonly gg: HTMLCanvasElement;
  private readonly ggCtx: CanvasRenderingContext2D;
  private readonly ggTrail: number[] = [];
  private telemetryOn = true;
  private flashTimer = 0;
  private frame = 0;
  private lastCount = -1;
  private resultsShown = false;
  private prevFs = 0;
  private longG = 0;
  private readonly spark: HTMLCanvasElement;
  private readonly sparkCtx: CanvasRenderingContext2D;
  private sparkGen = -1;
  private learnGen = -1;
  private learnMode = false;

  constructor(actions: HUDActions) {
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.innerHTML = `
      <section class="panel race-top" data-el="race"></section>

      <nav class="pills">
        <button data-el="pillT" class="pill on"><kbd>T</kbd> AI Telemetry: <b>ON</b></button>
        <button data-el="pillL" class="pill"><kbd>L</kbd> Watch AI Learn <small>10×</small></button>
        <button data-el="pillM" class="pill"><kbd>M</kbd> Online</button>
        <button data-el="pillQ" class="pill"><kbd>?</kbd> Tech Architecture</button>
        <button data-el="pillN" class="pill on"><kbd>N</kbd> Sound: <b>ON</b></button>
      </nav>
      <div class="mp-chip hidden" data-el="mpChip"></div>
      <section class="mp" data-el="mp"></section>

      <section class="panel telemetry" data-el="telemetry">
        <header><span>NEURAL TELEMETRY</span><b data-el="focus">AXON</b><button class="mini" data-el="cycle" title="Switch AI kart"><kbd>V</kbd></button></header>
        <div class="nn-wrap" data-el="nn"></div>
        <div class="legend"><i class="pos"></i>excites <i class="neg"></i>inhibits · 5 lidar rays + speed + yaw rate → 10 tanh → 3 actions</div>
        <header class="sub"><span>VEHICLE DYNAMICS</span><b data-el="dynName">YOU</b></header>
        <div class="dyn">
          <div class="grid">
            <span>Slip angle</span><b data-el="slip">0.0°</b>
            <span>Lateral G</span><b data-el="latg">0.00 g</b>
            <span>Long. G</span><b data-el="longg">0.00 g</b>
            <span>Drift state</span><b data-el="drift" class="chip">NONE</b>
            <span>Spline t</span><b data-el="splt">0.0000</b>
          </div>
          <canvas data-el="gg" class="gg"></canvas>
        </div>
      </section>

      <section class="panel speedo" data-el="speedo">
        <div class="gauge-wrap">
        <svg viewBox="0 0 120 120" class="gauge">
          <defs><linearGradient id="gg-grad" x1="0" x2="1"><stop offset="0" stop-color="#00e5ff"/><stop offset="0.6" stop-color="#ff2bd6"/><stop offset="1" stop-color="#ffd23f"/></linearGradient></defs>
          <path class="track" d="${arcPath(60, 60, 50, 0, 1)}"/>
          <path class="fill" data-el="gaugeFill" d="${arcPath(60, 60, 50, 0, 0.001)}"/>
        </svg>
        <div class="readout"><b data-el="kmh">0</b><span>KM/H</span></div>
        </div>
        <div class="charge"><i data-el="charge"></i><em></em></div><div class="charge-label" data-el="chargeLabel">MINI-TURBO</div>
      </section>

      <section class="panel learn" data-el="learn">
        <header><span>LIVE NEUROEVOLUTION</span><b>from random weights</b></header>
        <div class="genrow">
          <div class="gen"><small>GENERATION</small><b data-el="lgen">0</b></div>
          <div class="genclock"><div class="genbar"><i data-el="lbar"></i></div><small data-el="ltime">0.0 / 60 s sim</small></div>
        </div>
        <div class="lgrid">
          <span>Alive</span><b data-el="lalive">20 / 20</b>
          <span>Leader</span><b data-el="lleader">-</b>
          <span>Finished 2 laps</span><b data-el="lfin">0</b>
          <span>Best fitness (last gen)</span><b data-el="lbest">-</b>
          <span>Fastest lap so far</span><b data-el="llap">-</b>
        </div>
        <canvas data-el="spark" class="spark"></canvas>
        <div class="spark-legend"><i class="best"></i>best fitness <i class="mean"></i>mean fitness · per generation</div>
        <ol class="loop">
          <li><b>20 brains</b> drive at once (ghosts don't collide)</li>
          <li>fitness = metres + finish bonus + 12·mini-turbos − 10·wall hits</li>
          <li><b class="g">top 4 survive</b> unchanged (elites)</li>
          <li>the other 16 = <b class="c">crossover + Gaussian mutation</b></li>
        </ol>
        <div class="ghost-legend"><i style="background:#ff2bd6"></i>leader <i style="background:#ffd23f"></i>elite <i style="background:#00e5ff"></i>offspring <i style="background:#39ff88"></i>finished <i style="background:#3a3f66"></i>out</div>
        <button class="lbtn primary" data-el="lrace">▶ Race this generation's best</button>
        <div class="lrow">
          <button class="lbtn" data-el="lspeed">Speed 10×</button>
          <button class="lbtn" data-el="lcam"><kbd>C</kbd> Overview</button>
        </div>
        <div class="lrow">
          <button class="lbtn" data-el="lreset">↺ Restart from random</button>
          <button class="lbtn" data-el="lpre">Race pretrained</button>
        </div>
        <p class="lfoot"><kbd>L</kbd> back to the race</p>
      </section>

      <div class="keys-hint" data-el="keys"><kbd>W A S D</kbd> drive · <kbd>Space</kbd> hop — hold + steer to drift, release for boost · <kbd>R</kbd> respawn · <kbd>Enter</kbd> restart · <kbd>M</kbd> online · <kbd>N</kbd> sound</div>
      <div class="lap-flash" data-el="flash"></div>
      <section class="results" data-el="results"></section>

      <section class="modal" data-el="tech">${techHTML()}</section>

      <div class="ready-hint" data-el="ready"></div>`;
    document.body.appendChild(this.root);
    this.root.querySelectorAll<HTMLElement>('[data-el]').forEach((n) => (this.el[n.dataset.el!] = n));

    this.el.nn.appendChild(this.nn.canvas);
    this.gg = this.el.gg as HTMLCanvasElement;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.gg.width = 92 * dpr;
    this.gg.height = 92 * dpr;
    this.ggCtx = this.gg.getContext('2d')!;
    this.ggCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.el.pillT.onclick = () => actions.toggleTelemetry();
    this.el.pillL.onclick = () => actions.openLearn();
    this.el.pillQ.onclick = () => actions.toggleTech();
    this.el.cycle.onclick = () => actions.cycleFocus();
    this.el.pillM.onclick = () => actions.toggleMP();
    this.el.pillN.onclick = () => actions.toggleMute();
    this.el.mpChip.onclick = () => actions.toggleMP();
    this.el.mp.onclick = (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act) actions.mpAction(act);
      else if (e.target === this.el.mp) actions.mpAction('close');
    };
    this.el.lrace.onclick = () => actions.learnRace();
    this.el.lpre.onclick = () => actions.learnPretrained();
    this.el.lspeed.onclick = () => actions.learnSpeed();
    this.el.lcam.onclick = () => actions.learnCam();
    this.el.lreset.onclick = () => actions.learnReset();
    this.spark = this.el.spark as HTMLCanvasElement;
    this.spark.width = 304 * dpr;
    this.spark.height = 70 * dpr;
    this.sparkCtx = this.spark.getContext('2d')!;
    this.sparkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.el.tech.onclick = (e) => {
      if (e.target === this.el.tech || (e.target as HTMLElement).closest('.close')) actions.toggleTech();
    };
  }

  // ---------------------------------------------------------------------------

  /** Main menu up: hide the race HUD (modals stay usable). */
  setMenuMode(on: boolean): void {
    this.root.classList.toggle('menu-mode', on);
  }

  setTutorialMode(on: boolean): void {
    this.root.classList.toggle('tutorial-mode', on);
  }

  /** Persistent prompt while the grid waits (null hides it). */
  setReadyHint(html: string | null): void {
    const el = this.el.ready;
    if (html === null) el.classList.remove('show');
    else {
      if (el.innerHTML !== html) el.innerHTML = html;
      el.classList.add('show');
    }
  }

  get techOpen(): boolean {
    return this.el.tech.classList.contains('show');
  }

  setTechOpen(open: boolean): void {
    this.el.tech.classList.toggle('show', open);
  }

  setTelemetry(on: boolean): void {
    this.telemetryOn = on;
    this.el.telemetry.classList.toggle('hidden', !on);
    this.el.pillT.classList.toggle('on', on);
    this.el.pillT.querySelector('b')!.textContent = on ? 'ON' : 'OFF';
  }

  setMuted(muted: boolean): void {
    this.el.pillN.classList.toggle('on', !muted);
    this.el.pillN.querySelector('b')!.textContent = muted ? 'OFF' : 'ON';
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  setLearnMode(on: boolean): void {
    this.learnMode = on;
    this.root.classList.toggle('learn-mode', on);
    this.el.pillL.classList.toggle('on', on);
    this.el.dynName.textContent = on ? 'LEADER' : 'YOU';
    this.ggTrail.length = 0;
    this.sparkGen = -1;
    if (on) this.el.results.classList.remove('show');
    this.resultsShown = false;
  }

  /** Text under the results table (single-player vs online rematch rules). */
  resultsHint = 'The neural net has taken your wheel. Press <kbd>Enter</kbd> to race again.';

  get mpOpen(): boolean {
    return this.el.mp.classList.contains('show');
  }

  renderMP(v: MPView): void {
    this.el.mp.classList.toggle('show', v.open);
    this.el.pillM.classList.toggle('on', v.inRoom);
    const chip = this.el.mpChip;
    const live = v.inRoom || v.state === 'joining' || v.state === 'creating';
    chip.classList.toggle('hidden', !live || v.open);
    chip.innerHTML = v.inRoom
      ? `<i class="dot ok"></i>room ${v.code} · ${v.players.length}/${v.maxPlayers}${v.ping ? ` · ${Math.round(v.ping)} ms` : ''}`
      : `<i class="dot wait"></i>room ${v.code || '…'} · connecting`;
    const close = '<button class="close" data-act="close" aria-label="Close">×</button>';
    let body = '';
    if (v.inRoom) {
      // Lobby: slots, settings (host edits, guests watch), start.
      let botIdx = 0;
      const slots = Array.from({ length: v.maxPlayers }, (_, slot) => {
        const p = v.players.find((x) => x.slot === slot);
        if (p) {
          const me = slot === v.mySlot;
          return `<li class="slot human${me ? ' me' : ''}"><em class="sw s${slot}"></em><b>${p.name}</b><small>${me ? 'you' : slot === 0 ? 'host' : 'player'}</small></li>`;
        }
        if (v.bots) return `<li class="slot bot"><em class="sw s${slot}"></em><b>${v.botNames[botIdx++ % v.botNames.length]}</b><small>AI bot</small></li>`;
        return `<li class="slot empty"><em class="sw"></em><b>open slot</b><small>waiting…</small></li>`;
      }).join('');
      const ctl = (label: string, value: string, act: string) =>
        v.isHost
          ? `<div class="set"><span>${label}</span><div class="stepper"><button data-act="${act}-prev" aria-label="Previous">◀</button><b>${value}</b><button data-act="${act}-next" aria-label="Next">▶</button></div></div>`
          : `<div class="set"><span>${label}</span><b class="ro">${value}</b></div>`;
      const botsCtl = v.isHost
        ? `<div class="set"><span>Bots</span><button class="toggle${v.bots ? ' on' : ''}" data-act="bots">${v.bots ? 'Fill empty slots' : 'Players only'}</button></div>`
        : `<div class="set"><span>Bots</span><b class="ro">${v.bots ? 'Fill empty slots' : 'Players only'}</b></div>`;
      body = `<p class="eyebrow">Room ${v.code}${v.ping ? ` · ${Math.round(v.ping)} ms` : ''}</p>
        <h2>Lobby <small>${v.players.length} / ${v.maxPlayers} players</small></h2>
        ${v.isHost ? `<div class="linkrow"><input readonly value="${v.link}"/><button class="lbtn" data-act="copy">${v.copied ? 'Copied ✓' : 'Copy link'}</button></div>` : ''}
        <ul class="slots">${slots}</ul>
        <div class="lobby-map${v.trackNightmare ? ' nightmare' : ''}">
          ${
            v.trackMap
              ? `<svg viewBox="0 0 220 120" class="tp-map"><path d="${v.trackMap.d}" class="tp-road"/><path d="${v.trackMap.d}" class="tp-line"/><circle cx="${v.trackMap.sx.toFixed(1)}" cy="${v.trackMap.sy.toFixed(1)}" r="4" class="tp-start"/></svg>`
              : '<div class="tp-random">🎲</div>'
          }
          <small>${v.trackInfo}</small>
        </div>
        <div class="settings">${ctl('Track', v.trackName, 'track')}${ctl('Laps', v.laps, 'laps')}${botsCtl}</div>
        ${
          v.isHost
            ? `<div class="lrow"><button class="lbtn" data-act="randomise">🎲 Randomise</button><button class="lbtn primary" data-act="start">Start race ▶</button></div>
               <div class="lrow"><button class="lbtn" data-act="close">Hide</button><button class="lbtn" data-act="leave">Close room</button></div>`
            : `<p class="wait"><i class="dot wait"></i>Waiting for the host to start…</p>
               <div class="lrow"><button class="lbtn" data-act="close">Hide</button><button class="lbtn" data-act="leave">Leave room</button></div>`
        }`;
    } else {
      switch (v.state) {
        case 'idle':
          body = `<p class="eyebrow">Peer-to-peer · WebRTC</p><h2>Race your friends</h2>
            <p>Open a room for up to ${v.maxPlayers} players and share the link. You pick the track and laps, and AI bots can fill any empty slots. Each browser simulates its own kart and streams it at 25 Hz; the host relays everyone and runs the bots.</p>
            <button class="lbtn primary" data-act="create">Create room</button>`;
          break;
        case 'creating':
          body = `<p class="eyebrow">Peer-to-peer · WebRTC</p><h2>Opening room…</h2><p>Registering with the signalling server.</p>`;
          break;
        case 'joining':
        case 'connected':
          body = `<p class="eyebrow">Room ${v.code}</p><h2>Joining…</h2><p class="wait"><i class="dot wait"></i>Connecting to the host.</p>
            <button class="lbtn" data-act="leave">Cancel</button>`;
          break;
        case 'error':
          body = `<p class="eyebrow">Multiplayer</p><h2>${/closed|left|lost|timed out/i.test(v.error) ? 'Disconnected' : "Couldn't connect"}</h2><p class="bad">${v.error}</p>
            <div class="lrow"><button class="lbtn primary" data-act="create">Create a new room</button><button class="lbtn" data-act="leave">Main menu</button></div>`;
          break;
        default:
          body = '';
      }
    }
    this.el.mp.innerHTML = `<div class="mp-card">${close}${body}</div>`;
  }


  get inLearnMode(): boolean {
    return this.learnMode;
  }

  flash(text: string, seconds = 1.6): void {
    this.el.flash.textContent = text;
    this.el.flash.classList.add('show');
    this.flashTimer = seconds;
  }

  toast(text: string): void {
    this.flash(text, 1.4);
  }

  // ---------------------------------------------------------------------------

  update(race: Race, focus: Racer, dt: number): void {
    const player = race.player;
    if (!player) return;
    const k = player.kart;

    // Countdown / flashes
    if (race.phase === 'countdown') {
      const n = Math.ceil(race.countdown);
      if (n !== this.lastCount && n <= 3) this.flash(String(n), 1.0);
      this.lastCount = n;
    } else if (race.phase === 'racing' && this.lastCount > 0) {
      this.lastCount = 0;
      this.flash('GO!', 0.9);
    }
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.el.flash.classList.remove('show');
    }

    // Results
    if (race.phase === 'finished' && player.finishPlace > 0) {
      if (!this.resultsShown || this.frame % 20 === 0) this.renderResults(race);
      this.resultsShown = true;
    } else if (this.resultsShown) {
      this.el.results.classList.remove('show');
      this.resultsShown = false;
    }

    // Longitudinal G (smoothed finite difference)
    if (dt > 0) {
      const a = (k.forwardSpeed - this.prevFs) / dt / 9.81;
      this.longG += (a - this.longG) * Math.min(1, dt * 8);
    }
    this.prevFs = k.forwardSpeed;

    // Speedometer every frame (cheap attribute updates)
    const kmh = k.speed * 3.6;
    this.el.kmh.textContent = String(Math.round(kmh));
    this.el.gaugeFill.setAttribute('d', arcPath(60, 60, 50, 0, Math.max(0.001, Math.min(1, kmh / GAUGE_MAX_KMH))));
    this.el.speedo.classList.toggle('boost', k.isBoosting);
    const charge = k.isDrifting ? Math.min(1, k.driftCharge / k.tuning.miniTurbo2) : 0;
    const ch = this.el.charge;
    ch.style.width = `${(charge * 100).toFixed(1)}%`;
    ch.className = k.isDrifting ? `stage-${k.driftStage}` : '';
    this.el.chargeLabel.textContent = k.isBoosting
      ? 'BOOST!'
      : k.isDrifting
        ? k.driftStage === 2
          ? 'ULTRA MINI-TURBO READY'
          : k.driftStage === 1
            ? 'MINI-TURBO READY'
            : 'CHARGING…'
        : 'MINI-TURBO';

    const f = this.frame++;
    if (f % 4 === 0) this.renderRacePanel(race, player);
    if (this.telemetryOn && f % 2 === 0) {
      this.nn.draw(focus.agent);
      this.el.focus.textContent = focus.spec.name;
      this.el.focus.style.color = hex(focus.spec.colors.body);
      this.renderDynamics(k);
    }
  }

  /** Per-frame update while "Watch AI Learn" is active. */
  updateLearn(evo: LiveEvolution, leader: Ghost, dt: number, view: LearnViewState): void {
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.el.flash.classList.remove('show');
    }
    const f = this.frame++;
    const gen = evo.generation;
    if (gen !== this.learnGen) {
      this.learnGen = gen;
      this.el.lgen.textContent = String(gen + 1);
      this.el.lgen.classList.remove('bump');
      void this.el.lgen.offsetWidth; // restart the CSS animation
      this.el.lgen.classList.add('bump');
    }
    if (f % 3 === 0) {
      this.el.lbar.style.width = `${Math.min(100, (evo.simTime / evo.maxTime) * 100).toFixed(1)}%`;
      this.el.ltime.textContent = view.pausedFor > 0 ? 'breeding next generation…' : `${evo.simTime.toFixed(1)} / ${evo.maxTime} s sim`;
      this.el.lalive.textContent = `${evo.aliveCount} / ${evo.ghosts.length}`;
      this.el.lleader.textContent = `#${leader.index + 1}${leader.elite ? ' ◆' : ''} · ${evo.meters(leader).toFixed(0)} m`;
      this.el.lfin.textContent = String(evo.ghosts.filter((g) => g.finished).length);
      const last = evo.history.at(-1);
      this.el.lbest.textContent = last ? `${last.best.toFixed(0)} (gen ${last.generation + 1})` : '-';
      this.el.llap.textContent = Number.isFinite(evo.bestLapEver) ? `${fmtTime(evo.bestLapEver)}` : '-';
      const btn = this.el.lrace as HTMLButtonElement;
      btn.disabled = !last;
      btn.textContent = last ? `▶ Race generation ${last.generation + 1}'s best` : '▶ Race best (after gen 1)';
      this.el.lspeed.textContent = `Speed ${view.speed}×`;
      this.el.lcam.innerHTML = `<kbd>C</kbd> ${view.camLabel}`;
    }
    if (evo.history.length !== this.sparkGen) {
      this.sparkGen = evo.history.length;
      this.drawSpark(evo);
    }
    if (this.telemetryOn && f % 2 === 0) {
      this.nn.draw(leader.agent);
      this.el.focus.textContent = `GHOST #${leader.index + 1}`;
      this.el.focus.style.color = leader.elite ? '#ffd23f' : '#ff2bd6';
      this.longG = 0;
      this.renderDynamics(leader.kart);
    }
  }

  private drawSpark(evo: LiveEvolution): void {
    const ctx = this.sparkCtx;
    const W = 304;
    const H = 70;
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(140,150,255,0.18)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(0, (H * i) / 4);
      ctx.lineTo(W, (H * i) / 4);
      ctx.stroke();
    }
    const h = evo.history;
    ctx.fillStyle = '#8d92c9';
    ctx.font = '9px ui-monospace, monospace';
    if (h.length === 0) {
      ctx.fillText('waiting for generation 1…', 6, H / 2 + 3);
      return;
    }
    const maxV = Math.max(100, ...h.map((s) => s.best)) * 1.08;
    const n = Math.max(h.length, 10);
    const x = (i: number) => 4 + (i / (n - 1)) * (W - 8);
    const y = (v: number) => H - 4 - (Math.max(0, v) / maxV) * (H - 12);
    const line = (key: 'best' | 'mean', color: string, width: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      h.forEach((s, i) => (i ? ctx.lineTo(x(i), y(s[key])) : ctx.moveTo(x(i), y(s[key]))));
      ctx.stroke();
    };
    // area under best
    ctx.fillStyle = 'rgba(255,43,214,0.12)';
    ctx.beginPath();
    ctx.moveTo(x(0), H);
    h.forEach((s, i) => ctx.lineTo(x(i), y(s.best)));
    ctx.lineTo(x(h.length - 1), H);
    ctx.fill();
    line('mean', '#00e5ff', 1.2);
    line('best', '#ff2bd6', 2);
    const lastS = h[h.length - 1];
    ctx.fillStyle = '#ff2bd6';
    ctx.beginPath();
    ctx.arc(x(h.length - 1), y(lastS.best), 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8d92c9';
    ctx.fillText(maxV.toFixed(0), 4, 10);
    ctx.fillText(`gen ${h.length}`, W - 44, H - 6);
  }

  private renderRacePanel(race: Race, player: Racer): void {
    const standings = race.standings();
    const pos = standings.indexOf(player) + 1;
    const lap = Math.min(player.kart.lap.currentLap, race.laps);
    const leader = standings[0].kart.lap.progress;
    this.el.race.innerHTML = `
      <div class="pos"><b>${ordinal(pos)}</b><span>/ ${race.racers.length}</span></div>
      <div class="lapline"><span>LAP</span><b>${lap}<i>/${race.laps}</i></b><span>TIME</span><b>${fmtTime(race.raceTime)}</b></div>
      <div class="lapline small"><span>LAP TIME</span><b>${fmtTime(player.kart.lap.lapTime)}</b><span>BEST</span><b>${fmtTime(player.kart.lap.bestLapTime)}</b></div>
      <ol class="standings">${standings
        .map((r, i) => {
          const gap =
            i === 0 ? 'LEADER' : r.finishPlace ? 'FINISHED' : `+${((leader - r.kart.lap.progress) * race.track.length).toFixed(0)} m`;
          return `<li class="${r === player ? 'me' : ''}"><em style="background:${hex(r.spec.colors.body)}"></em>${r.spec.name}${
            r.spec.isPlayer ? '' : r.spec.isRemote ? '<u class="net">NET</u>' : `<u>${race.brainLabel}</u>`
          }<small>${gap}</small></li>`;
        })
        .join('')}</ol>`;
  }

  private renderDynamics(k: KartPhysics): void {
    this.el.slip.textContent = `${k.slipDeg.toFixed(1)}°`;
    this.el.latg.textContent = `${k.lateralG.toFixed(2)} g`;
    this.el.longg.textContent = `${this.longG.toFixed(2)} g`;
    const d = this.el.drift;
    d.textContent = k.isBoosting ? 'BOOST' : k.isDrifting ? DRIFT_STAGE_NAMES[k.driftStage] : 'NONE';
    d.className = `chip ${k.isBoosting ? 'boost' : k.isDrifting ? `stage-${k.driftStage}` : ''}`;
    this.el.splt.textContent = k.proj.t.toFixed(4);

    // g-g diagram (lateral × longitudinal), rings at 2 g / 4 g / 6 g
    const ctx = this.ggCtx;
    const S = 92;
    const c = S / 2;
    const scale = (S / 2 - 6) / 6;
    ctx.clearRect(0, 0, S, S);
    ctx.strokeStyle = 'rgba(140,150,255,0.25)';
    ctx.lineWidth = 1;
    for (const g of [2, 4, 6]) {
      ctx.beginPath();
      ctx.arc(c, c, g * scale, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(c, 4);
    ctx.lineTo(c, S - 4);
    ctx.moveTo(4, c);
    ctx.lineTo(S - 4, c);
    ctx.stroke();
    const x = c + Math.max(-6, Math.min(6, k.lateralG)) * scale;
    const y = c - Math.max(-6, Math.min(6, this.longG)) * scale;
    this.ggTrail.push(x, y);
    if (this.ggTrail.length > 60) this.ggTrail.splice(0, 2);
    for (let i = 0; i < this.ggTrail.length; i += 2) {
      ctx.fillStyle = `rgba(255,43,214,${(i / this.ggTrail.length) * 0.6})`;
      ctx.fillRect(this.ggTrail[i] - 1, this.ggTrail[i + 1] - 1, 2, 2);
    }
    ctx.fillStyle = '#00e5ff';
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8d92c9';
    ctx.font = '8px ui-monospace, monospace';
    ctx.fillText('g-g', 4, 10);
  }

  private renderResults(race: Race): void {
    const rows = race
      .standings()
      .map((r, i) => {
        const time = r.finishPlace ? fmtTime(r.finishTime) : 'racing…';
        return `<tr class="${r.spec.isPlayer ? 'me' : ''}"><td>${ordinal(i + 1)}</td><td><em style="background:${hex(r.spec.colors.body)}"></em>${r.spec.name}</td><td>${time}</td><td>${fmtTime(r.kart.lap.bestLapTime)}</td></tr>`;
      })
      .join('');
    const p = race.player!;
    const place = race.positionOf(p);
    this.el.results.innerHTML = `
      <h2>${place === 1 ? 'VICTORY' : 'FINISH'} · ${ordinal(place)} PLACE</h2>
      <table><thead><tr><th>Pos</th><th>Driver</th><th>Time</th><th>Best lap</th></tr></thead><tbody>${rows}</tbody></table>
      <p>${this.resultsHint}</p>`;
    this.el.results.classList.add('show');
  }
}

/** SVG arc path for a 270° gauge, from fraction a0 to a1 of the sweep. */
function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const start = 135; // degrees, measured clockwise from +x
  const p = (f: number) => {
    const ang = ((start + f * GAUGE_ARC) * Math.PI) / 180;
    return `${(cx + Math.cos(ang) * r).toFixed(2)} ${(cy + Math.sin(ang) * r).toFixed(2)}`;
  };
  const large = (a1 - a0) * GAUGE_ARC > 180 ? 1 : 0;
  return `M ${p(a0)} A ${r} ${r} 0 ${large} 1 ${p(a1)}`;
}

function techHTML(): string {
  return `
  <div class="modal-card">
    <button class="close" aria-label="Close">×</button>
    <p class="eyebrow">Tech architecture</p>
    <h2>How Afterglow works</h2>

    <div class="cols">
      <article>
        <h3>1 · Vehicle dynamics <small>fixed Δt = 1/60 s, deterministic</small></h3>
        <ul class="eq">
          <li>Turn rate&nbsp; <code>ω = s · ω<sub>max</sub> · f(v)</code>, &nbsp;<code>f(v) = min(1, v/6) · (1 − 0.35 v/v<sub>max</sub>)</code></li>
          <li>Hop&nbsp; <code>v<sub>y</sub> = +5.5 m/s, g = −22 m/s²</code> → 0.5 s airtime; landing with steer held locks a drift</li>
          <li>Drift&nbsp; <code>ω = d · ω<sub>max</sub> f(v) · (0.55 + 0.45 · s·d)</code>. Counter-steer widens the arc to ≈ 210 m, steering in tightens it to ≈ 21 m</li>
          <li>Mini-turbo&nbsp; charge rate <code>1 + 0.3 · |s|</code>; ≥ 0.65 s → <b class="stage-1">+25 % / 1.1 s</b>, ≥ 1.35 s → <b class="stage-2">+40 % / 1.6 s</b></li>
          <li>Barrier&nbsp; <code>v ← v − (1+e)(v·n̂)n̂</code>, <code>e = 0.45</code>. Wall-less tracks: leave the road and you fall, respawning ≈ 2 s later</li>
          <li>Jumps&nbsp; a ramp's lip sets the launch angle, then ballistic flight. Range <code>R(v)</code> is tuned so kickers need ≥ 25 m/s and the Abyss gap needs ≥ 40 m/s (ULTRA only)</li>
        </ul>
        <h3>2 · Tracks <small>${TRACKS.length} circuits, closed centripetal Catmull-Rom</small></h3>
        <p>Taubin-smoothed splines sampled into ≈ 2 m arc-length frames (tangent / right / normal / half-width), banked into corners. Nearest-point projection is <b>O(1)</b>: windowed search from last frame’s index, spatial-hash fallback. Every layout is validated automatically (corner radius, clearance between road sections, bank transitions), and every jump is tested against the speeds it demands.</p>
        <h3>5 · Online rooms <small>WebRTC, up to 4 players</small></h3>
        <p>The host is the hub: guests connect only to the host, which relays every kart and simulates the bots. Each human streams 25 Hz snapshots of their own kart; others render it 100 ms behind with interpolation.</p>
      </article>

      <article>
        <h3>3 · Neural rivals <small>7 → 10 → 3 MLP, ${NUM_WEIGHTS} weights</small></h3>
        ${mlpSVG()}
        <p>Inputs: 5 lidar rays (−60°…+60°, 50 m), speed, yaw rate. Outputs: steer, throttle, hop/drift trigger. Pure <code>Float32Array</code> forward pass, zero allocations.</p>
        <h3>4 · Neuroevolution <small>offline, headless Node</small></h3>
        <p>Genetic algorithm: population 150, elitism, tournament selection, uniform crossover, Gaussian mutation. Fitness <code>= metres + finish bonus + 12·mini-turbos − 10·wall hits − 120·falls</code>. A champion ships only if it finishes from every grid slot.</p>
        <p class="callout">Nobody told the network to drift. It discovered hop-drift mini-turbos by itself, cutting the lap from 28.2 s (pure-pursuit baseline) to ${PRETRAINED_BEST_LAP.toFixed(2)} s.</p>
        <p class="callout">Generalisation: trained <b>only on Neon Rainbow</b>, the same network laps every walled track zero-shot, because its inputs are local distances, not positions. It even cleared Neon Abyss's ULTRA jump untrained. The wall-less nightmares use specialists fine-tuned with a fall penalty (0 falls from every grid slot). A multi-track fine-tune that discovered "snaking" (≈ 22 mini-turbos a lap) was rejected as unbeatable.</p>
        <p>Press <kbd>L</kbd> to watch the <b>same algorithm run live</b> from random weights: 20 ghosts per generation, top 4 kept, the rest bred by crossover + mutation. Then race the result.</p>
      </article>
    </div>
    <p class="foot">TypeScript · Three.js r187 · Vite · PeerJS · zero external assets: geometry, textures, particles and sound all generated in code.</p>
  </div>`;
}

function mlpSVG(): string {
  const W = 300;
  const H = 120;
  const layers = [7, 10, 3];
  const xs = [40, 150, 260];
  const ys = (n: number) => Array.from({ length: n }, (_, i) => 12 + (i * (H - 24)) / (n - 1));
  let lines = '';
  for (let l = 0; l < 2; l++) {
    for (const y0 of ys(layers[l])) for (const y1 of ys(layers[l + 1])) lines += `<line x1="${xs[l]}" y1="${y0.toFixed(1)}" x2="${xs[l + 1]}" y2="${y1.toFixed(1)}"/>`;
  }
  let nodes = '';
  layers.forEach((n, l) => ys(n).forEach((y) => (nodes += `<circle cx="${xs[l]}" cy="${y.toFixed(1)}" r="${l === 1 ? 4 : 5}"/>`)));
  return `<svg class="mlp" viewBox="0 0 ${W} ${H + 14}" role="img" aria-label="7 to 10 to 3 neural network">
    <g class="edges">${lines}</g><g class="nodes">${nodes}</g>
    <text x="40" y="${H + 11}" text-anchor="middle">7 in</text><text x="150" y="${H + 11}" text-anchor="middle">10 tanh</text><text x="260" y="${H + 11}" text-anchor="middle">3 out</text>
  </svg>`;
}
