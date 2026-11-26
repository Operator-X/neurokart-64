import * as THREE from 'three';
import {
  TRACK_BASE_HALF_WIDTH,
  TRACKS,
  TRACK_CORNER_WIDENING,
  TRACK_MAX_BANK,
  type TrackDef,
} from './trackLayout.ts';

/** A ramp + gap on the track, in arc-length metres. */
export interface TrackJump {
  rampStartS: number;
  lipS: number;
  gapEndS: number;
  height: number;
  /** Ramp slope at the lip (rise / run) = launch angle tangent. */
  slope: number;
  needs: 'speed' | 'ultra';
}

/**
 * SplineTrack — pure-math track model (no DOM / no rendering).
 *
 *  - Closed centripetal Catmull-Rom spline through the layout control points.
 *  - N uniform arc-length samples, each with an orthonormal, banked frame:
 *      tangent  T (direction of travel)
 *      right    R (lateral axis, +R = driver's right)
 *      normal   U (road surface up, = R x T)
 *  - O(1) nearest-point projection via a uniform XZ spatial hash grid, plus an
 *    even cheaper local-window search when the caller passes a sample hint.
 *
 * Progress along the lap is expressed as t ∈ [0, 1); race score = lap + t.
 */

export interface TrackProjection {
  /** Index of the nearest sample. */
  index: number;
  /** Continuous lap fraction in [0, 1). */
  t: number;
  /** Arc length from the start line, metres. */
  s: number;
  /** Signed lateral offset from centre line along R (metres, + = right). */
  lateral: number;
  /** Signed height above the road surface plane along U (metres). */
  height: number;
  /** Road half-width at this point. */
  halfWidth: number;
  /** Interpolated centre-line point. */
  center: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  normal: THREE.Vector3;
}

export function createProjection(): TrackProjection {
  return {
    index: 0,
    t: 0,
    s: 0,
    lateral: 0,
    height: 0,
    halfWidth: TRACK_BASE_HALF_WIDTH,
    center: new THREE.Vector3(),
    tangent: new THREE.Vector3(1, 0, 0),
    right: new THREE.Vector3(0, 0, 1),
    normal: new THREE.Vector3(0, 1, 0),
  };
}

export interface TrackValidation {
  length: number;
  minRadius: number;
  minRadiusT: number;
  maxBankDeg: number;
  maxGradePct: number;
  /** Closest approach between two non-neighbouring parts of the track. */
  minClearance: number;
  minClearanceT: [number, number];
  /** Required clearance so road surfaces + walls never overlap. */
  requiredClearance: number;
  /** Max change in bank (roll) between consecutive samples (deg). */
  maxFrameTwistDeg: number;
  ok: boolean;
}

const UP = new THREE.Vector3(0, 1, 0);
const GRID_CELL = 16;
const HINT_WINDOW = 10;

export class SplineTrack {
  readonly curve: THREE.CatmullRomCurve3;
  readonly samples: number;
  readonly length: number;
  readonly ds: number;

  /** Packed per-sample frame data (xyz triples). */
  readonly pos: Float32Array;
  readonly tan: Float32Array;
  readonly right: Float32Array;
  readonly up: Float32Array;
  readonly halfWidth: Float32Array;
  readonly bank: Float32Array;
  /** Signed curvature (1/m); + = turning right. */
  readonly curvature: Float32Array;
  /** Horizontal (XZ) unit right vectors, packed xz pairs — for fast 2D queries. */
  readonly rightFlat: Float32Array;
  /** Extra surface height per sample (ramps), metres along the road normal. */
  readonly lift: Float32Array;
  /** 1 = no road at this sample (inside a jump gap). */
  readonly gap: Uint8Array;
  readonly jumps: TrackJump[] = [];
  /** Sample index found by the last lateralFast() call. */
  fastIndex = 0;

  private readonly grid = new Map<number, Int32Array>();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();

  readonly def: TrackDef;
  /** Barrier walls present (false = karts can fall off the edge). */
  readonly walls: boolean;
  readonly baseHalfWidth: number;

