// Every number worth tuning lives here. Units: metres, seconds, radians.
// The debug panel edits these objects live, so read them when used and do not copy them.

export const PHYSICS = {
  step: 1 / 60,
  gravity: -20, // stronger than real, so falls do not feel floaty
};

/** The moving body, shared by everyone. */
export const CHARACTER = {
  radius: 0.35,
  height: 1.8,
  acceleration: 12, // damping rate, higher = snappier
  turnRate: 12, // damping rate, higher = snappier
  stepHeight: 0.35,
  maxSlope: Math.PI / 4,
};

export type FighterStats = {
  health: number;
  stamina: number;
  poise: number; // how much poise damage it takes before a hit interrupts it
  moveSpeed: number; // full stick tilt, a slighter tilt walks
  sprintSpeed: number;
  damage: number; // multiplier
  windup: number; // multiplier, above 1 = easier to read and dodge
  tonics: number; // healing charges
};

export const FIGHTERS = {
  player: { health: 100, stamina: 100, poise: 0, moveSpeed: 4, sprintSpeed: 6.5, damage: 1, windup: 1, tonics: 4 },
  sentry: { health: 90, stamina: 80, poise: 25, moveSpeed: 2.8, sprintSpeed: 5, damage: 1, windup: 2.8, tonics: 0 },
  dummy: { health: 400, stamina: 100, poise: 1000, moveSpeed: 0, sprintSpeed: 0, damage: 0, windup: 1, tonics: 0 },
} satisfies Record<string, FighterStats>;

export type FighterKind = keyof typeof FIGHTERS;

export const STAMINA = {
  regen: 42, // per second
  regenDelay: 0.5, // after the last use
  blockRegen: 0.3, // multiplier while the shield is up
  sprintCost: 14, // per second
};

export const ROLL = { duration: 0.6, distance: 4, stamina: 20, safeFrom: 0.03, safeTo: 0.36 };
export const BACKSTEP = { duration: 0.42, distance: 1.8, stamina: 12, safeFrom: 0.03, safeTo: 0.2 };

export type Attack = {
  windup: number;
  active: number;
  recovery: number;
  cancel: number; // seconds of recovery before the next action may start
  damage: number;
  poise: number;
  stamina: number;
  range: number;
  arc: number; // full angle in front
  lunge: number; // metres moved during the active phase
  next: 'light1' | 'light2'; // what a light attack continues into
};

export const ATTACKS = {
  light1: { windup: 0.25, active: 0.12, recovery: 0.45, cancel: 0.15, damage: 22, poise: 14, stamina: 18, range: 1.9, arc: 2.4, lunge: 0.6, next: 'light2' },
  light2: { windup: 0.22, active: 0.12, recovery: 0.5, cancel: 0.2, damage: 24, poise: 14, stamina: 18, range: 1.9, arc: 2.4, lunge: 0.6, next: 'light1' },
  strong: { windup: 0.45, active: 0.12, recovery: 0.65, cancel: 0.35, damage: 42, poise: 35, stamina: 30, range: 2.1, arc: 1.2, lunge: 0.9, next: 'light1' },
} satisfies Record<string, Attack>;

export type AttackName = keyof typeof ATTACKS;

export const COMBAT = {
  buffer: 0.35, // how long an early button press is remembered
  chargeTime: 1, // holding the strong attack up to this long
  chargeDamage: 1.8, // multiplier at full charge
  attackTurnRate: 9, // aiming during the windup
  aimPart: 0.7, // of the windup, after that the swing direction is fixed and can be sidestepped
  blockCost: 0.9, // stamina per point of blocked damage
  blockSpeed: 0.55, // movement multiplier
  criticalDamage: 3, // multiplier against a parried or guard-broken target
  stagger: 0.45,
  guardBreak: 1.4,
  parried: 1.8,
  poiseReset: 3, // seconds without a hit
};

export const PARRY = { duration: 0.6, from: 0.05, to: 0.28, stamina: 10 };
export const TONIC = { duration: 1.3, at: 0.75, heal: 55, speed: 0.35 };

export const ENEMY = { sight: 9, leash: 20, attackRange: 2, waitDistance: 2.8, minPause: 0.6, maxPause: 2, strongChance: 0.3, comboChance: 0.4, guardChance: 0.35 };

export const LOCK_ON = { range: 16, breakRange: 20, viewAngle: 1, cameraRate: 8, pitch: 0.45 };

export const IMPACT = { hitStop: 0.07, slow: 0.05, shake: 0.06 };

export const CONTROLS = {
  tapTime: 0.3, // circle on the gamepad: shorter is a roll, longer is a sprint
};

export const CAMERA = {
  fov: 50,
  distance: 4.5,
  targetHeight: 1.4,
  mouseSensitivity: 0.0025, // radians per pixel
  stickSpeed: 3, // radians per second at full tilt
  minPitch: -0.2,
  maxPitch: 1.3,
  wallMargin: 0.2,
};

export const SUN = {
  elevation: 0.45,
  azimuth: 2.4,
  color: 0xffe2bd,
  intensity: 6,
  ambient: 0.45, // strength of the light coming from the sky
};

export const RULES = {
  killHeight: -20, // falling below this is death
  respawnDelay: 2.5,
  beaconRange: 2,
};

/** Debug switches. Defaults are the normal game. */
export const CHEATS = { invincible: false, passiveEnemies: false, showSafeFrames: true, timeScale: 1 };
