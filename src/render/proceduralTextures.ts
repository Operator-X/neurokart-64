import * as THREE from 'three';

/**
 * All textures are drawn at runtime on 2D canvases — zero image assets.
 */

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

function toTexture(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Road surface. U runs across the road (0 = left edge, 1 = right edge),
 * V runs along the track and repeats. Returns a diffuse map and a separate
 * emissive map (lane lines only) which the road shader tints with the
 * per-vertex rainbow hue.
 */
export function makeRoadTextures(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const W = 512;
  const H = 512;
  const [mc, m] = canvas(W, H);
  const [ec, e] = canvas(W, H);

  // Diffuse: deep indigo asphalt with a faint tech grid.
  const g = m.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, '#0d0f22');
  g.addColorStop(0.5, '#151833');
  g.addColorStop(1, '#0d0f22');
  m.fillStyle = g;
  m.fillRect(0, 0, W, H);
  m.strokeStyle = 'rgba(140,150,255,0.07)';
  m.lineWidth = 1;
  for (let x = 0; x <= W; x += 32) {
    m.beginPath();
    m.moveTo(x + 0.5, 0);
    m.lineTo(x + 0.5, H);
    m.stroke();
  }
  for (let y = 0; y <= H; y += 32) {
    m.beginPath();
    m.moveTo(0, y + 0.5);
    m.lineTo(W, y + 0.5);
    m.stroke();
  }

  // Emissive: black except glowing lane strips.
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  // faint full-surface glow so the road reads as luminous, not black
  e.fillStyle = 'rgba(255,255,255,0.05)';
  e.fillRect(0, 0, W, H);

  const strip = (u: number, width: number, alpha: number, dashed: boolean) => {
    const x = u * W;
    for (const [ctx, a] of [
      [e, alpha],
      [m, alpha * 0.6],
    ] as const) {
      // soft halo
      const halo = ctx.createLinearGradient(x - width * 3, 0, x + width * 3, 0);
      halo.addColorStop(0, 'rgba(255,255,255,0)');
      halo.addColorStop(0.5, `rgba(255,255,255,${a * 0.35})`);
      halo.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = halo;
      const segs = dashed ? [[0, H * 0.55]] : [[0, H]];
      for (const [y0, len] of segs) ctx.fillRect(x - width * 3, y0, width * 6, len);
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      for (const [y0, len] of segs) ctx.fillRect(x - width / 2, y0, width, len);
    }
  };
  // Edge lines (solid), lane dividers (dashed), bright centre line.
  strip(0.025, 10, 1, false);
  strip(0.975, 10, 1, false);
  strip(0.25, 5, 0.75, true);
  strip(0.75, 5, 0.75, true);
  strip(0.5, 7, 0.95, true);

  // Chevron "speed" marks between lanes, very subtle.
  e.strokeStyle = 'rgba(255,255,255,0.12)';
  e.lineWidth = 6;
  for (const cx of [0.375, 0.625]) {
    const x = cx * W;
    e.beginPath();
    e.moveTo(x - 30, H * 0.85);
    e.lineTo(x, H * 0.7);
    e.lineTo(x + 30, H * 0.85);
    e.stroke();
  }

  return { map: toTexture(mc), emissive: toTexture(ec) };
}

/** Alternating curb blocks along V. */
export function makeCurbTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(32, 128);
  ctx.fillStyle = '#ff2bd6';
  ctx.fillRect(0, 0, 32, 64);
  ctx.fillStyle = '#eef0ff';
  ctx.fillRect(0, 64, 32, 64);
  // thin dark separators
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(0, 0, 32, 3);
  ctx.fillRect(0, 64, 32, 3);
  return toTexture(c);
}

/**
 * Barrier wall alpha profile. U = height fraction (0 bottom → 1 top),
 * V = along track. Bright rails at bottom and top, soft translucent middle,
 * plus periodic vertical posts.
 */
export function makeWallAlphaTexture(): THREE.CanvasTexture {
  const W = 64;
  const H = 128;
  const [c, ctx] = canvas(W, H);
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0.0, '#ffffff');
  g.addColorStop(0.1, '#9a9a9a');
  g.addColorStop(0.18, '#262626');
  g.addColorStop(0.75, '#1a1a1a');
  g.addColorStop(0.86, '#808080');
  g.addColorStop(0.92, '#ffffff');
  g.addColorStop(1.0, '#606060');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillRect(0, 0, W, 6); // vertical post every repeat
  return toTexture(c, false);
}

/** Black/white checkerboard, `cols` x `rows` squares. */
export function makeCheckerTexture(cols: number, rows: number, px = 32): THREE.CanvasTexture {
  const [c, ctx] = canvas(cols * px, rows * px);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f4f4ff' : '#08080f';
      ctx.fillRect(x * px, y * px, px, px);
    }
  }
  const tex = toTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.NearestFilter;
  return tex;
}

/** Gantry banner with neon title text. */
export function makeBannerTexture(text: string): THREE.CanvasTexture {
  const W = 1024;
  const H = 128;
  const [c, ctx] = canvas(W, H);
  ctx.fillStyle = '#05060c';
  ctx.fillRect(0, 0, W, H);
  // checker borders
  const sq = 16;
  for (let x = 0; x < W / sq; x++) {
    for (const y of [0, 1, 6, 7]) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f4f4ff' : '#08080f';
      ctx.fillRect(x * sq, y * sq, sq, sq);
    }
  }
  const grad = ctx.createLinearGradient(200, 0, W - 200, 0);
  grad.addColorStop(0, '#00e5ff');
  grad.addColorStop(0.5, '#ff2bd6');
  grad.addColorStop(1, '#ffd23f');
  ctx.font = '900 56px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = '#ff2bd6';
  ctx.shadowBlur = 18;
  ctx.fillStyle = grad;
  ctx.fillText(text, W / 2, H / 2 + 2);
  ctx.shadowBlur = 0;
  ctx.fillText(text, W / 2, H / 2 + 2);
  const tex = toTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}
