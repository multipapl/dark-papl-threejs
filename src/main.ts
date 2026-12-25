import { ACESFilmicToneMapping, Scene, WebGLRenderer } from 'three';
import { Character } from './characters/character.ts';
import { CAMERA, CHARACTER, KILL_HEIGHT } from './config.ts';
import { FollowCamera } from './core/follow-camera.ts';
import { Input } from './core/input.ts';
import { createLoop } from './core/loop.ts';
import { createPhysics } from './core/physics.ts';
import { createDebugMenu } from './debug/menu.ts';
import { Environment } from './world/environment.ts';
import { createLevel } from './world/level.ts';

const renderer = new WebGLRenderer({ antialias: true });
renderer.shadowMap.enabled = true;
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5; // the sky shader is brighter than 1
document.body.append(renderer.domElement);

const physics = await createPhysics();
const scene = new Scene();
const environment = new Environment(scene, renderer);
const spawn = createLevel(scene, physics);
const player = new Character(physics, spawn);
scene.add(player.object);

const view = new FollowCamera();
const hint = document.querySelector<HTMLElement>('#hint')!;
const input = new Input(renderer.domElement);
const updateDebug = createDebugMenu(player, environment);

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  view.camera.aspect = innerWidth / innerHeight;
  view.camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

function step(dt: number) {
  const stick = input.move();
  const speed = input.isHeld('dodge') ? CHARACTER.sprintSpeed : CHARACTER.moveSpeed;
  const move = view.toWorld(stick.x, stick.y).multiplyScalar(speed);
  player.step(dt, move);
  physics.step();
  if (player.position.y < KILL_HEIGHT) player.teleport(spawn);
}

function render(alpha: number, frameTime: number) {
  const mouse = input.takeMouse();
  view.rotate(mouse.x * CAMERA.mouseSensitivity, mouse.y * CAMERA.mouseSensitivity);
  const look = input.lookStick();
  view.rotate(look.x * CAMERA.stickSpeed * frameTime, look.y * CAMERA.stickSpeed * frameTime);
  hint.hidden = input.active;
  player.render(alpha);
  view.follow(player.object.position);
  updateDebug(frameTime);
  renderer.render(scene, view.camera);
}

renderer.setAnimationLoop(createLoop(step, render));
