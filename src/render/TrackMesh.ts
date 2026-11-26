import * as THREE from 'three';
import type { SplineTrack, TrackJump } from '../track/SplineTrack.ts';
import { TRACK_CURB_WIDTH, TRACK_WALL_HEIGHT } from '../track/trackLayout.ts';
import {
  makeBannerTexture,
  makeCheckerTexture,
  makeCurbTexture,
  makeRoadTextures,
  makeWallAlphaTexture,
} from './proceduralTextures.ts';

/**
 * Builds every visual piece of the circuit from the SplineTrack frames:
 * road ribbon, curbs, glowing barrier walls, underside slab, start line and
 * the start/finish gantry.
 */

interface Column {
  /** Lateral offset as a function of the local road half-width. */
  lat: (hw: number) => number;
  /** Offset along the road normal. */
  lift: number;
  /** Texture U coordinate. */
  u: number;
}

const SLAB_DEPTH = 0.9;

/** Rainbow hue that drifts slowly along the lap and slightly across the road. */
function rainbow(s01: number, across01: number, out: THREE.Color, light = 0.55): THREE.Color {
  const h = (s01 * 2 + across01 * 0.18) % 1;
  return out.setHSL(h, 0.9, light);
}

/** Neon bars across the road at a ramp's lip and its landing edge, plus a ramp face. */
function buildJumpMarkers(track: SplineTrack, j: TrackJump): THREE.Group {
  const g = new THREE.Group();
  const P = new THREE.Vector3();
  const T = new THREE.Vector3();
  const R = new THREE.Vector3();
  const U = new THREE.Vector3();
  const bar = (s: number, lift: number, color: number) => {
    const i = Math.round(s / track.ds) % track.samples;
    track.frameAt(i, P, T, R, U);
    const w = (track.halfWidth[i] + TRACK_CURB_WIDTH) * 2;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.25, w),
      new THREE.MeshBasicMaterial({ color, toneMapped: false }),
    );
    mesh.position.copy(P).addScaledVector(U, lift + 0.12);
    mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(T, U, R));
    g.add(mesh);
    return { i, w };
  };
  const lip = bar(j.lipS, j.height, 0xffd23f);
  bar(j.gapEndS, 0, 0x39ff88);
  // Ramp face: a glowing wall from the lip down into the void, so the drop reads.
  track.frameAt(lip.i, P, T, R, U);
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(lip.w, j.height + 0.9),
    new THREE.MeshBasicMaterial({ color: 0xff2bd6, transparent: true, opacity: 0.35, side: THREE.DoubleSide, toneMapped: false }),
  );
  face.position.copy(P).addScaledVector(U, (j.height - 0.9) / 2);
  face.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(R, U, T.clone().negate()));
  g.add(face);
  // Warning sign hanging over the ramp, facing oncoming karts.
  const label = j.needs === 'ultra' ? 'ULTRA JUMP' : 'FULL SPEED';
  const start = Math.round(j.rampStartS / track.ds) % track.samples;
  track.frameAt(start, P, T, R, U);
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 1.75),
    new THREE.MeshStandardMaterial({ map: makeBannerTexture(label), emissiveMap: makeBannerTexture(label), emissive: 0xffffff, emissiveIntensity: 0.6, side: THREE.DoubleSide }),
  );
  sign.position.copy(P).addScaledVector(U, 6.5);
  sign.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(R, U, T.clone().negate()));
  g.add(sign);
  return g;
}

