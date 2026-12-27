import { AUDIO } from '../audio.ts';
import { choosePose, footwork } from '../characters/moves.ts';
import { CHEATS, COMBAT, FIGHTERS, RAGDOLL, ROLL, SKY, SUN } from '../config.ts';
import type { Game } from '../game.ts';
import { WEAPON_IDS } from '../items.ts';
import { TRIAL } from '../marks.ts';
import { createMovesLog, mainClip } from './moves-log.ts';
import { createPanel } from './panel.ts';
import type { Fighter } from '../combat/fighter.ts';

/**
 * What is on the debug panel right now. Meant to change all the time: add what is being tuned,
 * delete what is not. One folder per config object, with the same name.
 */
export function createDebugMenu(game: Game, eraseSave: () => void) {
  const stats = { fps: 0, state: '', clip: '', foe: '', speed: 0, feet: 0, stamina: 0 };
  const log = createMovesLog();
  let shown = () => false; // nothing is worked out while the panel is hidden
  let lastTime = 0;

  createPanel((gui) => {
    shown = () => !gui._hidden;
    const monitor = gui.addFolder('Monitor');
    monitor.add(stats, 'fps').decimals(0).disable().listen();
    monitor.add(stats, 'state').disable().listen();
    monitor.add(stats, 'clip').disable().listen();
    monitor.add(stats, 'foe').name('enemy').disable().listen(); // locked on, or else the nearest one
    monitor.add({ copy: () => navigator.clipboard.writeText(log.text()) }, 'copy').name('Copy last moves');
    monitor.add(stats, 'speed').name('speed, m/s').decimals(2).disable().listen();
    monitor.add(stats, 'feet').name('feet, m/s').decimals(2).disable().listen(); // less than the speed: they slide
    monitor.add(stats, 'stamina').decimals(0).disable().listen();

    const cheats = gui.addFolder('CHEATS');
    cheats.add(CHEATS, 'invincible');
    cheats.add(CHEATS, 'passiveEnemies');
    cheats.add(CHEATS, 'showSafeFrames');
    cheats.add(CHEATS, 'showHitboxes');
    cheats.add({ give: () => (game.progress.motes += 500) }, 'give').name('+500 motes');
    cheats.add({ give: () => WEAPON_IDS.forEach((weapon) => game.progress.take({ weapon })) }, 'give').name('All weapons');
    cheats.add({ erase: eraseSave }, 'erase').name('Erase save');
    cheats.add(CHEATS, 'timeScale', 0.05, 1.5, 0.05);

    const audio = gui.addFolder('AUDIO');
    audio.add(AUDIO, 'volume', 0, 1, 0.05).name('master volume');
    audio.add(AUDIO, 'killSound', { none: 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6 }).name('kill sound');
    audio.add(AUDIO, 'clashSound', { random: 0, '1': 1, '2': 2, '3': 3, '4': 4 }).name('clash sound');

    gui.addFolder('TRIAL').add(TRIAL, 'videoStrong');

    // Now tuning: corpses. Both are taken when a body falls.
    const ragdoll = gui.addFolder('RAGDOLL');
    ragdoll.add(RAGDOLL, 'weight', 0.2, 1.5, 0.05).name('corpse weight');
    ragdoll.add(RAGDOLL, 'push', 0, 8, 0.1).name('blow pushes, m/s');

    // Now tuning: is an enemy attack readable, and does the roll save you.
    const combat = gui.addFolder('COMBAT');
    combat.add(COMBAT, 'backstabStill').name('backstab: stick let go');
    combat.add(COMBAT, 'chargePart', 0.2, 1, 0.05).name('held strong: slow part');
    combat.add(COMBAT, 'chargeSlowest', 0.05, 1, 0.05).name('held strong: slowest');
    combat.add(COMBAT, 'commit', 0, 0.4, 0.01).name('swing kept, s before');
    combat.add(COMBAT, 'clashGap', 0, 0.4, 0.01).name('clash: gap, m');
    combat.add(COMBAT, 'clashTime', 0, 0.2, 0.01).name('clash: apart, s');
    combat.add(COMBAT, 'clashWins', 1, 3, 0.05).name('clash: heavier by');

    const sentry = gui.addFolder('FIGHTERS.sentry');
    sentry.add(FIGHTERS.sentry, 'windup', 1, 4, 0.1).name('windup (slower)');
    sentry.add(FIGHTERS.sentry, 'damage', 0, 3, 0.1);
    sentry.add(FIGHTERS.sentry, 'turn', 0, 12, 0.5).name('aim turns, rad/s');
    sentry.add(FIGHTERS.sentry, 'commit', 0, 0.6, 0.01).name('aim fixed, s before');
    sentry.add(FIGHTERS.sentry, 'lead', 0, 0.5, 0.05).name('aims ahead, s');

    // Now tuning: the cold mood.
    const sun = gui.addFolder('SUN');
    sun.add(SUN, 'intensity', 0, 8, 0.1).name('daylight');
    sun.add(SUN, 'ambient', 0, 16, 0.5).name('sky light');
    sun.add(SUN, 'indoor', 0, 1, 0.02).name('under a roof');

    const sky = gui.addFolder('SKY');
    sky.add(SKY, 'fogFar', 40, 500, 10).name('haze ends, m');
    sky.add(SKY, 'exposure', 0.2, 1.2, 0.02);

    const roll = gui.addFolder('ROLL');
    roll.add(ROLL, 'distance', 1, 8, 0.1);
  });

  let time = 0;
  let frames = 0;
  // Which clip the fighter shows, and where in it. Standing and walking have no moment of their own, only a name.
  const describe = (fighter: Fighter) => {
    const sample = mainClip(choosePose(fighter, 0, 0));
    const moving = (fighter.state === 'free' && !fighter.tail) || fighter.movingOut || !('at' in sample);
    return { clip: sample.clip, text: moving ? sample.clip : `${sample.clip} ${sample.at.toFixed(2)}s` };
  };
  const nearest = () => {
    if (game.target) return game.target;
    const { position } = game.player.character;
    return game.enemies.map(({ fighter }) => fighter).filter((f) => f.alive)
      .sort((a, b) => a.character.position.distanceTo(position) - b.character.position.distanceTo(position))[0];
  };

  return (frameTime: number) => {
    if (!shown()) return;
    const { player } = game;
    const now = describe(player);
    log.add(frameTime, now.clip, player.state === 'attack' ? player.attack : player.state, player.time < lastTime && player.state !== 'free');
    lastTime = player.time;
    const foe = nearest();
    stats.clip = now.text;
    stats.foe = foe ? `${describe(foe).text} · ${foe.attackPhase ? `${foe.attack} ${foe.attackPhase}` : foe.state}` : '-';
    stats.state = player.attackPhase ? `${player.attack} ${player.attackPhase}` : player.state;
    time += frameTime;
    frames++;
    if (time < 0.25) return; // four readable updates a second
    stats.fps = frames / time;
    stats.speed = game.player.character.speed;
    stats.feet = footwork(game.player).speed;
    stats.stamina = game.player.stamina;
    time = frames = 0;
  };
}
