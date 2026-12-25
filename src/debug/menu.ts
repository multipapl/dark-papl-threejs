import { ATTACKS, CAMERA, CHARACTER, CHEATS, COMBAT, ENEMY, FIGHTERS, IMPACT, PARRY, ROLL, STAMINA, SUN } from '../config.ts';
import type { Game } from '../game.ts';
import type { Environment } from '../world/environment.ts';
import { createPanel } from './panel.ts';

/**
 * What is on the debug panel right now. Meant to change all the time: add what is being tuned,
 * delete what is not. One folder per config object, with the same name.
 */
export function createDebugMenu(game: Game, environment: Environment) {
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
    cheats.add(CHEATS, 'timeScale', 0.05, 1.5, 0.05);

    for (const kind of ['player', 'sentry'] as const) {
      const fighter = gui.addFolder(`FIGHTERS.${kind}`).close();
      fighter.add(FIGHTERS[kind], 'health', 1, 500, 1);
      fighter.add(FIGHTERS[kind], 'stamina', 1, 300, 1);
      fighter.add(FIGHTERS[kind], 'poise', 0, 100, 1);
      fighter.add(FIGHTERS[kind], 'moveSpeed', 0, 10, 0.1);
      fighter.add(FIGHTERS[kind], 'sprintSpeed', 0, 15, 0.1);
      fighter.add(FIGHTERS[kind], 'damage', 0, 5, 0.05);
      fighter.add(FIGHTERS[kind], 'windup', 0.3, 3, 0.05);
    }

    const roll = gui.addFolder('ROLL');
    roll.add(ROLL, 'duration', 0.2, 1.5, 0.01);
    roll.add(ROLL, 'distance', 1, 8, 0.1);
    roll.add(ROLL, 'stamina', 0, 60, 1);
    roll.add(ROLL, 'safeFrom', 0, 0.5, 0.01);
    roll.add(ROLL, 'safeTo', 0, 1, 0.01);

    for (const name of ['light1', 'light2', 'strong'] as const) {
      const attack = gui.addFolder(`ATTACKS.${name}`).close();
      attack.add(ATTACKS[name], 'windup', 0.05, 1.5, 0.01);
      attack.add(ATTACKS[name], 'active', 0.02, 0.5, 0.01);
      attack.add(ATTACKS[name], 'recovery', 0.05, 1.5, 0.01);
      attack.add(ATTACKS[name], 'cancel', 0, 1.5, 0.01);
      attack.add(ATTACKS[name], 'damage', 0, 200, 1);
      attack.add(ATTACKS[name], 'stamina', 0, 80, 1);
      attack.add(ATTACKS[name], 'range', 0.5, 5, 0.1);
      attack.add(ATTACKS[name], 'lunge', 0, 3, 0.1);
    }

    const stamina = gui.addFolder('STAMINA').close();
    stamina.add(STAMINA, 'regen', 0, 150, 1);
    stamina.add(STAMINA, 'regenDelay', 0, 2, 0.05);
    stamina.add(STAMINA, 'sprintCost', 0, 60, 1);

    const combat = gui.addFolder('COMBAT').close();
    combat.add(COMBAT, 'buffer', 0, 1, 0.05);
    combat.add(COMBAT, 'chargeTime', 0.1, 3, 0.1);
    combat.add(COMBAT, 'chargeDamage', 1, 4, 0.1);
    combat.add(COMBAT, 'blockCost', 0, 3, 0.05);
    combat.add(COMBAT, 'criticalDamage', 1, 8, 0.1);
    combat.add(COMBAT, 'stagger', 0, 2, 0.05);

    const parry = gui.addFolder('PARRY').close();
    parry.add(PARRY, 'from', 0, 0.5, 0.01);
    parry.add(PARRY, 'to', 0, 0.6, 0.01);

    const enemy = gui.addFolder('ENEMY').close();
    enemy.add(ENEMY, 'sight', 0, 30, 0.5);
    enemy.add(ENEMY, 'minPause', 0, 5, 0.1);
    enemy.add(ENEMY, 'maxPause', 0, 5, 0.1);

    const impact = gui.addFolder('IMPACT').close();
    impact.add(IMPACT, 'hitStop', 0, 0.3, 0.01);
    impact.add(IMPACT, 'shake', 0, 0.4, 0.01);

    const character = gui.addFolder('CHARACTER').close();
    character.add(CHARACTER, 'acceleration', 1, 40, 0.5);
    character.add(CHARACTER, 'turnRate', 1, 40, 0.5);

    const camera = gui.addFolder('CAMERA').close();
    camera.add(CAMERA, 'distance', 1, 12, 0.1);
    camera.add(CAMERA, 'targetHeight', 0, 3, 0.05);
    camera.add(CAMERA, 'stickSpeed', 0.5, 8, 0.1);
    camera.add(CAMERA, 'mouseSensitivity', 0.0005, 0.01, 0.0005);

    const sun = gui.addFolder('SUN').close();
    const relight = () => environment.update();
    sun.add(SUN, 'elevation', 0, 1.57, 0.01).onChange(relight);
    sun.add(SUN, 'azimuth', 0, 6.28, 0.01).onChange(relight);
    sun.add(SUN, 'intensity', 0, 15, 0.1).onChange(relight);
    sun.add(SUN, 'ambient', 0, 2, 0.05).onChange(relight);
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