function buildRibbon(
  track: SplineTrack,
  cols: Column[],
  texLen: number,
  withColor: boolean,
  colorLight = 0.55,
): THREE.BufferGeometry {
  const n = track.samples;
  const rows = n + 1;
  const C = cols.length;
  const positions = new Float32Array(rows * C * 3);
  const uvs = new Float32Array(rows * C * 2);
  const colors = withColor ? new Float32Array(rows * C * 3) : null;
  const P = new THREE.Vector3();
  const R = new THREE.Vector3();
  const U = new THREE.Vector3();
  const col = new THREE.Color();

  for (let r = 0; r < rows; r++) {
    const i = r % n;
    track.frameAt(i, P, undefined, R, U);
    const hw = track.halfWidth[i];
    const s = r * track.ds;
    const ramp = track.lift[i];
    for (let c = 0; c < C; c++) {
      const k = r * C + c;
      const lat = cols[c].lat(hw);
      const lift = cols[c].lift + ramp;
      positions[k * 3] = P.x + R.x * lat + U.x * lift;
      positions[k * 3 + 1] = P.y + R.y * lat + U.y * lift;
      positions[k * 3 + 2] = P.z + R.z * lat + U.z * lift;
      uvs[k * 2] = cols[c].u;
      uvs[k * 2 + 1] = s / texLen;
      if (colors) {
        rainbow(r / n, c / Math.max(1, C - 1), col, colorLight);
        colors[k * 3] = col.r;
        colors[k * 3 + 1] = col.g;
        colors[k * 3 + 2] = col.b;
      }
    }
  }

  const index: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    if (track.gap[r % n] || track.gap[(r + 1) % n]) continue; // jump gap: no road
    for (let c = 0; c < C - 1; c++) {
      const a = r * C + c;
      const b = a + 1;
      const d = a + C;
      const e = d + 1;
      // (a,b,d) winds counter-clockwise when seen from +normal (R × T = U).
      index.push(a, b, d, b, e, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

export interface TrackVisual {
  group: THREE.Group;
  /** Call every frame with elapsed seconds to animate the neon pulse. */
  update(elapsed: number): void;
}

export function buildTrackMesh(track: SplineTrack): TrackVisual {
  const group = new THREE.Group();
  group.name = 'Track';

  // Integer number of texture repeats so the seam at t=0 is invisible.
  const roadTexLen = track.length / Math.round(track.length / 18);
  const curbTexLen = track.length / Math.round(track.length / 4);
  const wallTexLen = track.length / Math.round(track.length / 6);

  // --- Road surface ---------------------------------------------------------
  const ROAD_COLS = 9;
  const roadCols: Column[] = [];
  for (let c = 0; c < ROAD_COLS; c++) {
    const f = c / (ROAD_COLS - 1);
    roadCols.push({ lat: (hw) => (f * 2 - 1) * hw, lift: 0, u: f });
  }
  const roadTex = makeRoadTextures();
  const timeUniform = { value: 0 };
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex.map,
    emissiveMap: roadTex.emissive,
    emissive: new THREE.Color(1, 1, 1),
    emissiveIntensity: 1.3,
    roughness: 0.55,
    metalness: 0.25,
    vertexColors: true,
  });
  // Tint only the emissive lane strips by the rainbow vertex colour and add
  // an energy pulse that races around the lap.
  roadMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n#ifdef USE_COLOR\n diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vColor.rgb * 2.0, 0.35);\n#endif',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
#ifdef USE_COLOR
  totalEmissiveRadiance *= vColor.rgb;
#endif
  float pulse = pow(0.5 + 0.5 * sin(vEmissiveMapUv.y * 1.5708 - uTime * 5.0), 12.0);
  totalEmissiveRadiance *= 0.85 + 0.65 * pulse;`,
      );
  };
  const road = new THREE.Mesh(buildRibbon(track, roadCols, roadTexLen, true), roadMat);
  road.receiveShadow = true;
  road.name = 'Road';
  group.add(road);

  // --- Curbs (slightly raised strips just outside each road edge) ------------
  const curbTex = makeCurbTexture();
  const curbMat = new THREE.MeshStandardMaterial({
    map: curbTex,
    emissiveMap: curbTex,
    emissive: new THREE.Color(1, 1, 1),
    emissiveIntensity: 0.3,
    roughness: 0.5,
  });
  const cw = TRACK_CURB_WIDTH;
  for (const side of [-1, 1]) {
    const inner = (hw: number) => side * hw;
    const outer = (hw: number) => side * (hw + cw);
    const cols: Column[] =
      side > 0
        ? [
            { lat: inner, lift: 0.0, u: 0 },
            { lat: outer, lift: 0.12, u: 1 },
          ]
        : [
            { lat: outer, lift: 0.12, u: 0 },
            { lat: inner, lift: 0.0, u: 1 },
          ];
    const curb = new THREE.Mesh(buildRibbon(track, cols, curbTexLen, false), curbMat);
    curb.receiveShadow = true;
    group.add(curb);
  }

  // --- Barrier walls -------------------------------------------------------
  const wallMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    alphaMap: makeWallAlphaTexture(),
    transparent: true,
    opacity: 0.6,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  if (track.walls) {
    for (const side of [-1, 1]) {
      const lat = (hw: number) => side * (hw + cw);
      const cols: Column[] = [
        { lat, lift: 0.12, u: 0 },
        { lat, lift: TRACK_WALL_HEIGHT, u: 1 },
      ];
      const wall = new THREE.Mesh(buildRibbon(track, cols, wallTexLen, true, 0.6), wallMat);
      wall.renderOrder = 2;
      group.add(wall);
    }
  } else {
    // Wall-less (nightmare) track: only a thin glowing danger lip marks the edge.
    const lipMat = new THREE.MeshBasicMaterial({
      color: 0xff2b55,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    for (const side of [-1, 1]) {
      const lat = (hw: number) => side * (hw + cw);
      const cols: Column[] = [
        { lat, lift: 0.1, u: 0 },
        { lat, lift: 0.32, u: 1 },
      ];
      const lip = new THREE.Mesh(buildRibbon(track, cols, wallTexLen, true, 0.6), lipMat);
      lip.renderOrder = 2;
      group.add(lip);
    }
  }

  // --- Underside slab + glowing skirts (floating-ribbon look) --------------
  const slabMat = new THREE.MeshStandardMaterial({ color: 0x05060c, roughness: 0.9, side: THREE.DoubleSide });
  const outerL = (hw: number) => -(hw + cw);
  const outerR = (hw: number) => hw + cw;
  const underside = new THREE.Mesh(
    buildRibbon(
      track,
      [
        { lat: outerR, lift: -SLAB_DEPTH, u: 0 },
        { lat: outerL, lift: -SLAB_DEPTH, u: 1 },
      ],
      roadTexLen,
      false,
    ),
    slabMat,
  );
  group.add(underside);

  const skirtMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  for (const lat of [outerL, outerR]) {
    const skirt = new THREE.Mesh(
      buildRibbon(
        track,
        [
          { lat, lift: -SLAB_DEPTH, u: 0 },
          { lat, lift: 0.12, u: 1 },
        ],
        wallTexLen,
        true,
        0.5,
      ),
      skirtMat,
    );
    group.add(skirt);
  }

  // --- Jump markers: glowing bars on the ramp lip and the landing edge ------
  for (const j of track.jumps) group.add(buildJumpMarkers(track, j));

  // --- Start line + gantry at t = 0 ---------------------------------------
  group.add(buildStartFinish(track));

  return {
    group,
    update(elapsed: number) {
      timeUniform.value = elapsed;
    },
  };
}

function buildStartFinish(track: SplineTrack): THREE.Group {
  const g = new THREE.Group();
  g.name = 'StartFinish';
  const P = new THREE.Vector3();
  const T = new THREE.Vector3();
  const R = new THREE.Vector3();
  const U = new THREE.Vector3();
  track.frameAt(0, P, T, R, U);
  const hw = track.halfWidth[0];
  // Local basis: x = right, y = up, z = backwards (−T); right-handed.
  const basis = new THREE.Matrix4().makeBasis(R, U, T.clone().negate());
  g.quaternion.setFromRotationMatrix(basis);
  g.position.copy(P);

  // Checkered start line painted on the road.
  const lineMat = new THREE.MeshStandardMaterial({
    map: makeCheckerTexture(24, 3),
    roughness: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    emissive: new THREE.Color(0x222233),
  });
  const line = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, 2.4), lineMat);
  line.rotation.x = -Math.PI / 2;
  line.position.y = 0.02;
  line.receiveShadow = true;
  g.add(line);

  // Pillars
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x1a1d33, metalness: 0.6, roughness: 0.35 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, toneMapped: false });
  const H = 8.5;
  const px = hw + TRACK_CURB_WIDTH + 1.6;
  for (const side of [-1, 1]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.2, H, 1.2), pillarMat);
    pillar.position.set(side * px, H / 2, 0);
    pillar.castShadow = true;
    g.add(pillar);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.18, H * 0.9, 1.25), glowMat);
    strip.position.set(side * px - side * 0.62, H / 2, 0);
    g.add(strip);
  }

  // Banner beam
  const bannerTex = makeBannerTexture('AFTERGLOW');
  const bannerMat = new THREE.MeshStandardMaterial({
    map: bannerTex,
    emissiveMap: bannerTex,
    emissive: new THREE.Color(1, 1, 1),
    emissiveIntensity: 0.45,
    roughness: 0.4,
  });
  const beamW = px * 2 + 1.2;
  const beam = new THREE.Mesh(new THREE.BoxGeometry(beamW, 2.2, 0.9), [
    pillarMat,
    pillarMat,
    pillarMat,
    pillarMat,
    bannerMat,
    bannerMat,
  ]);
  beam.position.set(0, H - 0.4, 0);
  beam.castShadow = true;
  g.add(beam);

  // Neon underside light bar
  const bar = new THREE.Mesh(
    new THREE.BoxGeometry(beamW - 1.5, 0.12, 0.3),
    new THREE.MeshBasicMaterial({ color: 0xff2bd6, toneMapped: false }),
  );
  bar.position.set(0, H - 1.6, 0);
  g.add(bar);

  return g;
}
