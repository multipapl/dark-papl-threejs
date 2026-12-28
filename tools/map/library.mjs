// The picture library of the bought pack "Simple Sword and Shield" for the owner's vault. Run it by `sh tools/clip-library.sh`.
// Writes "docs/Clip library.canvas" and docs/images/library/. Cards keep the place the owner gave them, and cards the owner added stay.
import { join } from 'node:path';
import { hash, openBrowser, ROOT, writeCanvas } from './browser.mjs';

// Which clips already play in the game, and as what. The rest is still free to take.
const IN_GAME = {
  Attack_A_01: 'light blow 1: sword, Thorn', Attack_A_02: 'light blow 2: sword, Thorn', Attack_A_03: 'light blow 3: sword',
  Attack_B_01: 'light blow 1: axe, bardiche', Attack_B_02: 'light blow 2: axe, bardiche', Attack_B_03_C: 'light blow 3: Thorn, bardiche; strong: Thorn',
  Attack_D_01: 'light blow 1: maul; after a roll: sword, axe, maul', Attack_D_02: 'light blow 2: maul',
  'Charge-Attack-To-Attack': 'strong attack of all but Thorn', 'Run-To-Attack_02': 'running attack: sword, Thorn, bardiche',
  Execution_01: 'backstab', Target_01: 'a part of its victim', Execution_02: 'riposte: after a parry or a broken guard', Target_02: 'its victim',
  Roll_F: 'the roll, turned any way', Dodge_BL: 'backstep, turned straight back', Die_01: 'death', Guard_Loop: 'block', Guard_Attack_Parry: 'parry', Guard_Heavy_Hit: 'parried, or a broken guard',
  'Hurt-To-Idle_A': 'getting up after a riposte', 'Hurt-To-Idle_B': 'getting up from the face', Hurt_Heavy_B: 'the fall after a backstab', Hurt_Var_02: 'a part of the backstab victim',
  Sit_Start: 'rest at a beacon', Sit_Loop: 'rest at a beacon', Sit_End: 'rest at a beacon', Idle: 'standing', Run: 'sprint',
  ...Object.fromEntries(['F', 'B', 'L', 'R', 'BL', 'BR'].flatMap((side) => [[`Walk_${side}`, 'walk'], [`Jog_${side}`, 'run'], [`Guard_Walk_${side}`, 'walk behind the shield']])),
  ...Object.fromEntries(['F', 'B', 'L', 'R'].map((side) => [`Light_Hurt_${side}`, 'hit by a light blow'])),
};
const SIDES = { F: 'forward', B: 'back', L: 'left', R: 'right', BL: 'back left', BR: 'back right' };
const GAIT_SIDES = { ...SIDES, BL: 'left, hips back', BR: 'right, hips back' }; // where these clips really go
const LOOP = /_Loop|^Idle$|^Run$|^(Guard_)?(Walk|Jog)_(F|B|L|R|BL|BR)$/;

const film = (title, clips, more = {}) => ({ title, clips: [clips].flat(), ...more });
/** Each film goes on from the one before. */
const chain = (...films) => films.map((one, i) => (i ? { from: films[i - 1].title, ...one } : one));
/** All of a row in one go, at the end of it. */
const whole = (title, ...clips) => film(title, clips, { whole: true, column: 3 });
const row = (label, words, films) => ({ label, words, films });

const gaits = (first, second, names) => Object.entries(GAIT_SIDES).map(([side, words]) => row(words[0].toUpperCase() + words.slice(1), '', [[first, 0], [second, 3]].flatMap(([gait, column]) => {
  const { start, stop } = names(gait, side);
  const title = `${gait.replace('_', ' ')} ${words}`.replace('Guard', 'Shield');
  return chain(film(`${title}, start`, start, { column }), film(title, `${gait}_${side}`, { column: column + 1 }), film(`${title}, stop`, stop, { column: column + 2 }));
})));
const starts = (gait, side) => ({ start: `${gait}_Start_${side}`, stop: gait.endsWith('Walk') ? `${gait}_${side}_Stop` : `${gait}_Stop_${side}` });

