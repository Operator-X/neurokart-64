import * as THREE from 'three';
import type { Ghost, LiveEvolution } from '../ai/LiveEvolution.ts';

/**
 * Renders a live-evolution generation: 20 translucent ghost karts (one draw
 * call via InstancedMesh), screen-space markers so they stay readable from the
 * overview camera, and fading light trails showing each brain's line.
 *
 * Colour code: gold = elite carried over unchanged from last generation,
 * cyan = new offspring (crossover + mutation), green = finished, dim = eliminated.
 */
const TRAIL_LEN = 40;
const TRAIL_EVERY = 0.12; // s of sim time between trail samples

const C_ELITE = new THREE.Color(0xffd23f);
const C_CHILD = new THREE.Color(0x00e5ff);
const C_DONE = new THREE.Color(0x39ff88);
const C_DEAD = new THREE.Color(0x3a3f66);
const C_LEADER = new THREE.Color(0xff2bd6);

export class GhostView {
  readonly group = new THREE.Group();
  private readonly bodies: THREE.InstancedMesh;
  private readonly markerGeo = new THREE.BufferGeometry();
  private readonly markerPos: Float32Array;
  private readonly markerCol: Float32Array;
  private readonly trailGeo = new THREE.BufferGeometry();
  private readonly trailPos: Float32Array;
  private readonly trailCol: Float32Array;
  private readonly hist: Float32Array; // ring buffers [ghost][TRAIL_LEN][3]
  private readonly histCount: Uint16Array;
  private readonly histHead: Uint16Array;
  private lastSample = -1;
  private lastSimTime = 0;
  private readonly m4 = new THREE.Matrix4();
  private readonly fwd = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly pos = new THREE.Vector3();
  private readonly col = new THREE.Color();

