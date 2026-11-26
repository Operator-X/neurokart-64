import { N_HIDDEN, N_IN, N_OUT, type NeuralAgent } from '../ai/NeuralAgent.ts';

/**
 * Live activation view of the 7 → 10 → 3 policy network on a 2D canvas.
 * Edges: cyan = positive, magenta = negative contribution (weight × activation),
 * opacity ∝ |contribution|. Nodes: filled by activation value.
 */
const IN_LABELS = ['−60°', '−25°', '0°', '+25°', '+60°', 'SPD', 'ω'];
const OUT_LABELS = ['STEER', 'THROTTLE', 'DRIFT'];

export class NetworkViz {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;

  constructor(width = 300, height = 196) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'nn-canvas';
    this.ctx = this.canvas.getContext('2d')!;
    this.resize(width, height);
  }

  resize(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = width;
    this.h = height;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw(agent: NeuralAgent): void {
    const { ctx, w, h } = this;
    const mlp = agent.mlp;
    const wts = mlp.weights;
    ctx.clearRect(0, 0, w, h);

    const xIn = 52;
    const xHid = w / 2 + 4;
    const xOut = w - 74;
    const top = 12;
    const span = h - 24;
    const yAt = (i: number, n: number) => top + (n === 1 ? span / 2 : (i * span) / (n - 1));

    // --- Edges input → hidden
    ctx.lineWidth = 1;
    let k = 0;
    for (let hI = 0; hI < N_HIDDEN; hI++) {
      const yh = yAt(hI, N_HIDDEN);
      for (let i = 0; i < N_IN; i++) {
        const c = wts[k++] * mlp.input[i];
        edge(ctx, xIn, yAt(i, N_IN), xHid, yh, c);
      }
    }
    // --- Edges hidden → output
    k = N_IN * N_HIDDEN + N_HIDDEN;
    for (let o = 0; o < N_OUT; o++) {
      const yo = yAt(o, N_OUT);
      for (let hI = 0; hI < N_HIDDEN; hI++) {
        const c = wts[k++] * mlp.hidden[hI];
        edge(ctx, xHid, yAt(hI, N_HIDDEN), xOut, yo, c * 0.8);
      }
    }

    // --- Nodes
    ctx.font = '600 9.5px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < N_IN; i++) {
      const y = yAt(i, N_IN);
      const v = mlp.input[i];
      node(ctx, xIn, y, 6, i < 5 ? v * 2 - 1 : v);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#8d92c9';
      ctx.fillText(IN_LABELS[i], xIn - 10, y);
      ctx.fillStyle = '#e8eaff';
      ctx.textAlign = 'left';
    }
    for (let hI = 0; hI < N_HIDDEN; hI++) node(ctx, xHid, yAt(hI, N_HIDDEN), 5, mlp.hidden[hI]);
    const outVals = [agent.steer.toFixed(2), agent.throttle.toFixed(2), agent.drift ? 'HOLD' : 'off'];
    for (let o = 0; o < N_OUT; o++) {
      const y = yAt(o, N_OUT);
      node(ctx, xOut, y, 8, mlp.output[o]);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#8d92c9';
      ctx.fillText(OUT_LABELS[o], xOut + 13, y - 6);
      ctx.fillStyle = o === 2 && agent.drift ? '#ff8a1f' : '#e8eaff';
      ctx.fillText(outVals[o], xOut + 13, y + 6);
    }
  }
}

function edge(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, c: number): void {
  const a = Math.min(0.9, Math.abs(c) * 0.9);
  if (a < 0.04) return;
  ctx.strokeStyle = c >= 0 ? `rgba(0,229,255,${a})` : `rgba(255,43,214,${a})`;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function node(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, v: number): void {
  const a = Math.max(-1, Math.min(1, v));
  const col = a >= 0 ? `rgba(0,229,255,${0.15 + 0.85 * a})` : `rgba(255,43,214,${0.15 + 0.85 * -a})`;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = '#0a0c1a';
  ctx.fill();
  ctx.fillStyle = col;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(232,234,255,0.55)';
  ctx.stroke();
}
