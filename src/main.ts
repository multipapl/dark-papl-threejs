import { ACESFilmicToneMapping, Scene, WebGLRenderer } from 'three';
import { Character } from './characters/character.ts';
import { CHARACTER, KILL_HEIGHT } from './config.ts';
import { FollowCamera } from './core/follow-camera.ts';
import { Input } from './core/input.ts';
import { createLoop } from './core/loop.ts';
import { createPhysics } from './core/physics.ts';
import { Environment } from './world/environment.ts';
import { createLevel } from './world/level.ts';

const renderer = new WebGLRenderer({ antialias: true });
renderer.shadowMap.enabled = true;
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5; // the sky shader is brighter than 1
document.body.append(renderer.domElement);

const physics = await createPhysics();
const scene = new Scene();
new Environment(scene, renderer);
const spawn = createLevel(scene, physics);
const player = new Character(physics, spawn);
scene.add(player.object);

const view = new FollowCamera();
const hint = document.querySelector<HTMLElement>('#hint')!;
const input = new Input(renderer.domElement, (captured) => (hint.hidden = captured));

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  view.camera.aspect = innerWidth / innerHeight;
  view.camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

function step(dt: number) {
  const speed = input.isHeld('run') ? CHARACTER.runSpeed : CHARACTER.walkSpeed;
  const move = view.toWorld(input.axis('left', 'right'), input.axis('back', 'forward')).multiplyScalar(speed);
  player.step(dt, move);
  physics.step();
  if (player.position.y < KILL_HEIGHT) player.teleport(spawn);
}

function render(alpha: number) {
  view.rotate(input.takeLook());
  player.render(alpha);
  view.follow(player.object.position);
  renderer.render(scene, view.camera);
}

renderer.setAnimationLoop(createLoop(step, render));
