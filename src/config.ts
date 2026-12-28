// Every number worth tuning lives here, except the items: see items.ts. Units: metres, seconds, radians.
// The debug panel edits these objects live, so read them when used and do not copy them.
// How long the moves last and when they work is not here but in Blender: see marks.ts.

import { dodge, parry, swing, use } from './marks.ts';
// The times below are those of the sword in one hand, `Fighter.timing` takes them from the clip that plays.

export const PHYSICS = {
  step: 1 / 60,
  gravity: -20, // stronger than real, so falls do not feel floaty
};

/** The moving body, shared by everyone. */
export const CHARACTER = {
  radius: 0.35, // for walls and pushing
  hurtRadius: 0.32, // of the capsules that weapons hit; below 0.3 a sword passes by an enemy that stands too close
  height: 1.8,
  acceleration: 12, // damping rate, higher = snappier
  turnRate: 12, // damping rate, higher = snappier
  stepHeight: 0.35,
  maxSlope: Math.PI / 4,
};

/** The limp body of the dead. */
export const RAGDOLL = {
  after: 0.4, // seconds of the death clip before the body goes limp, a quarter of it after a heavy blow
  weight: 0.8, // of the world's gravity: lighter is tossed higher and slides further
  push: 2.2, // m/s along a light sword blow, a heavier one pushes harder
  friction: 0.6,
  legs: 0.18, // metres around the middle of a walker that meet a corpse
  drag: 0.15, // the part of the walker's speed a part of a corpse takes on in a step, while they touch
  lead: 0.7, // and of it what a part right ahead is shoved off with: at 1 it is pushed before the legs for ever
};

export const FALL = { safe: 4.5, deadly: 13 }; // metres, between them it takes a part of the full health

export type FighterStats = {
  health: number;
  stamina: number;
  poise: number; // how much poise damage it takes before a hit interrupts it
  moveSpeed: number; // full stick tilt, a slighter tilt walks
  sprintSpeed: number;
  damage: number; // multiplier
  windup: number; // multiplier, above 1 = easier to read and dodge
  tonics: number; // healing charges
  motes: number; // currency the player gets for killing it
  executes?: boolean; // a light attack from behind, or on one that is open, is a paired blow
  pivot?: number; // rad/s on its feet between blows. Without it the turn is the quick one of the player, CHARACTER.turnRate
  // How an enemy aims a blow. Without `turn` it is the player's aim, see COMBAT.aimPart.
  turn?: number; // rad/s while winding up, a heavy weapon divides it by its time
  commit?: number; // seconds before the blade comes when the direction is fixed
  lead?: number; // seconds of the target's movement that are aimed ahead of it
};

export const FIGHTERS = {
  player: { health: 100, stamina: 100, poise: 0, moveSpeed: 4, sprintSpeed: 6.5, damage: 1, windup: 1, tonics: 4, motes: 0, executes: true },
  sentry: { health: 90, stamina: 80, poise: 25, moveSpeed: 2.8, sprintSpeed: 5, damage: 1, windup: 2.8, tonics: 0, motes: 40, turn: 3.5, pivot: 4.5, commit: 0.12, lead: 0.2 },
  dummy: { health: 400, stamina: 100, poise: 1000, moveSpeed: 0, sprintSpeed: 0, damage: 0, windup: 1, tonics: 0, motes: 5 },
} satisfies Record<string, FighterStats>;

export type FighterKind = keyof typeof FIGHTERS;

export const ATTRIBUTES = ['body', 'breath', 'force'] as const;
export type Attribute = (typeof ATTRIBUTES)[number];

export const PROGRESS = {
  healthPerLevel: 12, // body
  staminaPerLevel: 6, // breath
  damagePerLevel: 0.07, // force
  baseCost: 60, // motes for the first level
  costGrowth: 1.15, // each next level costs this many times more
};

export const STAMINA = {
  regen: 42, // per second
  regenDelay: 0.5, // after the last use
  blockRegen: 0.3, // multiplier while the shield is up
  sprintCost: 14, // per second
};

export const ROLL = { ...dodge('dodge_roll'), distance: 3, stamina: 20 };
export const BACKSTEP = { ...dodge('dodge_back'), distance: 1.8, stamina: 12 };

