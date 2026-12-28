import { ACESFilmicToneMapping, Scene, WebGLRenderer } from 'three';
import { GameAudio } from './audio.ts';
import { Body } from './characters/body.ts';
import { Mannequin } from './characters/mannequin.ts';
import { loadModels } from './characters/models.ts';
import { CAMERA, CHEATS, PICTURE } from './config.ts';
import { FollowCamera } from './core/follow-camera.ts';
import { Input } from './core/input.ts';
import { createLoop } from './core/loop.ts';
import { createPhysics } from './core/physics.ts';
import { createHitboxes } from './debug/hitboxes.ts';
import { createDebugMenu } from './debug/menu.ts';
import { Game } from './game.ts';
import { Progress } from './progress.ts';
import { createHud } from './ui/hud.ts';
import { loadLevel } from './world/blender-level.ts';
import { Environment } from './world/environment.ts';
import { createLevel } from './world/level.ts';
import { createPickup } from './world/pickup.ts';

const renderer = new WebGLRenderer({ antialias: true });
renderer.shadowMap.enabled = true;
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5; // the sky shader is brighter than 1
document.body.append(renderer.domElement);

const physics = await createPhysics();
const scene = new Scene();
const environment = new Environment(scene, renderer);
const input = new Input(renderer.domElement);
const view = new FollowCamera(physics);
const onTestGround = new URLSearchParams(location.search).has('test'); // ?test in the address: the flat ground, with a save of its own
const loaded = onTestGround ? undefined : await loadLevel('bell-foundry', scene, physics).catch((error) => {
  console.warn('No level, showing the test ground instead.', error);
  return undefined;
});
const level = loaded ?? createLevel(scene, physics);
environment.addLevel();
const SAVE_KEY = loaded ? 'save' : 'save-test'; // also when the level did not load: its places mean nothing here
const progress = Progress.restore(localStorage.getItem(SAVE_KEY));
const save = () => localStorage.setItem(SAVE_KEY, progress.serialize());
const game = new Game(scene, physics, input, view, progress, save, level);
const audio = new GameAudio();
game.onSound = (event) => audio.handle(event);
const models = await loadModels().catch((error) => console.warn('No models, showing box mannequins instead.', error));
const bodies = [{ fighter: game.player, body: 'mannequin' as const }, ...game.enemies].map(({ fighter, body }) =>
  models ? new Body(fighter, models, body, physics) : new Mannequin(fighter),
);
const updateHitboxes = createHitboxes(scene, game);
const updateHud = createHud(game, view.camera);
const updateDebug = createDebugMenu(game, () => {
  renderer.setAnimationLoop(null); // or the running game would save itself again
  localStorage.removeItem(SAVE_KEY);
  location.reload();
});
const hint = document.querySelector<HTMLElement>('#hint')!;

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, PICTURE.pixels));
  renderer.setSize(innerWidth, innerHeight);
  view.camera.aspect = innerWidth / innerHeight;
  view.camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

function render(alpha: number, frameTime: number) {
  if (renderer.getPixelRatio() !== Math.min(devicePixelRatio, PICTURE.pixels)) resize(); // turned on the debug panel
  const mouse = input.takeMouse();
  const look = input.lookStick();
  if (!game.target) {
    view.rotate(mouse.x * CAMERA.mouseSensitivity, mouse.y * CAMERA.mouseSensitivity);
    view.rotate(look.x * CAMERA.stickSpeed * frameTime, look.y * CAMERA.stickSpeed * frameTime);
  }
  game.render(alpha, frameTime);
  const gameTime = frameTime * CHEATS.timeScale; // poses and the sound of steps slow down with the rules
  for (const body of bodies) body.update(gameTime);
  view.follow(frameTime, game.player.character.object.position, game.target?.character.object.position);
  view.camera.updateMatrixWorld(); // the HUD projects points before the renderer does this
  audio.update(game, view.camera, gameTime);
  environment.follow(game.player.character.object.position);
  updateHitboxes();
  updateHud();
  updateDebug(frameTime);
  hint.hidden = input.active;
  environment.render(view.camera, frameTime);
}

await Promise.all(level.beacons.map(({ visual }) => visual?.loaded));
for (const body of bodies) body.update(0); // takes the weapon in hand
// These two pickups are never thrown away, so the shaders stay also when there is no pickup left in the level.
const pickups = [{ weapon: 'sword' } as const, { consumable: 'shard', count: 1 } as const].map((loot) => createPickup(new Scene(), [0, 0, 0], loot).mesh);
await environment.compile(view.camera, [...Object.values(models?.weapons ?? {}), game.projectiles.shard, ...pickups]);

renderer.setAnimationLoop(createLoop((dt) => game.step(dt), render));
