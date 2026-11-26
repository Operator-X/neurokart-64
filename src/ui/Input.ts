import type { KartInput } from '../physics/KartPhysics.ts';

/**
 * Keyboard → KartInput. WASD / arrows to drive, Space to hop/drift.
 * One-shot key handlers can be registered for UI toggles.
 */
const GAME_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

export class KeyboardInput {
  private readonly down = new Set<string>();
  private readonly handlers = new Map<string, () => void>();

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (!e.repeat) this.handlers.get(e.code)?.();
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  /** Register a handler for a KeyboardEvent.code, e.g. 'KeyR'. */
  on(code: string, fn: () => void): void {
    this.handlers.set(code, fn);
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  read(out: KartInput): KartInput {
    const left = this.isDown('KeyA') || this.isDown('ArrowLeft');
    const right = this.isDown('KeyD') || this.isDown('ArrowRight');
    out.steer = (right ? 1 : 0) - (left ? 1 : 0);
    out.throttle = this.isDown('KeyW') || this.isDown('ArrowUp') ? 1 : 0;
    out.brake = this.isDown('KeyS') || this.isDown('ArrowDown') ? 1 : 0;
    out.hop = this.isDown('Space');
    return out;
  }
}