export type Attack = {
  windup: number;
  active: number;
  recovery: number;
  cancel: number; // seconds of recovery before the next action may start
  move: number; // seconds of recovery before a held stick walks out of it
  damage: number;
  poise: number;
  stamina: number;
  next: 'light1' | 'light2' | 'light3'; // what a light attack continues into, as far as the weapon's chain goes
};

export const ATTACKS = {
  light1: { ...swing('attack_a1'), damage: 22, poise: 14, stamina: 18, next: 'light2' },
  light2: { ...swing('attack_a2'), damage: 24, poise: 14, stamina: 18, next: 'light3' },
  light3: { ...swing('attack_a3'), damage: 24, poise: 14, stamina: 18, next: 'light1' },
  strong: { ...swing('attack_slam'), damage: 42, poise: 35, stamina: 30, next: 'light1' },
  running: { ...swing('attack_run_thrust'), damage: 30, poise: 24, stamina: 24, next: 'light2' },
  rolling: { ...swing('attack_d1'), damage: 20, poise: 12, stamina: 18, next: 'light2' },
} satisfies Record<string, Attack>;

export type AttackName = keyof typeof ATTACKS;

export const COMBAT = {
  buffer: 0.35, // how long an early button press is remembered
  chargePart: 0.6, // of the windup of a strong attack: it goes slower there while the button is held
  chargeSlowest: 0.2, // of the usual speed, in the middle of that part
  chargeDamage: 1.8, // multiplier when held all through it
  attackTurnRate: 9, // aiming during the windup, the player's: enemies have `turn` in FIGHTERS
  aimPart: 0.7, // of the windup, after that the direction of the player's swing is fixed
  blockCost: 0.9, // stamina per point of blocked damage
  blockSpeed: 0.55, // movement multiplier
  criticalDamage: 3, // multiplier against a parried or guard-broken target, or for a backstab
  backstabAngle: 0.7, // how far from exactly behind still counts
  finishRange: 1.4, // an open enemy this close in front is always hit
  finishAngle: 0.7,
  backstabRange: 1.4,
  riposteRange: 2.7, // a paired blow on an open enemy starts from this far: a long weapon is parried from 2 m, and its owner reels half a metre back
  pairSlide: 0.1, // seconds both take to get to where the clips of a paired blow start, at least
  pairSpeed: 7, // m/s, a longer way there takes longer. It has to be over before the blade comes
  pairCut: 0.35, // of the damage of a paired blow that has two blows goes with the first one
  letGoPush: 7, // of a corpse let go after a paired blow, in the poise damage of a blow: a light sword blow is 14
  rollMomentum: 0.35, // a rolling attack loses the speed of the roll over this long
  rollFollowUp: 0.2, // a light attack this soon after a roll is a rolling attack
  stagger: 0.45,
  commit: 0.12, // seconds of a swing before the blade cuts: from here on a broken stance does not take the swing back
  clashGap: 0.3, // metres between the middle lines of two blades that meet: at 0.1 it happened once in five minutes of fighting
  clashTime: 0.05, // seconds apart two blades may pass the same place and still meet
  clashWins: 1.5, // times more poise damage than the other blow, and the heavier one goes on through a clash
  guardBreak: 1.4,
  parried: 1.8,
  poiseReset: 3, // seconds without a hit
  bounceHold: 0.06, // seconds a bounced blade stays on the shield before it goes back, or the contact is never seen. Only the picture
  heavyBlow: 20, // poise damage from which a blow looks and sounds heavy, on a body or on a shield. Only the picture
};

export const TWO_HANDED = { damage: 1.3, poise: 1.4, blockCost: 1.5 }; // multipliers
export const THROW = { ...use('throw'), stamina: 10 };
export const SHARD = { speed: 18, drop: 4, damage: 16, poise: 6, life: 3 };

export const PARRY = { ...parry('guard_parry'), stamina: 10 }; // with a shield, both hands have their own clip
export const TONIC = { ...use('drink'), heal: 55, speed: 0.35 };