const SECTIONS = [
  ['Series of blows. Every arrow is a passage the pack was made for: the poses meet exactly', '2', [
    row('Series A', 'Three quick cuts.', [...chain(film('A1', 'Attack_A_01'), film('A2', 'Attack_A_02'), film('A3', 'Attack_A_03')), whole('Series A, whole', 'Attack_A_01', 'Attack_A_02', 'Attack_A_03')]),
    row('Series B', 'Two cuts, then one of four ends.', [...chain(film('B1', 'Attack_B_01'), film('B2', 'Attack_B_02'), film('B3 a', 'Attack_B_03_A')), whole('Series B a, whole', 'Attack_B_01', 'Attack_B_02', 'Attack_B_03_A')]),
    ...['B', 'C', 'D'].map((end) => row(`Series B, end ${end.toLowerCase()}`, 'After B2.', [film(`B3 ${end.toLowerCase()}`, `Attack_B_03_${end}`, { column: 2, from: 'B2' }), whole(`Series B ${end.toLowerCase()}, whole`, 'Attack_B_01', 'Attack_B_02', `Attack_B_03_${end}`)])),
    row('Series C', 'Starts with B1, the pack has no C1 of its own.', [film('C2', 'Attack_C_02', { column: 1, from: 'B1' }), film('C3', 'Attack_C_03_A', { column: 2, from: 'C2' }), whole('Series C, whole', 'Attack_B_01', 'Attack_C_02', 'Attack_C_03_A')]),
    row('Series D', 'Two blows.', [...chain(film('D1', 'Attack_D_01'), film('D2', 'Attack_D_02')), whole('Series D, whole', 'Attack_D_01', 'Attack_D_02')]),
  ]],
  ['Other blows', '2', [
    row('Charged blow', 'Lift, hold as long as you like, then strike.', [...chain(film('Charge, start', 'Charge_Attack_Start'), film('Charge, hold', 'Charge_Attack_Loop'), film('Charge, blow', 'Charge-Attack-To-Attack')), whole('Charged blow, whole', 'Charge_Attack_Start', 'Charge_Attack_Loop', 'Charge-Attack-To-Attack')]),
    row('Charge given up', 'Down again without a blow.', [film('Charge, given up', 'Charge_Attack_End', { column: 2, from: 'Charge, hold' })]),
    row('Out of a run', '', [film('Running blow 1', 'Run-To-Attack_01'), film('Running blow 2', 'Run-To-Attack_02')]),
    row('In the air', 'Two cuts during a jump.', [...chain(film('Air 1', 'Air_Attack_01'), film('Air 2', 'Air_Attack_02')), whole('Air series, whole', 'Air_Attack_01', 'Air_Attack_02')]),
    row('Plunging blow', 'From above onto somebody.', [...chain(film('Plunge, start', 'Plunge_Attack_Start'), film('Plunge, falling', 'Plunge_Attack_Loop'), film('Plunge, landing', 'Plunge_Attack_End')), whole('Plunging blow, whole', 'Plunge_Attack_Start', 'Plunge_Attack_Loop', 'Plunge_Attack_End')]),
    row('Executions', 'Two bodies, a clip for each.', [film('Execution 1', 'Execution_01', { victim: 'Target_01' }), film('Execution 2', 'Execution_02', { victim: 'Target_02' })]),
  ]],
  ['Shield', '5', [
    row('Guard', '', [...chain(film('Guard, up', 'Gaurd_Start'), film('Guard, held', 'Guard_Loop'), film('Guard, down', 'Guard_End')), whole('Guard, whole', 'Gaurd_Start', 'Guard_Loop', 'Guard_End')]),
    row('Blows on the shield', '', [film('Light blow on the shield', 'Guard_Light_Hit'), film('Heavy blow on the shield', 'Guard_Heavy_Hit'), film('Parry', 'Guard_Attack_Parry')]),
  ]],
  ['Dodges and rolls', '5', [
    row('Dodge', 'In the clip a forward left one goes straight forward, only the body is turned to the left. The others likewise.', ['FL', 'FR', 'L', 'R', 'BL', 'BR'].map((side) => film(`Dodge ${side}`.replace('FL', 'forward left').replace('FR', 'forward right').replace(/\b(BL|BR|L|R)$/, (s) => SIDES[s]), `Dodge_${side}`))),
    row('Roll', 'Back left and back right go straight back, over one shoulder or the other.', ['F', 'L', 'R', 'BL', 'BR'].map((side) => film(`Roll ${SIDES[side]}`, `Roll_${side}`))),
  ]],
  ['Hurt and dead', '1', [
    row('Light blow', 'By the side it comes from.', Object.entries({ F: 'the front', B: 'behind', L: 'the left', R: 'the right' }).map(([side, words]) => film(`Light blow from ${words}`, `Light_Hurt_${side}`))),
    row('Short jerks', '', [1, 2, 3, 4].map((n) => film(`Jerk ${n}`, `Hurt_Var_0${n}`))),
    row('Knocked down, from the front', 'Falls on the back, lies, gets up.', [...chain(film('Knocked onto the back', 'Hurt_Heavy_F'), film('Lying on the back', 'Hurt_Heavy_A_Loop'), film('Up from the back', 'Hurt-To-Idle_A')), whole('Onto the back, whole', 'Hurt_Heavy_F', 'Hurt_Heavy_A_Loop', 'Hurt-To-Idle_A')]),
    row('Death on the back', 'One who already lies.', [film('Death on the back', 'Die_02', { column: 2, from: 'Lying on the back' })]),
    row('Knocked down, from behind', 'Falls on the face, lies, gets up.', [...chain(film('Knocked onto the face', 'Hurt_Heavy_B'), film('Lying on the face', 'Hurt_Heavy_B_Loop'), film('Up from the face', 'Hurt-To-Idle_B')), whole('Onto the face, whole', 'Hurt_Heavy_B', 'Hurt_Heavy_B_Loop', 'Hurt-To-Idle_B')]),
    row('Death on the face', 'One who already lies.', [film('Death on the face', 'Die_03', { column: 2, from: 'Lying on the face' })]),
    row('Thrown into the air', 'Lands on the back, then as above.', [...chain(film('Thrown up', 'Hurt-In-Air'), film('Flying', 'Hurt-In-Air_Loop'), film('Hits the ground', 'Hurt-In-Air_End')), whole('Thrown, whole', 'Hurt-In-Air', 'Hurt-In-Air_Loop', 'Hurt-In-Air_End', 'Hurt-To-Idle_A')]),
    row('Death', 'On the feet. The other two are for one who already lies.', [film('Death', 'Die_01')]),
  ]],
  ['Everyday', '3', [
    row('Standing and running', '', [film('Standing', 'Idle'), film('Sprint', 'Run', { column: 1 }), film('Sprint, stop', 'Run_Stop', { column: 2, from: 'Sprint' })]),
    row('Sitting', '', [...chain(film('Sit down', 'Sit_Start'), film('Sitting', 'Sit_Loop'), film('Stand up', 'Sit_End')), whole('Sitting, whole', 'Sit_Start', 'Sit_Loop', 'Sit_End')]),
    row('Things to do', '', [film('Heal', 'Heal'), film('Buff', 'Buff'), film('Interaction', 'Interaction'), film('Pick up 1', 'PickUp_01'), film('Pick up 2', 'PickUp_02')]),
    row('Taking out and putting away', 'The first with the sword, the second with the shield.', [film('Hand behind the back 1', 'Equip_01'), film('Hand behind the back 2', 'Equip_02')]),
  ]],
  ['Walk on the left, jog on the right', '4', gaits('Walk', 'Jog', starts)],
  ['Behind the shield: walk on the left, jog on the right', '4', gaits('Guard_Walk', 'Guard_Jog', starts)],
  ['Jump', '6', [
    row('On the spot', 'Two ways to land. How high and how far it goes is up to the game.', [...chain(film('Jump', 'Jump_In-Place_Start'), film('Jump, falling', 'Jump_Loop'), film('Jump, landing', 'Jump_In-Place_Landing')), film('Jump, landing into a jog', 'Land-To-Jog', { column: 3, instead: true })]),
    ...Object.entries(GAIT_SIDES).map(([side, words]) => row(`On the move, ${words}`, '', [
      ...chain(film(`Jump ${words}`, `Jump_In-Move_Start_${side}`), film(`Jump ${words}, falling`, `Jump_In-Move_Loop_${side}`), film(`Jump ${words}, landing`, `Land_In-Move_${side}`)),
      film(`Jump ${words}, landing into a jog`, `Land-to-Jog_In-Move_${side}`, { column: 3, instead: true }),
    ])),
  ]],
];

