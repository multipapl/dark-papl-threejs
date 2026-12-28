import type RAPIER from '@dimforge/rapier3d-compat';
import { Scene } from 'three';
import { PHYSICS } from './config.ts';
import { FollowCamera } from './core/follow-camera.ts';
import type { Button, Input } from './core/input.ts';
import { createPhysics } from './core/physics.ts';
import { Game } from './game.ts';
import { Progress } from './progress.ts';
import { createLevel, type Level } from './world/level.ts';

const ENEMIES: Level['enemies'] = [
  { kind: 'dummy', body: 'paper', spot: { position: [5, 0.1, -9], yaw: Math.PI } },
  { kind: 'sentry', body: 'hood', spot: { position: [0, 0.1, 5], yaw: Math.PI } },
  { kind: 'sentry', body: 'charcoal', spot: { position: [-3, 1.3, 17], yaw: Math.PI }, weapon: 'maul' },
  { kind: 'sentry', body: 'hood', spot: { position: [3, 1.3, 17], yaw: Math.PI }, weapon: 'axe', shards: 6 },
];

/** For tests: the whole game without a screen, on the test ground with enemies of its own. `press` holds a button for one step, `walk` goes to a point. */
export async function start(progress = new Progress(), build = (scene: Scene, physics: RAPIER.World): Level => ({ ...createLevel(scene, physics), enemies: ENEMIES })) {
  const physics = await createPhysics();
  const scene = new Scene();
  const pressed = new Set<Button>();
  const stick = { x: 0, y: 0 };
  const no = () => false;
  const input = {
    update() {}, mute() {}, pressed: (b: Button) => pressed.has(b), released: no, isHeld: no,
    heldFor: () => 0, move: () => stick, sideFlick: () => 0, menuStep: () => 0,
  } as unknown as Input;
  const view = new FollowCamera(physics);
  view.yaw = 0; // the stick to the right is +X, up is -Z
  let saved = '';
  const game: Game = new Game(scene, physics, input, view, progress, () => (saved = progress.serialize()), build(scene, physics));
  const wait = (seconds: number) => {
    for (let i = 0; i < seconds / PHYSICS.step; i++) game.step(PHYSICS.step);
  };
  const press = (button: Button) => {
    pressed.add(button);
    game.step(PHYSICS.step);
    pressed.clear();
  };
  const walk = (x: number, z: number, seconds = 10) => {
    const { position } = game.player.character;
    for (let i = 0; i < seconds / PHYSICS.step && Math.hypot(x - position.x, z - position.z) > 0.2; i++) {
      const length = Math.hypot(x - position.x, z - position.z);
      Object.assign(stick, { x: (x - position.x) / length, y: (position.z - z) / length });
      game.step(PHYSICS.step);
    }
    Object.assign(stick, { x: 0, y: 0 });
  };
  wait(0.2);
  return { game, progress, wait, press, walk, saved: () => saved };
}
