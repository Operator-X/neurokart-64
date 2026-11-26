import type { DataConnection, Peer as PeerType } from 'peerjs';

/**
 * 1v1 room-link multiplayer over WebRTC (PeerJS).
 *
 * The host registers a peer id derived from a short room code on the public
 * PeerJS signalling broker and shares `?room=CODE`; the guest connects to that
 * id. After the handshake all traffic is peer-to-peer on a reliable, ordered
 * JSON data channel. Each client is authoritative for its own kart and streams
 * snapshots at 25 Hz; the other side renders them with interpolation
 * (see RemoteKart.ts). peerjs is loaded lazily so single-player never pays for it.
 */
export type NetState = 'idle' | 'creating' | 'waiting' | 'joining' | 'connected' | 'error';

export type NetMessage =
  | { t: 'hello'; v: number; track?: string }
  | { t: 'start'; e: number }
  | { t: 's'; d: number[] }
  | { t: 'ping'; ts: number }
  | { t: 'pong'; ts: number }
  | { t: 'bye' };

const PREFIX = 'neurokart64-';
const PROTOCOL = 1;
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

export class Multiplayer {
  state: NetState = 'idle';
  code = '';
  isHost = false;
  /** Circuit id announced in the hello (the host's choice wins). */
  trackId = '';
  ping = 0;
  error = '';
  onMessage: (m: NetMessage) => void = () => {};
  onStateChange: () => void = () => {};
  private peer: PeerType | null = null;
  private conn: DataConnection | null = null;
  private pingTimer = 0;
  private lastHeard = 0;

  constructor() {
    // Closing the tab doesn't close a WebRTC channel promptly; say goodbye explicitly.
    window.addEventListener('pagehide', () => {
      if (this.conn?.open) this.conn.send({ t: 'bye' });
    });
  }

  get connected(): boolean {
    return this.state === 'connected';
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

  /** Create a room and wait for a guest. */
  async host(attempt = 0): Promise<void> {
    this.leave(false);
    this.isHost = true;
    this.code = makeRoomCode();
    this.set('creating');
    const peer = await this.newPeer(PREFIX + this.code);
    this.peer = peer;
    peer.on('open', () => {
      if (this.peer === peer) this.set('waiting');
    });
    peer.on('connection', (c) => {
      if (this.conn) {
        c.on('open', () => c.close()); // room is full
        return;
      }
      this.attach(c);
    });
    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      if (err.type === 'unavailable-id' && attempt < 3) void this.host(attempt + 1);
      else this.fail(err.type === 'network' || err.type === 'server-error' ? 'Signalling server unreachable' : err.message);
    });
    peer.on('disconnected', () => {
      // Lost the broker; an established P2P link keeps working, so only retry quietly.
      if (this.peer === peer && !peer.destroyed) peer.reconnect();
    });
  }

  /** Join an existing room by code. */
  async join(code: string): Promise<void> {
    this.leave(false);
    this.isHost = false;
    this.code = code.toUpperCase();
    this.set('joining');
    const peer = await this.newPeer();
    this.peer = peer;
    peer.on('open', () => {
      if (this.peer !== peer) return;
      this.attach(peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' }));
    });
    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      this.fail(err.type === 'peer-unavailable' ? `Room ${this.code} not found (host closed it?)` : err.message);
    });
  }

  private attach(c: DataConnection): void {
    this.conn = c;
    const timeout = window.setTimeout(() => {
      if (this.conn === c && this.state !== 'connected') this.fail('Could not connect (firewall / NAT?)');
    }, 15000);
    c.on('open', () => {
      window.clearTimeout(timeout);
      if (this.conn !== c) return;
      this.lastHeard = performance.now();
      this.set('connected');
      this.send({ t: 'hello', v: PROTOCOL, track: this.trackId });
      this.pingTimer = window.setInterval(() => {
        // Heartbeat: pings flow even from a background tab, so silence = gone.
        if (performance.now() - this.lastHeard > 8000) this.dropped('Rival timed out');
        else this.send({ t: 'ping', ts: performance.now() });
      }, 1000);
    });
    c.on('data', (raw) => {
      const m = raw as NetMessage;
      if (!m || typeof m !== 'object') return;
      this.lastHeard = performance.now();
      if (m.t === 'ping') this.send({ t: 'pong', ts: m.ts });
      else if (m.t === 'pong') this.ping = this.ping ? this.ping * 0.7 + (performance.now() - m.ts) * 0.3 : performance.now() - m.ts;
      else if (m.t === 'bye') this.dropped('Rival left the room');
      else this.onMessage(m);
    });
    c.on('close', () => {
      if (this.conn === c) this.dropped('Rival disconnected');
    });
    c.on('error', () => {
      if (this.conn === c) this.dropped('Connection lost');
    });
  }

  private dropped(msg: string): void {
    window.clearInterval(this.pingTimer);
    const c = this.conn;
    this.conn = null;
    this.ping = 0;
    c?.close();
    if (this.isHost && this.peer && !this.peer.destroyed) this.set('waiting', msg); // room stays open
    else this.fail(msg);
  }

  private fail(msg: string): void {
    this.leave(false);
    this.set('error', msg);
  }

  send(m: NetMessage): void {
    if (this.conn?.open) this.conn.send(m);
  }

  leave(notify = true): void {
    window.clearInterval(this.pingTimer);
    if (this.conn?.open) {
      this.conn.send({ t: 'bye' });
    }
    const conn = this.conn;
    const peer = this.peer;
    this.conn = null;
    this.peer = null;
    this.ping = 0;
    // Give the 'bye' a moment to flush before tearing the channel down.
    window.setTimeout(() => {
      conn?.close();
      peer?.destroy();
    }, 150);
    if (notify) this.set('idle');
  }
}