const films = SECTIONS.flatMap(([, , rows]) => rows.flatMap(({ films }) => films));
const { run, stop, openStage, shoot, filmed } = await openBrowser({ images: join(ROOT, 'docs/images/library'), only: process.argv[2], minutes: 20 });
let seconds;
try {
  await openStage('/tools/map/library.ts');
  seconds = await run('stage.seconds()');
  const shown = new Set(films.flatMap(({ clips, victim }) => [...clips, victim]));
  const forgotten = Object.keys(seconds).filter((name) => !shown.has(name));
  if (forgotten.length) throw new Error(`Not on the canvas: ${forgotten.join(', ')}`);
  if (new Set(films.map(({ title }) => title)).size < films.length) throw new Error('Two films have the same name');
  for (const { title, clips, victim, whole } of films) await shoot(title, { clips, victim, loop: !whole && LOOP.test(clips[0]) }, 20);
  await filmed();
} catch (error) {
  console.error(error);
  await stop(1);
}

const [W, H, GAP, LABEL, CAPTION] = [400, 320, 60, 300, 130];
const ROW = H + CAPTION + 60;
const [LEFT, WIDE] = [LABEL + GAP, LABEL + 6 * (W + GAP)];
const titleOf = (clip) => films.find(({ clips, whole }) => !whole && clips[0] === clip).title;
const id = (key) => `clip-${hash(key)}`;
const nodes = [];
const edges = [];
const text = (key, x, y, width, height, lines, color) => nodes.push({ id: id(key), type: 'text', text: lines.filter(Boolean).join('\n'), x, y, width, height, ...(color && { color }) });

