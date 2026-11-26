/**
 * Track definitions. Each circuit is a closed loop of control points (metres,
 * +Y up) that SplineTrack turns into a Taubin-smoothed centripetal Catmull-Rom
 * ribbon. Every track starts mid-way along a straight that runs along +X
 * through the origin, so the start gantry and grid sit in the same place.
 *
 * Kept as plain tuples (no THREE import) so headless scripts can reuse it.
 */
export type TrackPoints = ReadonlyArray<readonly [number, number, number]>;

export interface TrackDef {
  id: string;
  name: string;
  tagline: string;
  difficulty: 1 | 2 | 3 | 4;
  points: TrackPoints;
  /** Base road half-width (m); defaults to TRACK_BASE_HALF_WIDTH. */
  halfWidth?: number;
  /** false = no barrier walls: leave the road and you fall (respawn penalty). */
  walls?: boolean;
  /** Race length; defaults to 3. */
  laps?: number;
  /** Ramp + gap jumps. `at` = (x, z) where the ramp starts; lengths in metres. */
  jumps?: JumpDef[];
}

export interface JumpDef {
  at: readonly [number, number];
  rampLength: number;
  height: number;
  gap: number;
  /** What it takes to clear it: flat-out top speed, or an ULTRA boost. Checked by scripts/jumpCheck.ts. */
  needs: 'speed' | 'ultra';
}

/**
 * Control points for the "Neon Rainbow Circuit".
 * Units are metres; +Y is up. The circuit runs counter-clockwise when viewed
 * from above and starts in the middle of the main straight.
 *
 * Kept as plain tuples (no THREE import) so headless scripts can reuse it.
 */
export const TRACK_CONTROL_POINTS: TrackPoints = [
  // Main straight (start/finish gantry sits near the first point)
  [-20, 0, 0],
  [40, 0, 0],
  [110, 0, 0],
  // Fast sweeping turn climbing the hill
  [165, 2, -18],
  [192, 6, -62],
  [182, 10, -112],
  [146, 13, -138],
  // Descending esses through the infield
  [100, 11, -132],
  [72, 7, -100],
  [38, 4, -88],
  [8, 6, -112],
  // Climb out along the back straight
  [-28, 10, -152],
  [-70, 12, -168],
  // Tight 180° hairpin
  [-110, 12, -172],
  [-138, 11, -150],
  [-130, 10, -118],
  [-104, 9, -112],
  // Downhill right-left flick back onto the main straight
  [-76, 7, -106],
  [-56, 5, -88],
  [-50, 3, -60],
  [-56, 1, -34],
  [-48, 0, -8],
];

/** Base half-width of the road surface (metres). */
export const TRACK_BASE_HALF_WIDTH = 10;
/** Extra half-width added in the tightest corners. */
export const TRACK_CORNER_WIDENING = 2;
/** Maximum bank (roll) angle of the road in radians (~13°). */
export const TRACK_MAX_BANK = 0.23;
/** Width of the raised curb strip outside the road edge (metres). */
export const TRACK_CURB_WIDTH = 1.2;
/** Height of the glowing barrier wall above the road surface (metres). */
export const TRACK_WALL_HEIGHT = 1.4;

/** "Synapse Speedway": fast and flowing: long straights, a huge banked sweeper, one chicane. */
export const SPEEDWAY_POINTS: TrackPoints = [
  [-40, 0, 0],
  [40, 0, 0],
  [120, 0, 0],
  [200, 0, 0],
  // Huge banked right-hander
  [262, 1, -22],
  [292, 3, -72],
  [286, 5, -132],
  [250, 6, -172],
  // Back straight
  [180, 6, -192],
  [100, 5, -198],
  [30, 4, -192],
  // Chicane
  [-20, 4, -178],
  [-56, 3, -201],
  [-102, 3, -210],
  // Long left-hand return
  [-145, 2, -190],
  [-172, 1, -140],
  [-162, 0, -82],
  [-122, 0, -30],
  [-80, 0, -6],
];

