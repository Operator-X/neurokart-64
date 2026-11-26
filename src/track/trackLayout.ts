/**
 * Control points for the "Neon Rainbow Circuit".
 * Units are metres; +Y is up. The circuit runs counter-clockwise when viewed
 * from above and starts in the middle of the main straight.
 *
 * Kept as plain tuples (no THREE import) so headless scripts can reuse it.
 */
export const TRACK_CONTROL_POINTS: ReadonlyArray<readonly [number, number, number]> = [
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
