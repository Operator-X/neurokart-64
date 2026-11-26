import * as THREE from 'three';

/**
 * Cosmic void: starfield, synthwave horizon grid, striped sun, fog and lights.
 */
export interface Environment {
  sun: THREE.DirectionalLight;
  update(elapsed: number, camera: THREE.Camera): void;
  /** 'cosmic' = full synthwave world; 'training' = blank holodeck (tutorial). */
  setMode(mode: 'cosmic' | 'training'): void;
}

export const VOID_COLOR = 0x06070d;

export function createEnvironment(scene: THREE.Scene, center: THREE.Vector3): Environment {
  scene.background = new THREE.Color(VOID_COLOR);
  scene.fog = new THREE.FogExp2(VOID_COLOR, 0.0016);

  // --- Starfield -------------------------------------------------------------
  const STARS = 3500;
  const pos = new Float32Array(STARS * 3);
  const col = new Float32Array(STARS * 3);
  const c = new THREE.Color();
  for (let i = 0; i < STARS; i++) {
    // Uniform direction on the upper ~70% of a sphere.
    const u = Math.random() * 2 - 1;
    const y = THREE.MathUtils.lerp(-0.35, 1, (u + 1) / 2);
    const theta = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    const R = 1400;
    pos[i * 3] = Math.cos(theta) * r * R;
    pos[i * 3 + 1] = y * R;
    pos[i * 3 + 2] = Math.sin(theta) * r * R;
    c.setHSL(0.55 + Math.random() * 0.35, 0.6, 0.6 + Math.random() * 0.4);
    col.set([c.r, c.g, c.b], i * 3);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const stars = new THREE.Points(
    starGeo,
    new THREE.PointsMaterial({
      size: 1.8,
      sizeAttenuation: false,
      vertexColors: true,
      fog: false,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    }),
  );
  stars.renderOrder = -2;
  scene.add(stars);

  // --- Synthwave horizon grid ---------------------------------------------
  const gridUniforms = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uTraining: { value: 0 },
  };
  const grid = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000, 1, 1),
    new THREE.ShaderMaterial({
      uniforms: gridUniforms,
      transparent: true,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uCam;
        uniform float uTraining;
        varying vec3 vWorld;
        void main() {
          vec2 p = vWorld.xz / mix(24.0, 10.0, uTraining);
          p.y += uTime * 0.15 * (1.0 - uTraining);
          vec2 g = abs(fract(p - 0.5) - 0.5) / fwidth(p);
          float line = 1.0 - min(min(g.x, g.y), 1.0);
          float d = length(vWorld.xz - uCam.xz);
          float fade = exp(-d * 0.0011) * smoothstep(3000.0, 600.0, d);
          vec3 near = vec3(1.0, 0.17, 0.84);
          vec3 far = vec3(0.0, 0.85, 1.0);
          vec3 col = mix(near, far, smoothstep(0.0, 1400.0, d));
          col = mix(col, vec3(0.0, 0.9, 1.0), uTraining);
          vec2 q = vWorld.xz / 50.0;
          vec2 gq = abs(fract(q - 0.5) - 0.5) / fwidth(q);
          float major = 1.0 - min(min(gq.x, gq.y) * 0.5, 1.0); // thicker 50 m lines (training mode)
          float a = line * fade * mix(0.55, 0.35, uTraining) + major * uTraining * fade * 0.35;
          gl_FragColor = vec4(col * max(line, major * uTraining), a);
        }`,
    }),
  );
  grid.rotation.x = -Math.PI / 2;
  grid.position.set(center.x, -45, center.z);
  grid.renderOrder = -1;
  scene.add(grid);

  // --- Striped synthwave sun on the horizon -------------------------------
  const sunMesh = new THREE.Mesh(
    new THREE.CircleGeometry(260, 64),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vec3 top = vec3(1.0, 0.85, 0.25);
          vec3 bottom = vec3(1.0, 0.1, 0.6);
          vec3 col = mix(bottom, top, smoothstep(0.1, 0.95, vUv.y));
          // horizontal cut-out bands in the lower half, thicker towards the bottom
          float band = fract(vUv.y * 16.0);
          float cut = smoothstep(0.55, 0.05, vUv.y) * 0.6;
          if (vUv.y < 0.55 && band < cut) discard;
          float edge = smoothstep(0.5, 0.47, length(vUv - 0.5));
          gl_FragColor = vec4(col * 0.75, edge * 0.85);
        }`,
    }),
  );
  sunMesh.position.set(center.x - 300, 120, center.z - 1500);
  sunMesh.lookAt(center.x, 120, center.z);
  sunMesh.renderOrder = -1;
  scene.add(sunMesh);

  // --- Lights ------------------------------------------------------------
  scene.add(new THREE.HemisphereLight(0x8a7dff, 0x1a0b2e, 1.1));
  const sun = new THREE.DirectionalLight(0xffe2f4, 1.6);
  sun.position.set(center.x + 120, 260, center.z + 160);
  sun.target.position.copy(center);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = 230;
  sun.shadow.camera.left = -s;
  sun.shadow.camera.right = s;
  sun.shadow.camera.top = s;
  sun.shadow.camera.bottom = -s;
  sun.shadow.camera.near = 50;
  sun.shadow.camera.far = 600;
  sun.shadow.bias = -0.0005;
  scene.add(sun, sun.target);

  const gridY = grid.position.y;
  return {
    sun,
    setMode(mode) {
      const training = mode === 'training';
      gridUniforms.uTraining.value = training ? 1 : 0;
      grid.position.y = training ? -1.5 : gridY;
      stars.visible = !training;
      sunMesh.visible = !training;
      scene.fog = training ? new THREE.FogExp2(VOID_COLOR, 0.0035) : new THREE.FogExp2(VOID_COLOR, 0.0016);
    },
    update(elapsed: number, camera: THREE.Camera) {
      gridUniforms.uTime.value = elapsed;
      gridUniforms.uCam.value.copy(camera.position);
      stars.position.copy(camera.position); // stars at infinity
    },
  };
}
