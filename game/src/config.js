// Nitro Circuit — every tuning number and colour in one place.
// Top-down 2D racer: a seeded closed-loop circuit, 6 cars, 3 laps.
// The playfield is a fixed 1280x720 logical area for the HUD; the world itself is
// much larger (the circuit) and the camera follows the player car.

/** The simulation's fixed step, in seconds: 60 updates a second whatever the display's rate. */
export const STEP = 1 / 60;

/** Logical screen size (HUD space); the renderer scales it to the window. */
export const VIEW = { width: 1280, height: 720 };

/** Race rules. */
export const RACE = {
  laps: 3,
  cars: 6,
  /** Points for finishing 1st..6th. */
  finishPoints: [1000, 700, 500, 350, 250, 150],
  overtakePoints: 50,
  cleanLapPoints: 100,
  lapPoints: 150,
  /** Fuel drains this fast (units/s) at full throttle. */
  fuelDrain: 0.85,
  fuelCan: 35,
  nitroCan: 30,
  /** Nitro: drain per second while boosting, passive regen per second. */
  nitroDrain: 30,
  nitroRegen: 3,
  /** Nitro level boosts: top-speed bonus per level (1..3) and drain multiplier. */
  nitroTopBonus: [0, 0.35, 0.5, 0.65],
  nitroDrainMult: [1, 1, 0.9, 0.8],
  /** Passing the start line only counts after this fraction of the lap. */
  lapCheckpoint: 0.5,
};

/** Player / AI car physics (shared base; breeds scale it). */
export const CAR = {
  /** Collision radius. */
  radius: 15,
  /** Body drawn size (length x width). */
  length: 34,
  width: 20,
  accel: 430,
  brake: 700,
  reverseTop: 130,
  topSpeed: 520,
  /** Steering rate at full speed (rad/s), scaled down when slow. */
  steerRate: 2.9,
  /** How fast lateral velocity is damped (grip). 1 = full grip. */
  grip: 8.5,
  /** Extra drag on grass (off track). */
  grassDrag: 1.6,
  grassTopMult: 0.55,
  /** Oil slick: grip multiplier while sliding, and seconds of slide. */
  oilGripMult: 0.3,
  oilTime: 1.0,
  /** Collision with another car / barrier: speed kept after the hit. */
  bumpKeep: 0.8,
  barrierKeep: 0.5,
};

/** The circuit: a seeded closed spline around an ellipse. */
export const TRACK = {
  points: 10,
  radiusX: 1400,
  radiusY: 900,
  radialNoise: 110,
  /** Track half-width (asphalt). */
  halfWidth: 68,
  /** Samples along the spline (spacing ~12 px). */
  samples: 620,
  /** How far ahead the AI looks, in px, scaled by speed. */
  lookAheadMin: 70,
  lookAheadMax: 170,
};

/**
 * AI breeds — one data row per rival (Type Object pattern). Every number the
 * AI uses comes from its breed; the counter for each is in the comment.
 * - vex: aggressor — fastest on straights, bumps the player when alongside.
 * - mira: blocker — holds the racing line, hard to pass.
 * - juno: corner specialist — slower on straights, quicker through corners.
 * - rook: steady — consistent pace, never crashes, never spectacular.
 * - pip: rookie — erratic, sometimes slides wide, occasionally spins on oil.
 */
export const BREEDS = [
  { id: 'vex', name: 'VEX', color: '#e5484d', topMult: 1.04, cornerMult: 0.92, lineOffset: 0, aggression: 0.9, erratic: 0.05, nitroUse: 0.8 },
  { id: 'mira', name: 'MIRA', color: '#7c5cff', topMult: 0.98, cornerMult: 1.0, lineOffset: 0, aggression: 0.25, erratic: 0.02, nitroUse: 0.4 },
  { id: 'juno', name: 'JUNO', color: '#2fbf71', topMult: 0.95, cornerMult: 1.12, lineOffset: -26, aggression: 0.4, erratic: 0.08, nitroUse: 0.55 },
  { id: 'rook', name: 'ROOK', color: '#f5a524', topMult: 0.93, cornerMult: 0.98, lineOffset: 26, aggression: 0.15, erratic: 0.01, nitroUse: 0.3 },
  { id: 'pip', name: 'PIP', color: '#4fc3f7', topMult: 0.93, cornerMult: 0.88, lineOffset: 14, aggression: 0.55, erratic: 0.22, nitroUse: 0.65 },
];

/** Player car. */
export const PLAYER = { name: 'KAMU', color: '#ff7a1a' };

/** Pickups and hazards per lap (counts; positions are seeded on the track). */
export const SPAWNS = {
  nitroCans: 6,
  fuelCans: 6,
  wrenches: 2,
  oilSlicks: 4,
  /** Cone clusters (each cluster = 3 cones in a small triangle). */
  coneClusters: 5,
  /** Narrow chicane: two barrier walls squeezing the track. */
  chicaneAt: 0.62,
};

/** Particle pool: allocated once, reused (no allocation in the hot loop). */
export const PARTICLES = 240;

export const PALETTE = {
  backdrop: '#0e1420',
  grass: '#1d4d2b',
  grassDark: '#173d22',
  grassLight: '#256138',
  asphalt: '#33383f',
  asphaltEdge: '#e8e8e8',
  asphaltCenter: '#c9a227',
  kerbRed: '#d43d2f',
  kerbWhite: '#f2f2f2',
  startLine: '#f2f2f2',
  oil: '#14161c',
  cone: '#ff7a1a',
  barrier: '#ffb020',
  player: '#ff7a1a',
  panel: 'rgba(12, 18, 30, 0.82)',
  panelBorder: 'rgba(255,255,255,0.16)',
  text: '#eef1f5',
  muted: '#9aa3b2',
  gold: '#f2c94c',
  nitro: '#37c8f5',
  fuel: '#ffcf3d',
  good: '#43d17c',
  bad: '#e5534b',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Where best results are kept between visits (this browser only). */
export const SAVE_KEY = 'nitro-circuit.save.v1';
