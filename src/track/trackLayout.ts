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
    id: 'void',
    name: 'Void Spiral',
    tagline: 'Narrow, 1.75 km, no walls. Climbs 39 m into the void. Leave the road and you fall.',
    difficulty: 4,
    points: VOID_POINTS,
    halfWidth: 7,
    walls: false,
    laps: 2,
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

export function trackById(id: string | null | undefined): TrackDef {
  return TRACKS.find((t) => t.id === id) ?? TRACKS[0];
}
