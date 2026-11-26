import type { DataConnection, Peer as PeerType } from 'peerjs';

/**
 * Room multiplayer over WebRTC (PeerJS), up to 4 players, host-as-hub.
 *
 * The host registers a peer id derived from a short room code on the public
 * PeerJS signalling broker and shares `?room=CODE`. Guests connect ONLY to the
 * host (a star): the host assigns each a grid slot (1–3), broadcasts the lobby,
 * relays every guest's kart snapshots to the others, and simulates the bots
 * itself so every screen sees the same bots. Each human client stays
 * authoritative for its own kart and streams 25 Hz snapshots (RemoteKart.ts
 * interpolates them). peerjs is loaded lazily so single-player never pays for it.
 */
export type NetState = 'idle' | 'creating' | 'waiting' | 'joining' | 'connected' | 'error';

export interface LobbyPlayer {
  slot: number;
  name: string;
}

export interface RoomSettings {
  /** Track id, or 'random' (resolved by the host at start). */
  track: string;
  /** 1–5, or 0 = random (resolved at start). */
  laps: number;
  /** Fill empty slots with AI bots. */
  bots: boolean;
}

export interface StartSlot {
  slot: number;
  kind: 'human' | 'bot';
  name: string;
}

export type NetMessage =
  | { t: 'hello'; v: number }
  | { t: 'welcome'; slot: number }
  | { t: 'full' }
  | { t: 'lobby'; players: LobbyPlayer[]; settings: RoomSettings }
  | { t: 'start'; e: number; track: string; laps: number; slots: StartSlot[] }
  /** Guest → host: my kart. */
  | { t: 's'; d: number[] }
  /** Host → guests: karts by slot (host's own, bots, relayed guests). */
  | { t: 'S'; k: [number, number[]][] }
  | { t: 'ping'; ts: number }
  | { t: 'pong'; ts: number }
  | { t: 'bye' };

const PREFIX = 'neurokart64-';
const PROTOCOL = 2;
export const MAX_PLAYERS = 4;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L

