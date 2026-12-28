import { ACESFilmicToneMapping, Scene, Vector3, WebGLRenderer } from 'three';
import { GameAudio } from './audio.ts';
import { Body } from './characters/body.ts';
import { Mannequin } from './characters/mannequin.ts';
import { loadModels } from './characters/models.ts';
import { CAMERA, CHEATS, PHYSICS, PICTURE } from './config.ts';
import { FollowCamera } from './core/follow-camera.ts';
import { Input } from './core/input.ts';
import { createLoop } from './core/loop.ts';
import { createPhysics } from './core/physics.ts';
import { createHitboxes } from './debug/hitboxes.ts';
import { createDebugMenu } from './debug/menu.ts';
import { Game } from './game.ts';
import { beaconMenu, mainMenu } from './game-menus.ts';
import { Progress } from './progress.ts';
import { createHud } from './ui/hud.ts';
import { allLoaded, anyButton } from './ui/loading.ts';
import { loadLevel } from './world/blender-level.ts';
import { createBlood } from './world/blood.ts';
import { createAir } from './world/air.ts';
import { createDecals } from './world/decals.ts';
import { createDust } from './world/dust.ts';
import { Trail } from './world/trail.ts';
import { Environment } from './world/environment.ts';
import { createLevel } from './world/level.ts';
import { createMist } from './world/mist.ts';
import { createMotes } from './world/motes.ts';
import { createPickup } from './world/pickup.ts';
import { createRemnant } from './world/remnant.ts';
import { createSparks } from './world/sparks.ts';

const renderer = new WebGLRenderer({ antialias: true });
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

// Behind the loading screen everything is loaded, compiled and drawn once, or the game would stop when something is seen for the first time.
// What may come into the scene while it runs belongs into `later`. It is never thrown away, so its shaders stay.
const later = new Scene();
later.add(...Object.values(models?.weapons ?? {}), game.projectiles.shard);
createPickup(later, [0, 0, 0], { weapon: 'sword' });
createPickup(later, [0, 0, 0], { consumable: 'shard', count: 1 });
createRemnant(later).place([0, 0, 0]);
createSparks(later).burst(new Vector3());
const blood = createBlood(later, physics, createDecals(later));
blood.splash(game.player.character.position, new Vector3(), 1);
blood.pool(game.player.character.position);
createDust(later).puff(game.player.character.position, new Vector3(), 1, 1);
createAir(later);
const trail = new Trail();
for (const x of [0, 1]) trail.update(0.01, [new Vector3(x), new Vector3(x, 1)]);
later.add(trail.mesh);
createMotes(later).send('pickup', () => new Vector3());
createMist(later).rise({ around: new Vector3() }, () => {});
await allLoaded();
for (const body of bodies) body.update(0); // takes the weapon in hand
await environment.compile(view.camera, later);
await allLoaded(); // the shader of the stone has asked for its picture
environment.drawAll(view.camera, later);
const { message } = game;
for (let i = 0; i < 50; i++) {
  await new Promise(requestAnimationFrame);
  document.body.className = i < 25 ? 'rehearsal moving' : 'rehearsal'; // the browser too has effects to get ready, see hud.css
  game.menu = i % 25 < 12 ? beaconMenu(game) : mainMenu(game);
  game.message = { text: '', icon: 'sword', age: 0 };
  for (const mark of document.querySelectorAll<HTMLElement>('#hud > [hidden]')) mark.style.transform = `translate(${400 + i * 3.37}px, ${300 + i * 2.21}px)`; // of enemies
  render(0, PHYSICS.step);
}
document.body.className = '';
game.menu = undefined;
game.message = message;
render(0, 0);

input.start(await anyButton());
audio.start();
renderer.setAnimationLoop(createLoop((dt) => game.step(dt), render));
