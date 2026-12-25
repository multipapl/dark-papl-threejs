import { CAMERA, CHARACTER, PHYSICS, SUN } from '../config.ts';
import type { Character } from '../characters/character.ts';
import type { Environment } from '../world/environment.ts';
import { createPanel } from './panel.ts';

/**
 * What is on the debug panel right now. Meant to change all the time: add what is being tuned,
 * delete what is not. One folder per config object, with the same name.
 */
export function createDebugMenu(player: Character, environment: Environment) {
  const stats = { fps: 0, speed: 0, height: 0 };

  createPanel((gui) => {
    const monitor = gui.addFolder('Monitor');
    monitor.add(stats, 'fps').decimals(0).disable().listen();
    monitor.add(stats, 'speed').name('speed, m/s').decimals(2).disable().listen();
    monitor.add(stats, 'height').name('height, m').decimals(2).disable().listen();

    const character = gui.addFolder('CHARACTER');
    character.add(CHARACTER, 'moveSpeed', 0, 10, 0.1);
    character.add(CHARACTER, 'sprintSpeed', 0, 15, 0.1);
    character.add(CHARACTER, 'acceleration', 1, 40, 0.5);
    character.add(CHARACTER, 'turnRate', 1, 40, 0.5);

    gui.addFolder('PHYSICS').add(PHYSICS, 'gravity', -50, 0, 0.5);

    const camera = gui.addFolder('CAMERA');
    camera.add(CAMERA, 'distance', 1, 12, 0.1);
    camera.add(CAMERA, 'targetHeight', 0, 3, 0.05);
    camera.add(CAMERA, 'stickSpeed', 0.5, 8, 0.1);
    camera.add(CAMERA, 'mouseSensitivity', 0.0005, 0.01, 0.0005);

    const sun = gui.addFolder('SUN');
    const relight = () => environment.update();
    sun.add(SUN, 'elevation', 0, 1.57, 0.01).onChange(relight);
    sun.add(SUN, 'azimuth', 0, 6.28, 0.01).onChange(relight);
    sun.add(SUN, 'intensity', 0, 15, 0.1).onChange(relight);
    sun.add(SUN, 'ambient', 0, 2, 0.05).onChange(relight);
  });

  let time = 0;
  let frames = 0;
  return (frameTime: number) => {
    time += frameTime;
    frames++;
    if (time < 0.25) return; // four readable updates a second
    stats.fps = frames / time;
    stats.speed = player.speed;
    stats.height = player.position.y;
    time = frames = 0;
  };
}