const count = Object.keys(seconds).length;
const used = Object.keys(seconds).filter((name) => IN_GAME[name]).length;
text('title', 0, -330, 1220, 240, ['# Clip library', `All ${count} clips of the pack "Simple Sword and Shield", as they came: at their own speed, on our hero. In the game some play faster or slower.`, '', 'The name in grey letters is the name of the clip in the pack: say it, or the title above the film, to have it in the game.']);
text('green', 1280, -330, 580, 110, ['### Green: already in the game', `${used} of ${count}. Below it stands what it is there.`], '4');
text('purple', 1920, -330, 580, 110, ['### Purple: the whole row in one go', 'How it looks when nobody stops it.'], '6');
text('arrow', 1280, -200, 1220, 110, ['### An arrow: one clip goes over into the other', 'Where two arrows leave one film, there is a choice.']);

let top = 0;
for (const [label, color, rows] of SECTIONS) {
  const tall = rows.length * ROW - 60;
  nodes.unshift({ id: id(`group ${label}`), type: 'group', label, x: -40, y: top - 40, width: WIDE + 80, height: tall + 80, color });
  rows.forEach(({ label: name, words, films }, r) => {
    const y = top + r * ROW;
    text(`row ${label} ${name}`, 0, y, LABEL, H, [`## ${name}`, words]);
    films.forEach(({ title, clips, victim, from, whole, column, instead }, i) => {
      const x = LEFT + (column ?? i) * (W + GAP);
      const uses = whole ? undefined : IN_GAME[clips[0]];
      const mark = whole ? '6' : uses && '4';
      nodes.push({ id: id(title), type: 'file', file: `images/library/${title}.webp`, x, y, width: W, height: H, ...(mark && { color: mark }) });
      const long = clips.reduce((sum, clip) => sum + seconds[clip], 0);
      text(`caption ${title}`, x, y + H + 10, W, CAPTION, whole ? [`**${title}**`, clips.map(titleOf).join(' → ')] : [`**${title}** · ${long.toFixed(1)} s`, `\`${[...clips, victim].filter(Boolean).join('` + `')}\``, uses ? `*${uses}*` : instead && 'Instead of the landing.'], mark);
      if (from) edges.push({ id: id(`${from} > ${title}`), fromNode: id(from), fromSide: 'right', toNode: id(title), toSide: 'left' });
    });
  });
  top += tall + 200;
}
writeCanvas(join(ROOT, 'docs/Clip library.canvas'), 'clip-', nodes, edges);
await stop(0);
