import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SplineTrack, createProjection, type TrackValidation } from '../track/SplineTrack.ts';
import { TRACK_CURB_WIDTH } from '../track/trackLayout.ts';

/**
 * Step-1 debug tooling: orbit + spline flyover cameras, frame-vector helpers,
 * and a projection probe that exercises the O(1) nearest-point lookup live.
 */
export type CameraMode = 'orbit' | 'flyover';

export class TrackInspector {
  mode: CameraMode = 'orbit';
  active = false;
  private readonly controls: OrbitControls;
  private readonly frameHelpers: THREE.LineSegments;
  private readonly probe: THREE.Mesh;
  private readonly probeMat: THREE.MeshBasicMaterial;
  private readonly proj = createProjection();
  private readonly projGrid = createProjection();
  private readonly overlay: HTMLDivElement;
  private readonly validation: TrackValidation;
  private flyT = 0;
  private flySpeed = 34; // m/s
  private probeT = 0.1;
  private probeHint = -1;
  private probeMismatch = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  private fps = 0;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly upSmoothed = new THREE.Vector3(0, 1, 0);

  private readonly track: SplineTrack;
  private readonly camera: THREE.PerspectiveCamera;

  constructor(
    track: SplineTrack,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    dom: HTMLElement,
  ) {
    this.track = track;
    this.camera = camera;
    // --- Orbit camera framing the whole circuit
    const box = new THREE.Box3();
    for (let i = 0; i < track.samples; i++) {
      box.expandByPoint(this.tmp.fromArray(track.pos, i * 3));
    }
    const center = box.getCenter(new THREE.Vector3());
    this.controls = new OrbitControls(camera, dom);
    this.controls.target.copy(center);
    this.controls.enableDamping = true;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 15;
    this.controls.maxDistance = 900;
    camera.position.set(center.x + 120, 190, center.z + 260);
    this.controls.update();
    this.controls.enabled = false;

    // --- Frame helpers (R = red, U = green, T = blue) every few samples
    const verts: number[] = [];
    const cols: number[] = [];
    const P = new THREE.Vector3();
    const T = new THREE.Vector3();
    const R = new THREE.Vector3();
    const U = new THREE.Vector3();
    const push = (a: THREE.Vector3, b: THREE.Vector3, c: number[]) => {
      verts.push(a.x, a.y, a.z, b.x, b.y, b.z);
      cols.push(...c, ...c);
    };
    for (let i = 0; i < track.samples; i += 5) {
      track.frameAt(i, P, T, R, U);
      const base = P.clone().addScaledVector(U, 0.3);
      push(base, base.clone().addScaledVector(R, track.halfWidth[i]), [1, 0.2, 0.2]);
      push(base, base.clone().addScaledVector(U, 4), [0.2, 1, 0.3]);
      push(base, base.clone().addScaledVector(T, 3), [0.3, 0.5, 1]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    this.frameHelpers = new THREE.LineSegments(
      g,
      new THREE.LineBasicMaterial({ vertexColors: true, toneMapped: false, depthTest: false }),
    );
    this.frameHelpers.renderOrder = 10;
    this.frameHelpers.visible = false;
    scene.add(this.frameHelpers);

    // --- Projection probe
    this.probeMat = new THREE.MeshBasicMaterial({ color: 0x39ff88, toneMapped: false });
    this.probe = new THREE.Mesh(new THREE.SphereGeometry(1.1, 20, 12), this.probeMat);
    this.probe.visible = false;
    scene.add(this.probe);

    this.validation = track.validate();

    // --- Overlay
    this.overlay = document.createElement('div');
    this.overlay.className = 'inspector';
    this.overlay.style.display = 'none';
    document.body.appendChild(this.overlay);

    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      switch (e.key.toLowerCase()) {
        case '1':
          this.setMode('orbit');
          break;
        case '2':
        case 'f':
          this.setMode(this.mode === 'flyover' && e.key.toLowerCase() === 'f' ? 'orbit' : 'flyover');
          break;
        case 'n':
          this.frameHelpers.visible = !this.frameHelpers.visible;
          break;
        case 'p':
          this.probe.visible = !this.probe.visible;
          break;
        case 't':
          this.controls.autoRotate = !this.controls.autoRotate;
          break;
        case '=':
        case '+':
          this.flySpeed = Math.min(120, this.flySpeed + 8);
          break;
        case '-':
          this.flySpeed = Math.max(4, this.flySpeed - 8);
          break;
      }
    });
  }

  /** Tear down (used when switching tracks). */
  dispose(scene: THREE.Scene): void {
    this.setActive(false);
    this.controls.dispose();
    scene.remove(this.frameHelpers, this.probe);
    this.frameHelpers.geometry.dispose();
    this.probe.geometry.dispose();
    this.overlay.remove();
  }

