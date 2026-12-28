import { AUDIO } from '../audio.ts';
import { choosePose, footwork } from '../characters/moves.ts';
import { CHEATS, EFFECTS, ENEMY, FIGHTERS, HUD, IMPACT, PICTURE, ROLL } from '../config.ts';
import type { Game } from '../game.ts';
import { WEAPON_IDS } from '../items.ts';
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
    audio.add(AUDIO, 'parry', { deep: 1, bell: 2, anvil: 3, hall: 4 }).name('sound of a parry'); // until the owner picks one

    // Now tuning: is an enemy attack readable, and does the roll save you.
    gui.addFolder('ENEMY').add(ENEMY, 'rest', 0, 1, 0.05).name('stands after a swing, s');
    const sentry = gui.addFolder('FIGHTERS.sentry');
    sentry.add(FIGHTERS.sentry, 'windup', 1, 4, 0.1).name('windup (slower)');
    sentry.add(FIGHTERS.sentry, 'damage', 0, 3, 0.1);
    sentry.add(FIGHTERS.sentry, 'pivot', 1, 12, 0.5).name('turns between blows, rad/s');
    sentry.add(FIGHTERS.sentry, 'turn', 0, 12, 0.5).name('aim turns, rad/s');
    sentry.add(FIGHTERS.sentry, 'commit', 0, 0.6, 0.01).name('aim fixed, s before');
    sentry.add(FIGHTERS.sentry, 'lead', 0, 0.5, 0.05).name('aims ahead, s');

    const picture = gui.addFolder('PICTURE');
    picture.add(PICTURE, 'pixels', 0.5, 2, 0.25).name('sharpness of the picture');
    picture.add(PICTURE, 'brighter', 0.8, 2.5, 0.05).name('brightness');
    picture.add(PICTURE, 'eyes', 1, 2.5, 0.05).name('brighter in dark places');
    picture.add(PICTURE, 'figures', 0, 3, 0.05).name('light on fighters');
    picture.add(PICTURE, 'glow', 0, 3, 0.05).name('glow of lamps');
    picture.add(PICTURE, 'contact', 0, 3, 0.05).name('dark corners');
    picture.add(PICTURE, 'contactSize', 0.1, 3, 0.05).name('dark corners, metres');
    picture.add(PICTURE, 'lowHaze', 0, 0.04, 0.001).name('haze in the undercroft');

    gui.addFolder('IMPACT').add(IMPACT, 'blood', 0, 3, 0.1).name('how much blood');

    gui.addFolder('HUD').add(HUD, 'bars', ['thread', 'cells']).name('health and stamina');

    const effects = gui.addFolder('EFFECTS');
    effects.add(EFFECTS, 'dust', 0, 3, 0.1).name('dust underfoot');
    effects.add(EFFECTS, 'trail', 0, 3, 0.1).name('smear of a blade');
    effects.add(EFFECTS, 'air', 0, 3, 0.1).name('specks in the light');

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
    log.add(frameTime * CHEATS.timeScale, now.clip, player.state === 'attack' ? player.attack : player.state, player.time < lastTime && player.state !== 'free');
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