  constructor(samples = 600, def: TrackDef = TRACKS[0]) {
    this.def = def;
    this.walls = def.walls !== false;
    this.baseHalfWidth = def.halfWidth ?? TRACK_BASE_HALF_WIDTH;
    const raw = new THREE.CatmullRomCurve3(
      def.points.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
      true,
      'centripetal',
    );
    this.curve = new THREE.CatmullRomCurve3(smoothClosedPolyline(raw, 160, 40), true, 'centripetal');
    this.curve.arcLengthDivisions = 6000;
    this.length = this.curve.getLength();
    // Long tracks get more frames so sample spacing stays ≈ ≤ 2 m.
    samples = Math.max(samples, Math.round(this.length / 1.97));
    this.samples = samples;
    this.ds = this.length / samples;

    this.pos = new Float32Array(samples * 3);
    this.tan = new Float32Array(samples * 3);
    this.right = new Float32Array(samples * 3);
    this.up = new Float32Array(samples * 3);
    this.halfWidth = new Float32Array(samples);
    this.bank = new Float32Array(samples);
    this.curvature = new Float32Array(samples);
    this.rightFlat = new Float32Array(samples * 2);

    this.buildFrames();
    this.buildGrid();
    this.lift = new Float32Array(samples);
    this.gap = new Uint8Array(samples);
    this.buildJumps();
  }

  /** Ramps rise linearly to their lip; the gap after it has no road. */
  private buildJumps(): void {
    const n = this.samples;
    for (const j of this.def.jumps ?? []) {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const d = (this.pos[i * 3] - j.at[0]) ** 2 + (this.pos[i * 3 + 2] - j.at[1]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      const rampStartS = best * this.ds;
      const lipS = rampStartS + j.rampLength;
      const gapEndS = lipS + j.gap;
      for (let i = 0; i < n; i++) {
        const s = i * this.ds;
        if (s >= rampStartS && s <= lipS) this.lift[i] = (j.height * (s - rampStartS)) / j.rampLength;
        if (s > lipS + 1e-6 && s < gapEndS - 1e-6) this.gap[i] = 1;
      }
      this.jumps.push({ rampStartS, lipS, gapEndS, height: j.height, slope: j.height / j.rampLength, needs: j.needs });
    }
  }

  /** Ramp surface height at arc length s (0 off ramps). */
  liftAt(s: number): number {
    for (const j of this.jumps) {
      if (s >= j.rampStartS && s <= j.lipS) return (j.height * (s - j.rampStartS)) / (j.lipS - j.rampStartS);
    }
    return 0;
  }

  /** The jump whose gap contains arc length s, if any. */
  gapAt(s: number): TrackJump | null {
    for (const j of this.jumps) if (s > j.lipS && s < j.gapEndS) return j;
    return null;
  }

  // ---------------------------------------------------------------------------
  // Construction
  // ---------------------------------------------------------------------------

  private buildFrames(): void {
    const n = this.samples;
    const P: THREE.Vector3[] = [];
    const T: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const u = i / n;
      P.push(this.curve.getPointAt(u));
      T.push(this.curve.getTangentAt(u).normalize());
    }

    // Signed horizontal curvature from heading change of neighbouring tangents.
    const rawK = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = T[(i - 1 + n) % n];
      const b = T[(i + 1) % n];
      const ha = Math.atan2(a.z, a.x);
      const hb = Math.atan2(b.z, b.x);
      let dh = hb - ha;
      if (dh > Math.PI) dh -= Math.PI * 2;
      if (dh < -Math.PI) dh += Math.PI * 2;
      // Heading increasing (x→z) is a right turn in this frame (right = T × up).
      rawK[i] = dh / (2 * this.ds);
    }