  setActive(on: boolean): void {
    this.active = on;
    this.overlay.style.display = on ? '' : 'none';
    this.probe.visible = on;
    if (!on) {
      this.frameHelpers.visible = false;
      this.controls.enabled = false;
      this.camera.up.set(0, 1, 0);
    } else {
      this.setMode('orbit');
    }
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    this.controls.enabled = mode === 'orbit';
    if (mode === 'orbit') {
      this.camera.up.set(0, 1, 0);
      this.camera.position.copy(this.controls.target).add(new THREE.Vector3(120, 190, 260));
      this.controls.update();
    } else {
      this.upSmoothed.set(0, 1, 0);
    }
  }

  update(dt: number): void {
    if (!this.active) return;
    // FPS
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTime;
      this.fpsFrames = 0;
      this.fpsTime = 0;
      this.renderOverlay();
    }

    if (this.mode === 'orbit') {
      this.controls.update();
    } else {
      // Flyover: ride the centre line with the camera rolling into the bank.
      this.flyT = (this.flyT + (this.flySpeed * dt) / this.track.length) % 1;
      const back = 13 / this.track.length;
      const ahead = 22 / this.track.length;
      this.track.pointAt(this.flyT - back, 0, this.camera.position, 4.2);
      this.track.pointAt(this.flyT + ahead, 0, this.tmp, 1.2);
      this.track.project(this.camera.position, this.proj);
      this.upSmoothed.lerp(this.proj.normal, 1 - Math.exp(-dt * 6)).normalize();
      this.camera.up.copy(this.upSmoothed);
      this.camera.lookAt(this.tmp);
    }

    // Probe: weaves across the road (and past the walls) to exercise projection.
    if (this.probe.visible) {
      this.probeT = (this.probeT + (22 * dt) / this.track.length) % 1;
      const hw = this.track.halfWidth[Math.floor(this.probeT * this.track.samples)];
      const lat = Math.sin(this.probeT * Math.PI * 2 * 9) * (hw + 4);
      this.track.pointAt(this.probeT, lat, this.tmp2, 1.1);
      this.probe.position.copy(this.tmp2);

      // Constant-time hinted query vs. hash-grid query must agree.
      this.track.project(this.tmp2, this.proj, this.probeHint);
      this.probeHint = this.proj.index;
      this.track.project(this.tmp2, this.projGrid);
      if (Math.abs(this.proj.t - this.projGrid.t) * this.track.length > 0.5 && Math.abs(this.proj.t - this.projGrid.t) < 0.5)
        this.probeMismatch++;
      const outside = Math.abs(this.proj.lateral) > this.proj.halfWidth + TRACK_CURB_WIDTH;
      this.probeMat.color.set(outside ? 0xff3355 : 0x39ff88);
    }
  }

  private renderOverlay(): void {
    const v = this.validation;
    const ok = (b: boolean) => (b ? '<b class="ok">PASS</b>' : '<b class="bad">FAIL</b>');
    const p = this.proj;
    const outside = Math.abs(p.lateral) > p.halfWidth + TRACK_CURB_WIDTH;
    this.overlay.innerHTML = `
      <h1>NEUROKART 64 <span>· Track Inspector</span></h1>
      <div class="grid">
        <span>FPS</span><b>${this.fps.toFixed(0)}</b>
        <span>Camera</span><b>${this.mode === 'orbit' ? 'Orbit' : `Flyover ${this.flySpeed} m/s`}</b>
        <span>Lap length</span><b>${v.length.toFixed(1)} m · ${this.track.samples} frames</b>
        <span>Min corner radius</span><b>${v.minRadius.toFixed(1)} m ${ok(v.minRadius > 19)}</b>
        <span>Self-clearance</span><b>${v.minClearance.toFixed(1)} m / ${v.requiredClearance.toFixed(1)} ${ok(v.minClearance > v.requiredClearance)}</b>
        <span>Bank roll rate</span><b>${v.maxFrameTwistDeg.toFixed(2)}°/frame ${ok(v.maxFrameTwistDeg < 1.5)}</b>
        <span>Max bank / grade</span><b>${v.maxBankDeg.toFixed(1)}° / ${v.maxGradePct.toFixed(1)}%</b>
      </div>
      ${
        this.probe.visible
          ? `<div class="grid probe">
        <span>Probe t</span><b>${p.t.toFixed(4)} (s = ${p.s.toFixed(1)} m)</b>
        <span>Lateral</span><b class="${outside ? 'bad' : 'ok'}">${p.lateral.toFixed(2)} m ${outside ? '· OUTSIDE BARRIER' : ''}</b>
        <span>Hint vs grid</span><b>${this.probeMismatch === 0 ? '<b class="ok">agree</b>' : `<b class="bad">${this.probeMismatch} mismatches</b>`}</b>
      </div>`
          : ''
      }
      <div class="keys">
        <kbd>1</kbd> Orbit &nbsp;<kbd>F</kbd> Flyover &nbsp;<kbd>+</kbd>/<kbd>−</kbd> fly speed<br>
        <kbd>N</kbd> Frame vectors &nbsp;<kbd>P</kbd> Probe &nbsp;<kbd>T</kbd> Auto-rotate &nbsp;<kbd>O</kbd> Back to driving
      </div>`;
  }
}