export function makeRoomCode(): string {
  let s = '';
  for (let i = 0; i < 5; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}

export function roomFromURL(): string | null {
  const r = new URLSearchParams(location.search).get('room');
  return r && /^[A-Z0-9]{3,10}$/i.test(r) ? r.toUpperCase() : null;
}

export function roomLink(code: string): string {
  return `${location.origin}${location.pathname}?room=${code}`;
}

interface Link {
  conn: DataConnection;
  slot: number;
  lastHeard: number;
  ping: number;
}

export class Multiplayer {
  state: NetState = 'idle';
  code = '';
  isHost = false;
  /** This client's grid slot (host = 0; guests get theirs in 'welcome'). */
  mySlot = 0;
  error = '';
  /** Messages for the game; `from` = sender's slot (0 = host). */
  onMessage: (m: NetMessage, from: number) => void = () => {};
  onStateChange: () => void = () => {};
  /** Host: a guest joined (no arg) or left (its slot). */
  onPeersChange: (left?: number) => void = () => {};
  private peer: PeerType | null = null;
  /** Host: one link per guest. Guest: exactly one link (to the host, slot 0). */
  private readonly links = new Map<string, Link>();
  private pingTimer = 0;

  constructor() {
    // Closing the tab doesn't close WebRTC channels promptly; say goodbye explicitly.
    window.addEventListener('pagehide', () => {
      for (const l of this.links.values()) if (l.conn.open) l.conn.send({ t: 'bye' });
    });
  }

  get connected(): boolean {
    return this.state === 'connected';
  }

  /** Host with the room open, or guest in a room. */
  get inRoom(): boolean {
    return this.state === 'connected' || (this.isHost && this.state === 'waiting');
  }

  /** Host: occupied slots (host first). */
  get humanSlots(): number[] {
    const guests = [...this.links.values()].filter((l) => l.conn.open).map((l) => l.slot);
    return [0, ...guests].sort((a, b) => a - b);
  }

  /** Mean round-trip time to the other end(s), ms. */
  get ping(): number {
    const ls = [...this.links.values()].filter((l) => l.ping > 0);
    return ls.length ? ls.reduce((s, l) => s + l.ping, 0) / ls.length : 0;
  }

  private set(state: NetState, error = ''): void {
    this.state = state;
    this.error = error;
    this.onStateChange();
  }

  private async newPeer(id?: string): Promise<PeerType> {
    const { Peer } = await import('peerjs');
    return id ? new Peer(id, { debug: 0 }) : new Peer({ debug: 0 });
  }

  /** Open a room and accept up to 3 guests. */
  async host(attempt = 0): Promise<void> {
    this.leave(false);
    this.isHost = true;
    this.mySlot = 0;
    this.code = makeRoomCode();
    this.set('creating');
    const peer = await this.newPeer(PREFIX + this.code);
    this.peer = peer;
    peer.on('open', () => {
      if (this.peer !== peer) return;
      this.startHeartbeat();
      this.set('waiting');
    });
    peer.on('connection', (c) => {
      const used = new Set([...this.links.values()].map((l) => l.slot));
      const free = [1, 2, 3].find((s) => !used.has(s));
      if (free === undefined) {
        c.on('open', () => {
          c.send({ t: 'full' });
          window.setTimeout(() => c.close(), 300);
        });
        return;
      }
      this.attach(c, free);
    });
    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      if (err.type === 'unavailable-id' && attempt < 3) void this.host(attempt + 1);
      else if (err.type === 'peer-unavailable') return; // a guest vanished mid-handshake
      else this.fail(err.type === 'network' || err.type === 'server-error' ? 'Signalling server unreachable' : err.message);
    });
    peer.on('disconnected', () => {
      // Lost the broker; established P2P links keep working, so only retry quietly.
      if (this.peer === peer && !peer.destroyed) peer.reconnect();
    });
  }

  /** Join a room by code. */
  async join(code: string): Promise<void> {
    this.leave(false);
    this.isHost = false;
    this.code = code.toUpperCase();
    this.set('joining');
    const peer = await this.newPeer();
    this.peer = peer;
    peer.on('open', () => {
      if (this.peer !== peer) return;
      this.attach(peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' }), 0);
    });
    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      this.fail(err.type === 'peer-unavailable' ? `Room ${this.code} not found (host closed it?)` : err.message);
    });
  }

  private attach(c: DataConnection, slot: number): void {
    const link: Link = { conn: c, slot, lastHeard: performance.now(), ping: 0 };
    this.links.set(c.connectionId, link);
    const timeout = window.setTimeout(() => {
      if (!c.open && this.links.has(c.connectionId)) {
        this.links.delete(c.connectionId);
        if (!this.isHost) this.fail('Could not connect (firewall / NAT?)');
      }
    }, 15000);
    c.on('open', () => {
      window.clearTimeout(timeout);
      link.lastHeard = performance.now();
      if (this.isHost) {
        c.send({ t: 'welcome', slot });
        this.onPeersChange();
      } else {
        c.send({ t: 'hello', v: PROTOCOL });
        this.startHeartbeat();
      }
    });
    c.on('data', (raw) => {
      const m = raw as NetMessage;
      if (!m || typeof m !== 'object') return;
      link.lastHeard = performance.now();
      if (m.t === 'ping') c.send({ t: 'pong', ts: m.ts });
      else if (m.t === 'pong') {
        const rtt = performance.now() - m.ts;
        link.ping = link.ping ? link.ping * 0.7 + rtt * 0.3 : rtt;
      } else if (m.t === 'bye') this.dropLink(link, 'The host closed the room');
      else if (m.t === 'full') this.fail('That room is full (4 players)');
      else if (m.t === 'welcome') {
        if (this.isHost) return;
        this.mySlot = m.slot;
        this.set('connected');
      } else this.onMessage(m, link.slot);
    });
    c.on('close', () => this.dropLink(link, 'Lost connection to the host'));
    c.on('error', () => this.dropLink(link, 'Connection lost'));
  }

  private startHeartbeat(): void {
    window.clearInterval(this.pingTimer);
    this.pingTimer = window.setInterval(() => {
      const now = performance.now();
      for (const l of [...this.links.values()]) {
        if (!l.conn.open) continue;
        // Pings flow even from a background tab, so 8 s of silence = gone.
        if (now - l.lastHeard > 8000) this.dropLink(l, 'The host timed out');
        else l.conn.send({ t: 'ping', ts: now });
      }
    }, 1000);
  }

  private dropLink(link: Link, guestMsg: string): void {
    if (!this.links.has(link.conn.connectionId)) return;
    this.links.delete(link.conn.connectionId);
    link.conn.close();
    if (this.isHost) this.onPeersChange(link.slot);
    else this.fail(guestMsg);
  }

  private fail(msg: string): void {
    this.leave(false);
    this.set('error', msg);
  }

  /** Guest → host, or host → every guest. */
  send(m: NetMessage): void {
    for (const l of this.links.values()) if (l.conn.open) l.conn.send(m);
  }

  /** Host → every guest except one slot. */
  broadcast(m: NetMessage, exceptSlot = -1): void {
    for (const l of this.links.values()) if (l.conn.open && l.slot !== exceptSlot) l.conn.send(m);
  }

  leave(notify = true): void {
    window.clearInterval(this.pingTimer);
    const links = [...this.links.values()];
    for (const l of links) if (l.conn.open) l.conn.send({ t: 'bye' });
    const peer = this.peer;
    this.links.clear();
    this.peer = null;
    // Give the 'bye' a moment to flush before tearing the channels down.
    window.setTimeout(() => {
      for (const l of links) l.conn.close();
      peer?.destroy();
    }, 150);
    if (notify) this.set('idle');
  }
}