/** "Cortex Canyon": technical: climbing hairpins, switchbacks and a plunging descent. */
export const CANYON_POINTS: TrackPoints = [
  [-30, 0, 0],
  [40, 0, 0],
  [100, 1, 0],
  // Climbing right kink
  [150, 5, -14],
  [176, 9, -48],
  // Hairpin at the summit
  [176, 14, -96],
  [146, 17, -122],
  [108, 16, -110],
  [96, 13, -76],
  // Esses down the valley
  [64, 10, -62],
  [36, 8, -92],
  [44, 7, -138],
  [22, 8, -182],
  // Switchback
  [-30, 10, -202],
  [-78, 11, -188],
  [-82, 11, -142],
  // Plunging descent back to the start
  [-106, 9, -110],
  [-136, 6, -96],
  [-150, 3, -56],
  [-118, 1, -20],
  [-76, 0, -4],
];

/**
 * "Void Spiral": NIGHTMARE. Narrow, long, no walls: a ribbon in the void that
 * climbs ~38 m through hairpins and esses, then plunges back down. Fall off and
 * you lose ~2 s.
 */
export const VOID_POINTS: TrackPoints = [
  [-40, 0, 0],
  [30, 0, 0],
  [90, 2, 0],
  // Climbing right sweeper
  [140, 6, -20],
  [160, 11, -60],
  // Hairpin 1 (left)
  [150, 16, -100],
  [120, 18, -112],
  [98, 19, -92],
  // Esses on the ridge
  [70, 20, -70],
  [44, 22, -92],
  [20, 24, -70],
  [-6, 26, -92],
  // Hairpin 2 (right)
  [-34, 28, -112],
  [-46, 29, -146],
  [-26, 30, -172],
  [8, 31, -170],
  // Long climb east along the edge of the void
  [60, 33, -192],
  [140, 36, -205],
  [220, 38, -208],
  [300, 39, -196],
  // Summit right-hander, then off-camber esses plunging south
  [350, 38, -170],
  [372, 34, -128],
  [352, 30, -90],
  [380, 26, -50],
  [356, 22, -12],
  // Hairpin 3 (right) at the bottom of the plunge
  [366, 18, 30],
  [334, 14, 58],
  [296, 12, 44],
  // Fast run west below the start straight, with a chicane
  [230, 10, 62],
  [160, 8, 70],
  [100, 6, 64],
  [62, 5, 86],
  [20, 4, 66],
  [-24, 3, 62],
  // Hairpin 4 (right) back onto the start straight
  [-70, 2, 50],
  [-100, 1, 28],
  [-96, 0, 6],
  [-72, 0, -2],
];

/**
 * "Neon Abyss": NIGHTMARE. No railings, and a boost-only jump: a 180° hairpin
 * built for an ULTRA drift feeds a straight with a launch ramp and a gap. Only
 * the ULTRA mini-turbo's extra speed clears it.
 */
export const ABYSS_POINTS: TrackPoints = [
  [-80, 0, 0],
  [0, 0, 0],
  [80, 0, 0],
  [112, 0, -1],
  // The ULTRA hairpin (≈ neutral drift radius)
  [140, 0, -3],
  [172, 1, -16],
  [185, 2, -48],
  [172, 3, -80],
  [140, 4, -93],
  // Launch straight: ramp, gap, landing, then the second kicker
  [90, 4, -96],
  [40, 4, -96],
  [-10, 4, -96],
  [-30, 4, -97],
  // Sharp left off the landing, switchbacks dropping south
  [-46, 4, -104],
  [-54, 5, -126],
  [-34, 6, -146],
  [6, 8, -150],
  // Climbing S to the summit hairpin
  [38, 10, -168],
  [40, 12, -196],
  [8, 13, -213],
  [-36, 13, -207],
  // Plunge north through zig-zag esses
  [-70, 12, -186],
  [-100, 10, -160],
  [-126, 8, -126],
  [-118, 6, -92],
  [-146, 4, -58],
  // Tight final curve onto the start straight
  [-136, 2, -20],
  [-100, 0, -4],
];

