import { TUTORIAL_STEPS, type Tutorial } from '../game/Tutorial.ts';
import { NUM_WEIGHTS } from '../ai/NeuralAgent.ts';
import { fmtTime } from './TelemetryHUD.ts';

/**
 * Front-end screens: main menu (over a live attract-mode race), pause menu and
 * the tutorial coach panel. Keyboard (↑/↓/Enter, 1-5) and mouse both work.
 */
export type MenuItemId = 'gp' | 'tutorial' | 'learn' | 'online' | 'tech';

export interface MenuTrackInfo {
  index: number;
  count: number;
  name: string;
  tagline: string;
  difficulty: number;
  /** SVG path (220×120 viewBox) of the circuit from above. */
  path: string;
  start: [number, number];
  rivalsBest: number;
  laps: number;
  walls: boolean;
}

export interface MenuInfo {
  pbRace: number;
  pbLap: number;
  tutorialDone: boolean;
  muted: boolean;
  track: MenuTrackInfo;
}

interface Item {
  id: MenuItemId;
  label: string;
  sub: string;
}

const DIFF = ['', 'EASY', 'MEDIUM', 'HARD', 'NIGHTMARE'];

const ITEMS: Item[] = [
  { id: 'gp', label: 'Grand Prix', sub: 'Race 3 neural rivals' },
  { id: 'tutorial', label: 'Tutorial', sub: 'Learn to hop-drift in 2 minutes' },
  { id: 'learn', label: 'Watch AI Learn', sub: 'Neuroevolution live, from scratch' },
  { id: 'online', label: 'Online Rooms', sub: 'Up to 4 players, bots fill the rest' },
  { id: 'tech', label: 'How it works', sub: 'Physics & AI architecture' },
];

const t = (v: number) => (Number.isFinite(v) && v > 0 ? fmtTime(v) : '—');

