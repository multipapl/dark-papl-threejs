// Every number worth tuning lives here. Units: metres, seconds, radians.

export const PHYSICS = {
  step: 1 / 60,
  gravity: -20, // stronger than real, so falls do not feel floaty
};

export const CHARACTER = {
  radius: 0.35,
  height: 1.8,
  walkSpeed: 2.5,
  runSpeed: 5.5,
  acceleration: 12, // damping rate, higher = snappier
  turnRate: 12, // damping rate, higher = snappier
  stepHeight: 0.35,
  maxSlope: Math.PI / 4,
};

export const CAMERA = {
  fov: 50,
  distance: 4.5,
  targetHeight: 1.4,
  sensitivity: 0.0025,
  minPitch: -0.2,
  maxPitch: 1.3,
};

export const SUN = {
  elevation: 0.45,
  azimuth: 2.4,
  color: 0xffe2bd,
  intensity: 6,
  ambient: 0.45, // strength of the light coming from the sky
};

export const KILL_HEIGHT = -20; // below this the player respawns