    // Smooth curvature along the loop (circular box filter, 3 passes ≈ gaussian)
    // so bank and width transitions are gradual.
    let k = rawK;
    const radius = Math.max(2, Math.round(12 / this.ds));
    for (let pass = 0; pass < 3; pass++) {
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let acc = 0;
        for (let j = -radius; j <= radius; j++) acc += k[(i + j + n) % n];
        out[i] = acc / (2 * radius + 1);
      }
      k = out;
    }
    this.curvature.set(rawK);

    const R0 = new THREE.Vector3();
    const U0 = new THREE.Vector3();
    const R = new THREE.Vector3();
    const U = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const t = T[i];
      R0.crossVectors(t, UP).normalize();
      U0.crossVectors(R0, t).normalize();

      // Bank inward: right turn (k>0) lowers the right edge.
      const b = -THREE.MathUtils.clamp(k[i] * 6, -TRACK_MAX_BANK, TRACK_MAX_BANK);
      const cb = Math.cos(b);
      const sb = Math.sin(b);
      R.copy(R0).multiplyScalar(cb).addScaledVector(U0, sb).normalize();
      U.crossVectors(R, t).normalize();

      const hw = this.baseHalfWidth + Math.min(TRACK_CORNER_WIDENING, Math.abs(k[i]) * 80);

      this.pos.set([P[i].x, P[i].y, P[i].z], i * 3);
      this.tan.set([t.x, t.y, t.z], i * 3);
      this.right.set([R.x, R.y, R.z], i * 3);
      this.up.set([U.x, U.y, U.z], i * 3);
      this.halfWidth[i] = hw;
      this.bank[i] = b;
      const rl = Math.hypot(R.x, R.z) || 1;
      this.rightFlat[i * 2] = R.x / rl;
      this.rightFlat[i * 2 + 1] = R.z / rl;
    }
  }

  private cellKey(cx: number, cz: number): number {
    // Pack two signed 16-bit cell coords into one int key.
    return ((cx + 32768) << 16) | (cz + 32768);
  }

  private buildGrid(): void {
    const buckets = new Map<number, number[]>();
    const n = this.samples;
    for (let i = 0; i < n; i++) {
      const x = this.pos[i * 3];
      const z = this.pos[i * 3 + 2];
      const reach = this.halfWidth[i] + 12; // road + wall + generous off-track margin
      const x0 = Math.floor((x - reach) / GRID_CELL);
      const x1 = Math.floor((x + reach) / GRID_CELL);
      const z0 = Math.floor((z - reach) / GRID_CELL);
      const z1 = Math.floor((z + reach) / GRID_CELL);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cz = z0; cz <= z1; cz++) {
          const key = this.cellKey(cx, cz);
          let b = buckets.get(key);
          if (!b) buckets.set(key, (b = []));
          b.push(i);
        }
      }
    }
    for (const [key, list] of buckets) this.grid.set(key, Int32Array.from(list));
  }

  // ---------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------

  /** Write sample i's frame into the given vectors (any may be omitted). */
  frameAt(
    i: number,
    p?: THREE.Vector3,
    t?: THREE.Vector3,
    r?: THREE.Vector3,
    u?: THREE.Vector3,
  ): void {
    const n = this.samples;
    const j = (((i % n) + n) % n) * 3;
    p?.set(this.pos[j], this.pos[j + 1], this.pos[j + 2]);
    t?.set(this.tan[j], this.tan[j + 1], this.tan[j + 2]);
    r?.set(this.right[j], this.right[j + 1], this.right[j + 2]);
    u?.set(this.up[j], this.up[j + 1], this.up[j + 2]);
  }

  wrapIndex(i: number): number {
    const n = this.samples;
    return ((i % n) + n) % n;
  }

  private dist2(i: number, x: number, y: number, z: number): number {
    const j = i * 3;
    const dx = x - this.pos[j];
    const dy = (y - this.pos[j + 1]) * 0.5; // de-emphasise height differences
    const dz = z - this.pos[j + 2];
    return dx * dx + dy * dy + dz * dz;
  }

  /**
   * Nearest-point projection onto the centre line.
   * Pass `hint` (the previous frame's index) for a constant-time local search;
   * otherwise (or if the local search hits the window edge) the spatial grid is
   * used. Returns false only if the point is far outside the track's bounds.
   */
  project(position: THREE.Vector3, out: TrackProjection, hint = -1): boolean {
    const { x, y, z } = position;
    let best = -1;
    let bestD = Infinity;

    if (hint >= 0) {
      for (let o = -HINT_WINDOW; o <= HINT_WINDOW; o++) {
        const i = this.wrapIndex(hint + o);
        const d = this.dist2(i, x, y, z);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      const edge = Math.abs(this.signedIndexDelta(best, hint)) >= HINT_WINDOW;
      if (edge) best = -1;
    }

    if (best < 0) {
      bestD = Infinity;
      const list = this.grid.get(this.cellKey(Math.floor(x / GRID_CELL), Math.floor(z / GRID_CELL)));
      if (list) {
        for (let k = 0; k < list.length; k++) {
          const d = this.dist2(list[k], x, y, z);
          if (d < bestD) {
            bestD = d;
            best = list[k];
          }
        }
      }
      if (best < 0) {
        // Far off-track: brute force fallback (rare; e.g. debug teleports).
        for (let i = 0; i < this.samples; i++) {
          const d = this.dist2(i, x, y, z);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
        if (best < 0) return false;
      }
    }

    // Refine on the better of the two adjacent segments.
    const prev = this.wrapIndex(best - 1);
    const next = this.wrapIndex(best + 1);
    const fNext = this.segmentParam(best, next, position);
    const fPrev = this.segmentParam(prev, best, position);
    let i0: number;
    let f: number;
    if (fNext > 0 || fPrev >= 1) {
      i0 = best;
      f = THREE.MathUtils.clamp(fNext, 0, 1);
    } else {
      i0 = prev;
      f = THREE.MathUtils.clamp(fPrev, 0, 1);
    }
    const i1 = this.wrapIndex(i0 + 1);
    this.lerpFrame(i0, i1, f, out);

    out.index = f < 0.5 ? i0 : i1;
    const tf = (i0 + f) / this.samples;
    out.t = tf >= 1 ? tf - 1 : tf;
    out.s = out.t * this.length;
    this.tmpA.subVectors(position, out.center);
    out.lateral = this.tmpA.dot(out.right);
    out.height = this.tmpA.dot(out.normal);
    return true;
  }

  /**
   * Fast 2D lateral offset of (x, z) from the centre line, searching locally
   * around `hint` and walking downhill if the minimum is outside the window.
   * Used by the lidar sensors (hundreds of queries per kart per second).
   * The nearest sample index is left in `fastIndex`.
   */
  lateralFast(x: number, z: number, hint: number): number {
    const n = this.samples;
    const pos = this.pos;
    const d2 = (i: number) => {
      const dx = x - pos[i * 3];
      const dz = z - pos[i * 3 + 2];
      return dx * dx + dz * dz;
    };
    let best = hint;
    let bestD = d2(hint);
    // Walk forward / backward while the distance keeps shrinking.
    for (const dir of [1, -1]) {
      let i = hint;
      for (let k = 0; k < 40; k++) {
        const j = i + dir >= n ? 0 : i + dir < 0 ? n - 1 : i + dir;
        const dj = d2(j);
        if (dj >= bestD) {
          // allow one plateau step for robustness
          const j2 = j + dir >= n ? 0 : j + dir < 0 ? n - 1 : j + dir;
          if (d2(j2) >= bestD) break;
          i = j;
          continue;
        }
        bestD = dj;
        best = j;
        i = j;
      }
    }
    this.fastIndex = best;
    return (x - pos[best * 3]) * this.rightFlat[best * 2] + (z - pos[best * 3 + 2]) * this.rightFlat[best * 2 + 1];
  }

  /** Signed shortest index difference a - b around the loop. */
  signedIndexDelta(a: number, b: number): number {
    const n = this.samples;
    let d = (a - b) % n;
    if (d > n / 2) d -= n;
    if (d < -n / 2) d += n;
    return d;
  }

  private segmentParam(a: number, b: number, p: THREE.Vector3): number {
    this.frameAt(a, this.tmpA);
    this.frameAt(b, this.tmpB);
    const sx = this.tmpB.x - this.tmpA.x;
    const sy = this.tmpB.y - this.tmpA.y;
    const sz = this.tmpB.z - this.tmpA.z;
    const len2 = sx * sx + sy * sy + sz * sz;
    return ((p.x - this.tmpA.x) * sx + (p.y - this.tmpA.y) * sy + (p.z - this.tmpA.z) * sz) / len2;
  }

  private lerpFrame(i0: number, i1: number, f: number, out: TrackProjection): void {
    const a = i0 * 3;
    const b = i1 * 3;
    const g = 1 - f;
    out.center.set(
      this.pos[a] * g + this.pos[b] * f,
      this.pos[a + 1] * g + this.pos[b + 1] * f,
      this.pos[a + 2] * g + this.pos[b + 2] * f,
    );
    out.tangent
      .set(
        this.tan[a] * g + this.tan[b] * f,
        this.tan[a + 1] * g + this.tan[b + 1] * f,
        this.tan[a + 2] * g + this.tan[b + 2] * f,
      )
      .normalize();
    out.right
      .set(
        this.right[a] * g + this.right[b] * f,
        this.right[a + 1] * g + this.right[b + 1] * f,
        this.right[a + 2] * g + this.right[b + 2] * f,
      )
      .normalize();
    out.normal.crossVectors(out.right, out.tangent).normalize();
    out.halfWidth = this.halfWidth[i0] * g + this.halfWidth[i1] * f;
  }

  /** World-space point on the road surface at lap fraction t, lateral offset d. */
  pointAt(t: number, lateral: number, out: THREE.Vector3, lift = 0): THREE.Vector3 {
    const n = this.samples;
    const x = (((t % 1) + 1) % 1) * n;
    const i0 = Math.floor(x) % n;
    const i1 = (i0 + 1) % n;
    const proj = scratchProjection;
    this.lerpFrame(i0, i1, x - Math.floor(x), proj);
    return out.copy(proj.center).addScaledVector(proj.right, lateral).addScaledVector(proj.normal, lift);
  }

  // ---------------------------------------------------------------------------
  // Validation (used by the debug overlay and scripts/checkTrack.ts)
  // ---------------------------------------------------------------------------

  validate(): TrackValidation {
    const n = this.samples;
    let minRadius = Infinity;
    let minRadiusT = 0;
    let maxBank = 0;
    let maxGrade = 0;
    let maxTwist = 0;
    let maxHW = 0;
    const r0 = new THREE.Vector3();
    const r1 = new THREE.Vector3();
    const t0 = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const kk = Math.abs(this.curvature[i]);
      if (kk > 1e-6 && 1 / kk < minRadius) {
        minRadius = 1 / kk;
        minRadiusT = i / n;
      }
      maxBank = Math.max(maxBank, Math.abs(this.bank[i]));
      maxHW = Math.max(maxHW, this.halfWidth[i]);
      this.frameAt(i, undefined, t0, r0);
      this.frameAt(i + 1, undefined, undefined, r1);
      maxTwist = Math.max(maxTwist, THREE.MathUtils.radToDeg(Math.abs(this.bank[(i + 1) % n] - this.bank[i])));
      const grade = Math.abs(t0.y) / Math.max(1e-6, Math.hypot(t0.x, t0.z));
      maxGrade = Math.max(maxGrade, grade);
    }

    // Clearance between parts of the track more than ~3 road widths apart in arc
    // length. Uses 3D distance so stacked crossings would also be caught.
    const skip = Math.ceil((maxHW * 6) / this.ds);
    let minClear = Infinity;
    let pair: [number, number] = [0, 0];
    for (let i = 0; i < n; i++) {
      for (let j = i + skip; j < n; j++) {
        if (n - (j - i) < skip) continue;
        const dx = this.pos[i * 3] - this.pos[j * 3];
        const dy = this.pos[i * 3 + 1] - this.pos[j * 3 + 1];
        const dz = this.pos[i * 3 + 2] - this.pos[j * 3 + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < minClear) {
          minClear = d;
          pair = [i / n, j / n];
        }
      }
    }
    const required = this.halfWidth[0] * 2 + 8; // two half-roads + walls + gap
    return {
      length: this.length,
      minRadius,
      minRadiusT,
      maxBankDeg: THREE.MathUtils.radToDeg(maxBank),
      maxGradePct: maxGrade * 100,
      minClearance: minClear,
      minClearanceT: pair,
      requiredClearance: required,
      maxFrameTwistDeg: maxTwist,
      ok: minClear > required && minRadius > maxHW * 1.6 && maxTwist < 1.5,
    };
  }
}

const scratchProjection = createProjection();

/**
 * Densify a closed curve to `count` arc-length-uniform points and apply Taubin
 * (λ|μ) smoothing. Removes curvature spikes at control points without the
 * shrinkage of plain Laplacian smoothing, so corners keep their intent.
 */
function smoothClosedPolyline(curve: THREE.Curve<THREE.Vector3>, count: number, iterations: number): THREE.Vector3[] {
  let pts = curve.getSpacedPoints(count).slice(0, count);
  const step = (factor: number) => {
    const n = pts.length;
    pts = pts.map((p, i) => {
      const a = pts[(i - 1 + n) % n];
      const b = pts[(i + 1) % n];
      return new THREE.Vector3(
        p.x + factor * ((a.x + b.x) / 2 - p.x),
        p.y + factor * ((a.y + b.y) / 2 - p.y),
        p.z + factor * ((a.z + b.z) / 2 - p.z),
      );
    });
  };
  for (let k = 0; k < iterations; k++) {
    step(0.5);
    step(-0.53);
  }
  return pts;
}