function card(id: MenuItemId, info: MenuInfo): string {
  const facts = (rows: [string, string][]) =>
    `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  switch (id) {
    case 'gp':
      return `<p class="eyebrow">Race · ${info.track.name}</p><h2>Grand Prix</h2>
        <p>${info.track.laps === 3 ? 'Three' : info.track.laps === 2 ? 'Two' : String(info.track.laps)} laps${info.track.walls ? '' : ' with <b class="bad">no walls</b>'} against <b>AXON</b>, <b>SYNAPSE</b> and <b>DENDRITE</b>: one neural network that learned to drive by evolution and discovered drifting on its own.</p>
        ${facts([
          ['Rivals\' best lap', t(info.track.rivalsBest)],
          ['Your best race', t(info.pbRace)],
          ['Your best lap', t(info.pbLap)],
        ])}`;
    case 'tutorial':
      return `<p class="eyebrow">Learn</p><h2>Tutorial</h2>
        <p>Solo on the track. Throttle, steering, hops, drifts and both mini-turbo levels, checked live against your real driving. Then see the track the way the AI sees it.</p>
        ${facts([
          ['Steps', `${TUTORIAL_STEPS.length} interactive`],
          ['Time', '≈ 2 minutes'],
          ['Status', info.tutorialDone ? '<span class="ok">Completed ✓</span>' : 'Not yet: start here'],
        ])}`;
    case 'learn':
      return `<p class="eyebrow">Explainable AI</p><h2>Watch AI Learn</h2>
        <p>Twenty brand-new random brains try to drive. The best four survive, the rest are bred by crossover and mutation. Watch them go from crashing to lapping, then race the result.</p>
        ${facts([
          ['Population', '20 ghosts · 4 elites'],
          ['Network', `7 → 10 → 3 · ${NUM_WEIGHTS} weights`],
          ['Typical', 'laps in ~10 generations'],
        ])}`;
    case 'online':
      return `<p class="eyebrow">Multiplayer</p><h2>Online Rooms</h2>
        <p>Open a room, share the link, and race up to 3 friends. You choose the track and laps (or roll the dice), and AI bots can fill any empty slots.</p>
        ${facts([
          ['Players', 'up to 4 · bots optional'],
          ['Sync', '25 Hz + 100 ms interpolation'],
          ['Setup', 'no account, just a link'],
        ])}`;
    case 'tech':
      return `<p class="eyebrow">Under the hood</p><h2>How it works</h2>
        <p>Deterministic 60 Hz kart physics, a banked spline track, and tiny neural networks you can watch think.</p>
        ${facts([
          ['Physics', 'fixed Δt, hop-drift, mini-turbos'],
          ['Track', 'Catmull-Rom, O(1) projection'],
          ['Assets', 'zero: all procedural'],
        ])}`;
  }
}

/** Arrow/WASD + Enter navigation helper shared by the menus. */
function navKey(e: KeyboardEvent): 'up' | 'down' | 'go' | null {
  switch (e.code) {
    case 'ArrowUp':
    case 'KeyW':
      return 'up';
    case 'ArrowDown':
    case 'KeyS':
      return 'down';
    case 'Enter':
    case 'Space':
      return 'go';
  }
  return null;
}

export class MainMenu {
  readonly root: HTMLDivElement;
  onSelect: (id: MenuItemId) => void = () => {};
  onMove: () => void = () => {};
  onMute: () => void = () => {};
  /** ← / → : previous / next circuit. */
  onTrack: (dir: number) => void = () => {};
  /** Return true while another overlay (e.g. tech modal) owns the keyboard. */
  isBlocked: () => boolean = () => false;
  private selected = 0;
  private info!: MenuInfo;
  private readonly list: HTMLUListElement;
  private readonly cardEl: HTMLElement;
  private readonly muteEl: HTMLButtonElement;

  constructor() {
    this.root = document.createElement('div');
    this.root.className = 'menu';
    this.root.innerHTML = `
      <div class="menu-left">
        <p class="eyebrow">Physics × Neuroevolution</p>
        <h1 class="logo">AFTER<br/><span>GLOW</span></h1>
        <p class="tag">Race neural networks that taught themselves to drive, and watch them think.</p>
        <ul class="menu-list">${ITEMS.map(
          (it, i) =>
            `<li data-i="${i}"><span class="n">0${i + 1}</span><div><b>${it.label}</b><small>${it.sub}</small></div><em class="badge" data-badge="${it.id}"></em></li>`,
        ).join('')}</ul>
        <div class="menu-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> select · <kbd>←</kbd> <kbd>→</kbd> track · <kbd>Enter</kbd> go</span><button class="mute" data-el="mute"></button></div>
      </div>
      <div class="menu-right">
        <section class="track-pick">
          <header><span class="eyebrow" data-el="tpCount"></span><span class="diff" data-el="tpDiff"></span></header>
          <div class="tp-row">
            <button class="tp-arrow" data-dir="-1" aria-label="Previous track">◀</button>
            <svg viewBox="0 0 220 120" class="tp-map" data-el="tpMap"></svg>
            <button class="tp-arrow" data-dir="1" aria-label="Next track">▶</button>
          </div>
          <b class="tp-name" data-el="tpName"></b>
          <small class="tp-tag" data-el="tpTag"></small>
        </section>
        <aside class="menu-card"></aside>
      </div>
      <div class="live-chip"><i class="dot live"></i>LIVE · neural karts racing behind this menu</div>`;
    document.body.appendChild(this.root);
    this.list = this.root.querySelector('.menu-list')!;
    this.cardEl = this.root.querySelector('.menu-card')!;
    this.muteEl = this.root.querySelector('[data-el=mute]')!;

    this.list.addEventListener('pointermove', (e) => {
      const li = (e.target as HTMLElement).closest('li');
      if (li && Number(li.dataset.i) !== this.selected) this.select(Number(li.dataset.i));
    });
    this.list.addEventListener('click', (e) => {
      const li = (e.target as HTMLElement).closest('li');
      if (li) this.onSelect(ITEMS[Number(li.dataset.i)].id);
    });
    this.muteEl.onclick = () => this.onMute();
    this.root.querySelectorAll<HTMLButtonElement>('.tp-arrow').forEach((b) => (b.onclick = () => this.onTrack(Number(b.dataset.dir))));
    window.addEventListener('keydown', (e) => {
      if (!this.visible || this.isBlocked() || e.repeat) return;
      const k = navKey(e);
      if (k === 'up') this.select((this.selected + ITEMS.length - 1) % ITEMS.length);
      else if (k === 'down') this.select((this.selected + 1) % ITEMS.length);
      else if (k === 'go') this.onSelect(ITEMS[this.selected].id);
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.onTrack(-1);
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') this.onTrack(1);
      else if (/^Digit[1-5]$/.test(e.code)) this.onSelect(ITEMS[Number(e.code.slice(5)) - 1].id);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, { capture: true });
  }

  get visible(): boolean {
    return this.root.classList.contains('show');
  }

  show(info: MenuInfo): void {
    this.info = info;
    if (!this.visible) this.selected = info.tutorialDone ? 0 : 1;
    this.root.classList.add('show');
    this.render();
  }

  hide(): void {
    this.root.classList.remove('show');
  }

  setMuted(muted: boolean): void {
    this.info.muted = muted;
    this.muteEl.innerHTML = `<kbd>N</kbd> sound ${muted ? 'OFF' : 'ON'}`;
  }

  private select(i: number): void {
    this.selected = i;
    this.onMove();
    this.render();
  }

  private render(): void {
    this.list.querySelectorAll('li').forEach((li, i) => li.classList.toggle('sel', i === this.selected));
    const badge = this.root.querySelector<HTMLElement>('[data-badge=tutorial]')!;
    badge.textContent = this.info.tutorialDone ? '✓' : 'START HERE';
    badge.classList.toggle('done', this.info.tutorialDone);
    this.cardEl.innerHTML = card(ITEMS[this.selected].id, this.info) + '<p class="cta">Press <kbd>Enter</kbd> ▶</p>';
    const tr = this.info.track;
    const q = (n: string) => this.root.querySelector<HTMLElement>(`[data-el=${n}]`)!;
    q('tpCount').textContent = `Track ${tr.index + 1} / ${tr.count}`;
    q('tpDiff').innerHTML = `${'<i class="on"></i>'.repeat(tr.difficulty)}${'<i></i>'.repeat(Math.max(0, 3 - tr.difficulty))} ${DIFF[tr.difficulty]}`;
    q('tpDiff').classList.toggle('nightmare', tr.difficulty >= 4);
    this.root.querySelector('.track-pick')!.classList.toggle('nightmare', tr.difficulty >= 4);
    q('tpName').textContent = tr.name;
    q('tpTag').textContent = tr.tagline.replace(/^(easy|medium|hard|nightmare):\s*/i, '');
    q('tpMap').innerHTML = `<path d="${tr.path}" class="tp-road"/><path d="${tr.path}" class="tp-line"/><circle cx="${tr.start[0].toFixed(1)}" cy="${tr.start[1].toFixed(1)}" r="4" class="tp-start"/>`;
    this.setMuted(this.info.muted);
  }
}

// ---------------------------------------------------------------------------

export type PauseAction = 'resume' | 'restart' | 'menu';

export class PauseMenu {
  readonly root: HTMLDivElement;
  onAction: (a: PauseAction) => void = () => {};
  private selected = 0;
  private readonly buttons: HTMLButtonElement[];

  constructor() {
    this.root = document.createElement('div');
    this.root.className = 'pause';
    this.root.innerHTML = `<div class="pause-card">
        <h2>PAUSED</h2>
        <button data-a="resume">Resume <small>Esc</small></button>
        <button data-a="restart">Restart</button>
        <button data-a="menu">Main menu</button>
      </div>`;
    document.body.appendChild(this.root);
    this.buttons = [...this.root.querySelectorAll('button')];
    this.buttons.forEach((b, i) => {
      b.onclick = () => this.onAction(b.dataset.a as PauseAction);
      b.onpointermove = () => this.select(i);
    });
    window.addEventListener('keydown', (e) => {
      if (!this.visible || e.repeat) return;
      const k = navKey(e);
      if (k === 'up') this.select((this.selected + 2) % 3);
      else if (k === 'down') this.select((this.selected + 1) % 3);
      else if (k === 'go') this.onAction(this.buttons[this.selected].dataset.a as PauseAction);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, { capture: true });
  }

  get visible(): boolean {
    return this.root.classList.contains('show');
  }

  show(restartLabel: string): void {
    this.buttons[1].textContent = restartLabel;
    this.root.classList.add('show');
    this.select(0);
  }

  hide(): void {
    this.root.classList.remove('show');
  }

  private select(i: number): void {
    this.selected = i;
    this.buttons.forEach((b, j) => b.classList.toggle('sel', j === i));
  }
}

// ---------------------------------------------------------------------------

export type TutorialAction = 'skip' | 'gp' | 'menu' | 'replay';

export class TutorialPanel {
  readonly root: HTMLDivElement;
  onAction: (a: TutorialAction) => void = () => {};
  private shownIndex = -1;
  private shownDone = false;
  private readonly coach: HTMLElement;
  private readonly doneEl: HTMLElement;

  constructor() {
    this.root = document.createElement('div');
    this.root.className = 'tutorial';
    this.root.innerHTML = `
      <section class="coach">
        <div class="coach-top"><span class="eyebrow" data-el="count"></span><span class="dots" data-el="dots"></span></div>
        <h3 data-el="title"></h3>
        <p data-el="text"></p>
        <div class="tbar"><i data-el="bar"></i></div>
        <p class="hint" data-el="hint"></p>
        <div class="coach-foot"><button data-a="skip" data-el="skip">Skip step</button><span><kbd>Esc</kbd> pause</span></div>
        <div class="check" data-el="check">✓</div>
      </section>
      <section class="tdone">
        <p class="eyebrow">Tutorial complete</p>
        <h2>You can drift. 🏁</h2>
        <p>Now try it against the neural rivals. They chain ≈ 4–5 mini-turbos per lap, and you just learned how.</p>
        <button class="lbtn primary" data-a="gp">Race the neural rivals ▶</button>
        <div class="lrow"><button class="lbtn" data-a="replay">Replay tutorial</button><button class="lbtn" data-a="menu">Main menu</button></div>
      </section>`;
    document.body.appendChild(this.root);
    this.coach = this.root.querySelector('.coach')!;
    this.doneEl = this.root.querySelector('.tdone')!;
    this.root.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
      if (a) this.onAction(a as TutorialAction);
    });
  }

  private el(name: string): HTMLElement {
    return this.root.querySelector(`[data-el=${name}]`)!;
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('show', v);
    this.shownIndex = -1;
    this.shownDone = false;
  }

  update(tut: Tutorial): void {
    if (tut.done !== this.shownDone) {
      this.shownDone = tut.done;
      this.coach.classList.toggle('hidden', tut.done);
      this.doneEl.classList.toggle('show', tut.done);
    }
    if (tut.done) return;
    if (tut.index !== this.shownIndex) {
      this.shownIndex = tut.index;
      const s = tut.step;
      this.el('count').textContent = `Step ${tut.index + 1} / ${TUTORIAL_STEPS.length}`;
      this.el('title').textContent = s.title;
      this.el('text').innerHTML = s.text;
      this.el('skip').textContent = s.info ? 'Got it ▶' : 'Skip step';
      this.el('dots').innerHTML = TUTORIAL_STEPS.map(
        (_, i) => `<i class="${i < tut.index ? 'done' : i === tut.index ? 'cur' : ''}"></i>`,
      ).join('');
      this.coach.classList.remove('enter');
      void this.coach.offsetWidth;
      this.coach.classList.add('enter');
    }
    this.el('bar').style.width = `${(tut.progress * 100).toFixed(1)}%`;
    const hint = this.el('hint');
    if (hint.textContent !== tut.hint) hint.textContent = tut.hint;
    this.coach.classList.toggle('complete', tut.celebrate > 0);
  }
}
