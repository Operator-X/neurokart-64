import { KartEvent, type KartPhysics } from '../physics/KartPhysics.ts';

/**
 * Fully procedural Web Audio SFX, no sample files.
 *
 *  Engine   : detuned saw + square sub-oscillator → resonant low-pass. Pitch
 *             follows speed with a soft "gear" sawtooth, cutoff follows throttle.
 *  Screech  : looped white noise → band-pass, gated by drift; band rises with
 *             the mini-turbo stage.
 *  Chimes   : sine/triangle arpeggio pings on each charge stage-up.
 *  Whoosh   : noise burst through a sweeping band-pass + a sub "thump".
 *  Extras   : hop blip, landing thud, wall clank, countdown beeps, lap chime,
 *             finish fanfare.
 *
 * Browsers only allow audio after a user gesture, so the context is created on
 * the first keypress / click (unlock()).
 */
const MUTE_KEY = 'neurokart.muted';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  // engine
  private engGain!: GainNode;
  private engFilter!: BiquadFilterNode;
  private osc1!: OscillatorNode;
  private osc2!: OscillatorNode;
  private osc3!: OscillatorNode;
  // drift screech
  private scrGain!: GainNode;
  private scrFilter!: BiquadFilterNode;
  private _muted = false;

  constructor() {
    try {
      this._muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      /* storage blocked: default unmuted */
    }
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend();
      else void this.ctx.resume();
    });
  }

  get muted(): boolean {
    return this._muted;
  }

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  toggleMute(): boolean {
    this._muted = !this._muted;
    try {
      localStorage.setItem(MUTE_KEY, this._muted ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (this.ctx) this.master.gain.setTargetAtTime(this._muted ? 0 : 0.8, this.ctx.currentTime, 0.03);
    return this._muted;
  }

  /** Create / resume the context. Call from a user-gesture handler. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !document.hidden) void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    this.master = ctx.createGain();
    this.master.gain.value = this._muted ? 0 : 0.8;
    this.master.connect(comp).connect(ctx.destination);

    // 2 s of white noise, shared by screech / whoosh / thuds
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // Engine
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 400;
    this.engFilter.Q.value = 6;
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engFilter.connect(this.engGain).connect(this.master);
    this.osc1 = ctx.createOscillator();
    this.osc1.type = 'sawtooth';
    this.osc2 = ctx.createOscillator();
    this.osc2.type = 'sawtooth';
    this.osc2.detune.value = 12;
    this.osc3 = ctx.createOscillator();
    this.osc3.type = 'square';
    const subGain = ctx.createGain();
    subGain.gain.value = 0.5;
    this.osc1.connect(this.engFilter);
    this.osc2.connect(this.engFilter);
    this.osc3.connect(subGain).connect(this.engFilter);
    for (const o of [this.osc1, this.osc2, this.osc3]) o.start();

    // Drift screech
    const scrSrc = ctx.createBufferSource();
    scrSrc.buffer = this.noise;
    scrSrc.loop = true;
    this.scrFilter = ctx.createBiquadFilter();
    this.scrFilter.type = 'bandpass';
    this.scrFilter.frequency.value = 1900;
    this.scrFilter.Q.value = 9;
    this.scrGain = ctx.createGain();
    this.scrGain.gain.value = 0;
    scrSrc.connect(this.scrFilter).connect(this.scrGain).connect(this.master);
    scrSrc.start();
  }

  /** Continuous sounds for the listened-to kart; null fades everything out. */
  update(k: KartPhysics | null): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    if (!k) {
      this.engGain.gain.setTargetAtTime(0, t, 0.08);
      this.scrGain.gain.setTargetAtTime(0, t, 0.05);
      return;
    }
    const v = Math.min(1.5, k.speed / k.tuning.maxSpeed);
    // Soft "gears": pitch climbs, dips a little at each shift point.
    const gear = Math.min(3, Math.floor(v * 3.2));
    const inGear = v * 3.2 - gear;
    const boost = k.isBoosting ? 1 : 0;
    const f = 48 + gear * 22 + inGear * 55 + boost * 30 + (k.grounded ? 0 : 18);
    this.osc1.frequency.setTargetAtTime(f, t, 0.05);
    this.osc2.frequency.setTargetAtTime(f, t, 0.05);
    this.osc3.frequency.setTargetAtTime(f / 2, t, 0.05);
    const thr = Math.max(0.15, k.throttle);
    this.engFilter.frequency.setTargetAtTime(260 + thr * 900 + v * 1200 + boost * 900, t, 0.06);
    this.engGain.gain.setTargetAtTime(0.05 + thr * 0.05 + v * 0.03, t, 0.06);

    const screech = k.isDrifting && k.grounded ? 0.07 + 0.03 * k.driftStage : 0;
    this.scrGain.gain.setTargetAtTime(screech, t, screech > 0 ? 0.04 : 0.08);
    this.scrFilter.frequency.setTargetAtTime(1700 + k.driftStage * 450 + Math.sin(t * 23) * 120, t, 0.03);
  }

  /** One-shot sounds from a KartEvent bitmask. */
  events(ev: number, k: KartPhysics): void {
    if (!this.ctx || !ev) return;
    if (ev & KartEvent.HOP) this.blip(320, 520, 0.08, 0.05, 'triangle');
    if (ev & KartEvent.LAND) this.thud(0.06);
    if (ev & KartEvent.STAGE_UP) this.chime(k.driftStage);
    if (ev & KartEvent.BOOST) this.whoosh(k.boostStage === 2 ? 1 : 0.65);
    if (ev & KartEvent.WALL && k.lastWallImpact > 2.5) this.clank(Math.min(1, k.lastWallImpact / 14));
    if (ev & KartEvent.FALL) {
      // Falling whistle + distant rumble.
      this.blip(900, 140, 1.0, 0.08, 'sine');
      this.noiseBurst(1.0, 'lowpass', 900, 120, 1, 0.12);
    }
    if (ev & KartEvent.RESPAWN) [523, 784].forEach((n, i) => this.blip(n, n, 0.12, 0.05, 'triangle', 0, i * 0.07));
    if (ev & KartEvent.BUMP && k.lastBumpImpact > 2.5) this.thud(Math.min(0.18, k.lastBumpImpact / 40));
  }

  /** Menu / tutorial interface sounds. */
  ui(kind: 'move' | 'select' | 'step' | 'back'): void {
    if (!this.ctx) return;
    if (kind === 'move') this.blip(880, 990, 0.05, 0.03, 'triangle');
    else if (kind === 'select') [660, 990].forEach((n, i) => this.blip(n, n, 0.12, 0.05, 'triangle', 0, i * 0.06));
    else if (kind === 'back') this.blip(520, 380, 0.09, 0.04, 'triangle');
    else [784, 988, 1175].forEach((n, i) => this.blip(n, n, 0.2, 0.06, 'sine', 0, i * 0.07));
  }

  countdownBeep(go: boolean): void {
    if (!this.ctx) return;
    this.blip(go ? 1046 : 523, go ? 1046 : 523, go ? 0.5 : 0.18, 0.12, 'square', 1800);
  }

  lapChime(final: boolean): void {
    if (!this.ctx) return;
    const notes = final ? [659, 784, 988, 1319] : [784, 988];
    notes.forEach((n, i) => this.blip(n, n, 0.18, 0.07, 'triangle', 0, i * 0.08));
  }

  fanfare(win: boolean): void {
    if (!this.ctx) return;
    const notes = win ? [523, 659, 784, 1046, 784, 1046] : [523, 494, 440, 523];
    notes.forEach((n, i) => this.blip(n, n, 0.22, 0.08, 'square', 2400, i * 0.11));
  }

  // ---------------------------------------------------------------- voices

  /** Pitched envelope blip (optionally low-passed, optionally delayed). */
  private blip(f0: number, f1: number, dur: number, vol: number, type: OscillatorType, lp = 0, delay = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    let node: AudioNode = o;
    if (lp > 0) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = lp;
      node = o.connect(f);
    }
    node.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noiseBurst(dur: number, filterType: BiquadFilterType, f0: number, f1: number, q: number, vol: number): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.8);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.06, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  /** Mini-turbo charge stage reached: rising sparkle. */
  private chime(stage: number): void {
    const base = stage === 2 ? [988, 1319, 1661, 1976] : [659, 880, 1109];
    base.forEach((n, i) => {
      this.blip(n, n, 0.25, 0.06, 'sine', 0, i * 0.045);
      this.blip(n * 2, n * 2, 0.12, 0.015, 'triangle', 0, i * 0.045);
    });
  }

  private whoosh(strength: number): void {
    this.noiseBurst(0.75 * (0.8 + strength * 0.4), 'bandpass', 380, 3200, 1.6, 0.35 * strength);
    this.blip(140, 45, 0.35, 0.22 * strength, 'sine');
  }

  private thud(vol: number): void {
    this.noiseBurst(0.12, 'lowpass', 600, 120, 1, vol * 1.6);
    this.blip(110, 50, 0.12, vol, 'sine');
  }

  private clank(s: number): void {
    this.noiseBurst(0.2, 'bandpass', 2400, 700, 3, 0.25 * s);
    this.blip(180, 70, 0.18, 0.12 * s, 'square', 900);
  }
}