/** "Lumen Ring": EASY. Wide, flowing sweepers and one gentle chicane. */
export const LUMEN_POINTS: TrackPoints = [
  [-60, 0, 0],
  [20, 0, 0],
  [100, 0, 0],
  [170, 1, -20],
  [210, 2, -70],
  [200, 3, -130],
  [150, 4, -165],
  [80, 4, -175],
  [20, 3, -160],
  [-30, 2, -178],
  [-90, 1, -182],
  [-150, 1, -150],
  [-175, 0, -90],
  [-150, 0, -30],
  [-110, 0, -5],
];

/** "Prism Peaks": MEDIUM. A rollercoaster of crests and dips with one flat-out kicker. */
export const PEAKS_POINTS: TrackPoints = [
  [-50, 0, 0],
  [30, 0, 0],
  [110, 2, 0],
  [150, 7, -18],
  [170, 12, -58],
  [152, 11, -102],
  [110, 6, -122],
  [62, 4, -112],
  [22, 8, -132],
  [4, 12, -172],
  [-40, 14, -192],
  [-92, 12, -182],
  [-122, 8, -142],
  [-116, 4, -98],
  [-142, 2, -58],
  [-122, 1, -20],
  [-86, 0, -4],
];

/** "Spire Run": HARD. Narrow, climbing switchbacks, two hairpins and two kickers off corners. */
export const SPIRE_POINTS: TrackPoints = [
  [-40, 0, 0],
  [40, 0, 0],
  [100, 2, -4],
  [142, 5, -30],
  [152, 8, -72],
  [124, 10, -98],
  [86, 10, -86],
  [62, 9, -56],
  [24, 9, -48],
  [-4, 11, -72],
  [4, 13, -112],
  [40, 15, -128],
  [60, 16, -162],
  [32, 17, -192],
  [-14, 16, -184],
  [-42, 14, -150],
  [-76, 12, -128],
  [-116, 10, -140],
  [-146, 7, -110],
  [-140, 4, -70],
  [-150, 2, -34],
  [-122, 0, -8],
  [-84, 0, -2],
];

/** "Chroma Coast": MEDIUM. Rhythmic S-bends along a coastline and a big banked carousel. */
export const COAST_POINTS: TrackPoints = [
  [-60, 0, 0],
  [20, 0, 0],
  [90, 1, 0],
  [150, 3, -15],
  [182, 6, -52],
  [176, 8, -98],
  [140, 9, -128],
  [90, 9, -132],
  [52, 7, -112],
  [12, 5, -122],
  [-28, 6, -148],
  [-78, 7, -152],
  [-120, 5, -126],
  [-136, 3, -88],
  [-148, 1, -50],
  [-126, 0, -15],
  [-96, 0, -3],
];

/** "Vortex Gate": HARD. A double-hairpin gate, a climbing high loop and a kicker off the exit. */
export const VORTEX_POINTS: TrackPoints = [
  [-40, 0, 0],
  [40, 0, 0],
  [100, 1, -3],
  [136, 3, -26],
  [142, 6, -62],
  [112, 8, -82],
  [80, 9, -68],
  [50, 9, -82],
  [42, 10, -118],
  [70, 12, -142],
  [108, 13, -138],
  [136, 13, -162],
  [120, 12, -198],
  [72, 11, -208],
  [22, 10, -192],
  [-20, 8, -202],
  [-60, 7, -182],
  [-80, 6, -146],
  [-76, 5, -114],
  [-98, 4, -86],
  [-132, 3, -70],
  [-144, 2, -36],
  [-118, 0, -8],
  [-80, 0, -2],
];