  constructor(count: number) {
    // Body: low wedge extruded from a top-down outline (+X forward).
    const shape = new THREE.Shape();
    shape.moveTo(1.25, 0);
    shape.lineTo(0.55, 0.62);
    shape.lineTo(-1.0, 0.72);
    shape.lineTo(-1.0, -0.72);
    shape.lineTo(0.55, -0.62);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.5, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2); // extrusion along +Y, outline in XZ
    geo.translate(0, 0.25, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.bodies = new THREE.InstancedMesh(geo, mat, count);
    this.bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bodies.setColorAt(0, C_CHILD);
    this.bodies.frustumCulled = false;
    this.group.add(this.bodies);

    // Markers: fixed pixel size, drawn on top.
    this.markerPos = new Float32Array(count * 3);
    this.markerCol = new Float32Array(count * 3);
    this.markerGeo.setAttribute('position', new THREE.BufferAttribute(this.markerPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.markerGeo.setAttribute('color', new THREE.BufferAttribute(this.markerCol, 3).setUsage(THREE.DynamicDrawUsage));
    const markers = new THREE.Points(
      this.markerGeo,
      new THREE.PointsMaterial({
        size: 15,
        sizeAttenuation: false,
        map: dotTexture(),
        vertexColors: true,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    markers.frustumCulled = false;
    markers.renderOrder = 10;
    this.group.add(markers);

    // Trails: per-ghost polyline as line segments with baked fade.
    const segs = count * (TRAIL_LEN - 1);
    this.trailPos = new Float32Array(segs * 6);
    this.trailCol = new Float32Array(segs * 6);
    this.trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.trailGeo.setAttribute('color', new THREE.BufferAttribute(this.trailCol, 3).setUsage(THREE.DynamicDrawUsage));
    const trails = new THREE.LineSegments(
      this.trailGeo,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    trails.frustumCulled = false;
    this.group.add(trails);

    this.hist = new Float32Array(count * TRAIL_LEN * 3);
    this.histCount = new Uint16Array(count);
    this.histHead = new Uint16Array(count);
    this.group.visible = false;
  }

  set visible(v: boolean) {
    this.group.visible = v;
  }

  resetTrails(): void {
    this.histCount.fill(0);
    this.histHead.fill(0);
    this.lastSample = -1;
  }

  colorOf(g: Ghost, leader: Ghost | null): THREE.Color {
    if (g === leader && g.alive) return C_LEADER;
    if (g.finished) return C_DONE;
    if (!g.alive) return C_DEAD;
    return g.elite ? C_ELITE : C_CHILD;
  }

  update(evo: LiveEvolution, leader: Ghost): void {
    if (evo.simTime < this.lastSimTime) this.resetTrails(); // new generation
    this.lastSimTime = evo.simTime;
    const sample = this.lastSample < 0 || evo.simTime - this.lastSample >= TRAIL_EVERY;
    if (sample) this.lastSample = evo.simTime;

    for (const g of evo.ghosts) {
      const i = g.index;
      const k = g.kart;
      const up = k.proj.normal;
      const yaw = k.yaw + k.slip;
      this.fwd.set(Math.cos(yaw), 0, Math.sin(yaw));
      this.fwd.addScaledVector(up, -this.fwd.dot(up)).normalize();
      this.right.crossVectors(this.fwd, up).normalize();
      this.m4.makeBasis(this.fwd, up, this.right);
      this.pos.set(k.position.x, k.position.y + k.hopHeight, k.position.z);
      this.m4.setPosition(this.pos);
      this.bodies.setMatrixAt(i, this.m4);

      const c = this.colorOf(g, leader);
      const dim = g.alive || g.finished ? 1 : 0.55;
      this.col.copy(c).multiplyScalar(dim);
      this.bodies.setColorAt(i, this.col);
      this.markerPos.set([this.pos.x, this.pos.y + 1.6, this.pos.z], i * 3);
      this.markerCol.set([this.col.r, this.col.g, this.col.b], i * 3);

      if (sample && g.alive) {
        const h = this.histHead[i];
        this.hist.set([this.pos.x, this.pos.y + 0.3, this.pos.z], (i * TRAIL_LEN + h) * 3);
        this.histHead[i] = (h + 1) % TRAIL_LEN;
        this.histCount[i] = Math.min(TRAIL_LEN, this.histCount[i] + 1);
      }
    }
    this.bodies.instanceMatrix.needsUpdate = true;
    this.bodies.instanceColor!.needsUpdate = true;
    this.markerGeo.attributes.position.needsUpdate = true;
    this.markerGeo.attributes.color.needsUpdate = true;
    this.writeTrails(evo, leader);
  }

  private writeTrails(evo: LiveEvolution, leader: Ghost): void {
    let v = 0;
    for (const g of evo.ghosts) {
      const i = g.index;
      const cnt = this.histCount[i];
      if (cnt < 2) continue;
      const c = this.colorOf(g, leader);
      const strength = g === leader ? 1.4 : g.alive ? 0.9 : 0.3;
      const start = (this.histHead[i] - cnt + TRAIL_LEN) % TRAIL_LEN;
      for (let j = 0; j < cnt - 1; j++) {
        const a = (i * TRAIL_LEN + ((start + j) % TRAIL_LEN)) * 3;
        const b = (i * TRAIL_LEN + ((start + j + 1) % TRAIL_LEN)) * 3;
        const f0 = (j / cnt) * strength;
        const f1 = ((j + 1) / cnt) * strength;
        this.trailPos.set(this.hist.subarray(a, a + 3), v * 3);
        this.trailCol.set([c.r * f0, c.g * f0, c.b * f0], v * 3);
        v++;
        this.trailPos.set(this.hist.subarray(b, b + 3), v * 3);
        this.trailCol.set([c.r * f1, c.g * f1, c.b * f1], v * 3);
        v++;
      }
    }
    this.trailGeo.setDrawRange(0, v);
    this.trailGeo.attributes.position.needsUpdate = true;
    this.trailGeo.attributes.color.needsUpdate = true;
  }
}

function dotTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,1)');
  g.addColorStop(0.6, 'rgba(10,12,26,0.9)');
  g.addColorStop(1, 'rgba(10,12,26,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