export const ENEMY = {
  sight: 9, // in front of it, with nothing in between
  hearing: 3.5, // all around, of somebody running: in proportion for other speeds, nothing of somebody standing
  viewAngle: 1.3, // to each side
  rest: 0.3, // seconds after a swing before it turns again: the time to get at its back
  patience: 5, // seconds without seeing the player before it gives up
  leash: 20, armReach: 1, waitDistance: 2.8, minPause: 0.6, maxPause: 2, throwFrom: 4, strongChance: 0.3, comboChance: 0.4, guardChance: 0.35,
};

export const LOCK_ON = { range: 16, breakRange: 20, viewAngle: 1, cameraRate: 8, pitch: 0.45 };

export const DOOR_SPEED = 1.5; // metres per second
export const LIFT = { speed: 3.5, delay: 0.6 };

export const IMPACT = { hitStop: 0.07, slow: 0.05, blood: 1 }; // blood: how much of it, 0 is none

/** How much of each there is, 0 is none. */
export const EFFECTS = { dust: 1, trail: 1, air: 1 };

/** Two looks of health and stamina, until the owner has chosen one: the other goes, here and in hud.css. */
export const HUD = { bars: 'thread' };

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
  elevation: 0.7,
  azimuth: 2.4,
  color: 0xc4dcdc,
  intensity: 3, // a weak daylight through the clouds
  ambient: 5, // strength of the light coming from the sky, which is dim
};

/** The overcast sky and the haze, colours as the screen shows them. The stone and the lamps are in the level's .blend. */
export const SKY = {
  zenith: 0x2e3f44,
  horizon: 0x697b7e, // also the colour of the haze
  depths: 0x202b2e, // below the horizon, where the cliffs end
  clouds: 0.8, // how much the heaps differ from the sky between them
  fogNear: 12,
  fogFar: 200,
  exposure: 0.5,
  lampHalo: 0.4, // opacity of the glow around a lamp, read when the level loads
};

/** Bounced light, dark corners, lit haze, the light of fighters, and how the eyes take it all in. */
export const PICTURE = {
  pixels: 1, // drawn for each pixel of the page, at most: 1 is 2560x1440 on a 4K screen at 150%, 1.5 there is all of 4K
  brighter: 1.5, // times SKY.exposure
  eyes: 1.6, // how many times brighter a dark place gets for whoever stands in it for a while
  eyesTime: 1.2, // seconds to get used to most of a change
  figures: 1, // the light that only fighters get, in the dark
  glow: 1, // around what is bright
  contact: 1, // how dark it gets in corners and where things meet, out of the light of the sun and the lamps: 1 is as in Cycles
  contactSize: 0.4, // metres, how far that reaches: larger corners are dark already in the bounced light
  lowHaze: 0.006, // the part of the light a metre of air takes at the bottom, in the undercroft
  lowHazeHeight: 2.5, // metres up, by which there is about a third of it left
  shafts: 9, // how much brighter the haze is in the sun
};

/** Direct light: how sharp the shadows are drawn, and how large the lights are, which makes the edges soft with distance. */
export const SHADOWS = {
  texel: 0.003, // metres, of the sun's map around the player
  sunSize: 0.0175, // radians across, 1 degree, twice the real one
  lampSize: 0.1, // metres from its middle
};

/** Mist rolls out of the fire or the dead, what must not be seen changing changes, and it clears the same way outwards. Seconds. */
export const MIST = { fall: 1.65, hold: 0.2, rise: 2.3 };

export const RULES = {
  killHeight: -20, // falling below this is death
  respawnDelay: 2.9,
  poolDelay: 1.6, // seconds until a dead one lies still enough for blood to gather under it
  motesDelay: 0.55, // seconds a killed one falls before its motes leave it
  interactRange: 2,
  liftRange: 3, // to call it from outside
  sitDistance: 1.35, // metres from the middle of a fire to whoever sits by it, at least
  sitTurn: 0.3, // seconds to turn to the fire
  trailStep: 1, // metres between the points enemies follow the player by
  trailLength: 60, // points
  shardChance: 0.6, // that a killed enemy leaves some
  shardCount: 2,
  saveEvery: 2, // seconds between saves of the position
};

/** Debug switches. Defaults are the normal game. */
export const CHEATS = { invincible: false, passiveEnemies: false, showSafeFrames: true, showHitboxes: false, timeScale: 1 };