export const TRACKS: readonly TrackDef[] = [
  {
    id: 'rainbow',
    name: 'Neon Rainbow Circuit',
    tagline: 'The original: a climbing sweeper, infield esses and a tight hairpin.',
    difficulty: 2,
    points: TRACK_CONTROL_POINTS,
  },
  {
    id: 'speedway',
    name: 'Synapse Speedway',
    tagline: 'Flat out: long straights, a huge banked sweeper and one chicane.',
    difficulty: 1,
    points: SPEEDWAY_POINTS,
  },
  {
    id: 'canyon',
    name: 'Cortex Canyon',
    tagline: 'Technical: summit hairpin, valley esses, switchbacks and a plunge.',
    difficulty: 3,
    points: CANYON_POINTS,
  },
  {
    id: 'lumen',
    name: 'Lumen Ring',
    tagline: 'Easy: a wide, flowing ring of sweepers. Perfect for learning to drift.',
    difficulty: 1,
    points: LUMEN_POINTS,
    halfWidth: 11,
  },
  {
    id: 'peaks',
    name: 'Prism Peaks',
    tagline: 'Medium: a rollercoaster of crests and dips with one flat-out kicker.',
    difficulty: 2,
    points: PEAKS_POINTS,
    jumps: [{ at: [56, 0], rampLength: 8, height: 1.5, gap: 17, needs: 'speed' }],
  },
  {
    id: 'spire',
    name: 'Spire Run',
    tagline: 'Hard: narrow switchbacks up a 17 m spire, two hairpins, two kickers straight off the corners.',
    difficulty: 3,
    points: SPIRE_POINTS,
    halfWidth: 8,
    jumps: [
      { at: [50, 0], rampLength: 8, height: 1.5, gap: 17, needs: 'speed' },
      { at: [40, -49], rampLength: 8, height: 1.5, gap: 15, needs: 'speed' },
    ],
  },
  {
    id: 'coast',
    name: 'Chroma Coast',
    tagline: 'Medium: rhythmic S-bends along the coast and a big banked carousel. No jumps, all flow.',
    difficulty: 2,
    points: COAST_POINTS,
  },
  {
    id: 'vortex',
    name: 'Vortex Gate',
    tagline: 'Hard: a double-hairpin gate, a climbing high loop, and a kicker you can only make with a clean exit.',
    difficulty: 3,
    points: VORTEX_POINTS,
    halfWidth: 8,
    jumps: [{ at: [48, 0], rampLength: 8, height: 1.5, gap: 16, needs: 'speed' }],
  },
  {
    id: 'void',
    name: 'Void Spiral',
    tagline: 'Narrow, 1.75 km, no walls. Climbs 39 m into the void. Leave the road and you fall.',
    difficulty: 4,
    points: VOID_POINTS,
    halfWidth: 7,
    walls: false,
    laps: 2,
  },  {
    id: 'abyss',
    name: 'Neon Abyss',
    tagline: 'No railings, three jumps. Two need flat-out speed; the big one only clears with an ULTRA out of the hairpin.',
    difficulty: 4,
    points: ABYSS_POINTS,
    halfWidth: 7,
    walls: false,
    laps: 3,
    jumps: [
      // Flat-out kicker on the start straight: lift off and you fall short.
      { at: [72, 0], rampLength: 8, height: 1.5, gap: 17, needs: 'speed' },
      // The big one: only an ULTRA out of the hairpin carries enough speed.
      { at: [104, -95.5], rampLength: 11, height: 2.4, gap: 41, needs: 'ultra' },
      // A second kicker right after the big landing: land clean or lose it.
      { at: [18, -96], rampLength: 8, height: 1.5, gap: 17, needs: 'speed' },
    ],
  },
];

/**
 * "Training Ground": the tutorial's private circuit (not in the track picker).
 * A wide, flat stadium oval: long straights for hops, big constant-radius
 * corners for holding drifts. Rendered in a blank holodeck world.
 */
export const TRAINING_TRACK: TrackDef = {
  id: 'training',
  name: 'Training Ground',
  tagline: 'Simulation room for the tutorial.',
  difficulty: 1,
  halfWidth: 14,
  points: [
    [-40, 0, 0],
    [40, 0, 0],
    [120, 0, 0],
    [172, 0, -22],
    [196, 0, -78],
    [172, 0, -134],
    [120, 0, -156],
    [40, 0, -156],
    [-40, 0, -156],
    [-120, 0, -156],
    [-172, 0, -134],
    [-196, 0, -78],
    [-172, 0, -22],
    [-120, 0, 0],
  ],
};

/** Display order for pickers: easy → nightmare (stable within a difficulty). */
export const TRACKS_BY_DIFFICULTY: readonly TrackDef[] = [...TRACKS].sort((a, b) => a.difficulty - b.difficulty);

export function trackById(id: string | null | undefined): TrackDef {
  return TRACKS.find((t) => t.id === id) ?? TRACKS[0];
}
