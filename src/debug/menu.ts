import { CHEATS, FIGHTERS, ROLL, SOCKETS } from '../config.ts';
import type { Game } from '../game.ts';
import { WEAPON_IDS } from '../items.ts';
import { createPanel } from './panel.ts';

/**
 * What is on the debug panel right now. Meant to change all the time: add what is being tuned,
 * delete what is not. One folder per config object, with the same name.
 */
export function createDebugMenu(game: Game, eraseSave: () => void) {
  const stats = { fps: 0, state: '', speed: 0, stamina: 0 };

  createPanel((gui) => {
    const monitor = gui.addFolder('Monitor');
    monitor.add(stats, 'fps').decimals(0).disable().listen();
    monitor.add(stats, 'state').disable().listen();
    monitor.add(stats, 'speed').name('speed, m/s').decimals(2).disable().listen();
    monitor.add(stats, 'stamina').decimals(0).disable().listen();

    const cheats = gui.addFolder('CHEATS');
    cheats.add(CHEATS, 'invincible');
    cheats.add(CHEATS, 'passiveEnemies');
    cheats.add(CHEATS, 'showSafeFrames');
    cheats.add({ give: () => (game.progress.motes += 500) }, 'give').name('+500 motes');
    cheats.add({ give: () => WEAPON_IDS.forEach((weapon) => game.progress.take({ weapon })) }, 'give').name('All weapons');
    cheats.add({ erase: eraseSave }, 'erase').name('Erase save');
    cheats.add(CHEATS, 'timeScale', 0.05, 1.5, 0.05);

    // Now tuning: how the weapon and the shield lie in the hands.
    for (const name of ['weapon', 'shield', 'shieldDown'] as const) {
      const socket = gui.addFolder(`SOCKETS.${name}`);
      for (const axis of ['x', 'y', 'z'] as const) socket.add(SOCKETS[name], axis, -0.3, 0.3, 0.005);
      for (const axis of ['turnX', 'turnY', 'turnZ'] as const) socket.add(SOCKETS[name], axis, -180, 180, 1);
    }

    // Now tuning: is an enemy attack readable, and does the roll save you.
    const sentry = gui.addFolder('FIGHTERS.sentry');
    sentry.add(FIGHTERS.sentry, 'windup', 1, 4, 0.1).name('windup (slower)');
    sentry.add(FIGHTERS.sentry, 'damage', 0, 3, 0.1);

    const roll = gui.addFolder('ROLL');
    roll.add(ROLL, 'distance', 1, 8, 0.1);
    roll.add(ROLL, 'duration', 0.3, 1.2, 0.02);
    roll.add(ROLL, 'safeTo', 0, 1, 0.02).name('safe until');
  });

  let time = 0;
  let frames = 0;
  return (frameTime: number) => {
    stats.state = game.player.attackPhase ? `${game.player.attack} ${game.player.attackPhase}` : game.player.state;
    time += frameTime;
    frames++;
    if (time < 0.25) return; // four readable updates a second
    stats.fps = frames / time;
    stats.speed = game.player.character.speed;
    stats.stamina = game.player.stamina;
    time = frames = 0;
  };
}
