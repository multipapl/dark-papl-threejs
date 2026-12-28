// Runs in the browser, opened by make.mjs: plays the real moves on an empty stage and returns pictures and numbers.
import { ACESFilmicToneMapping, Box3, Color, DirectionalLight, GridHelper, HemisphereLight, Mesh, MeshStandardMaterial, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Scene, Vector3, WebGLRenderer } from 'three';
import { SOUNDS } from '../../src/audio.ts';
import { Body } from '../../src/characters/body.ts';
import { loadModels, type BodyId } from '../../src/characters/models.ts';
import { reach } from '../../src/combat/blade.ts';
import { Fighter, type Intent } from '../../src/combat/fighter.ts';
import { COMBAT, ENEMY, FIGHTERS, PARRY, PHYSICS, PROGRESS, SHARD, TONIC, type AttackName, type FighterKind } from '../../src/config.ts';
import { createPhysics } from '../../src/core/physics.ts';
import { separate } from '../../src/game.ts';
import { CONSUMABLES, WEAPON_IDS, WEAPONS, type WeaponId } from '../../src/items.ts';
import { createBeacon } from '../../src/world/beacon.ts';
import { loadLevel } from '../../src/world/blender-level.ts';
import { Environment } from '../../src/world/environment.ts';
import { addBox } from '../../src/world/level.ts';

export const [WIDTH, HEIGHT] = [400, 320];
const EVERY = 4; // a frame for every 4 steps: 15 a second
export const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
renderer.toneMapping = ACESFilmicToneMapping;
renderer.setSize(WIDTH, HEIGHT);
document.body.append(renderer.domElement);
// Nothing here works out the shadows and the light of the game (`Environment.render`), and materials that wait for them would stay empty.
const plain = () => {};
MeshStandardMaterial.prototype.onBeforeCompile = plain;
export const models = await loadModels();
export const picture = () => renderer.domElement.toDataURL('image/jpeg', 0.92);

const IDLE: Intent = { move: new Vector3() };
const AHEAD = new Vector3(0, 0, 1);

/** An empty floor with a grid of metres, and the sun, which has to follow what is filmed. */
export function createSet() {
  const scene = new Scene();
  scene.background = new Color(0x23272b);
  const floor = new Mesh(new PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: 0x3a3f44, roughness: 1 }));
  floor.receiveShadow = true;
  const grid = new GridHelper(80, 80, 0x59616a, 0x4c535a);
  grid.position.y = 0.005;
  const sun = new DirectionalLight(0xfff1dd, 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5 });
  scene.add(floor, grid, sun, sun.target, new HemisphereLight(0xcfe0ee, 0x3d3530, 2.2));
  return { scene, sun, floor, grid };
}

export function numbers() {
  const fighter = (weapon: WeaponId, attack: AttackName) => Object.assign(Object.create(Fighter.prototype), { weapon, attack, twoHanded: false, chained: false, readStats: () => FIGHTERS.player }) as Fighter;
  const weapons = WEAPON_IDS.map((id) => {
    const blow = (attack: AttackName) => {
      const { damage, windup, stamina, poise } = fighter(id, attack).timing;
      return { damage, windup, stamina, poise };
    };
    const { light, strong } = { light: blow('light1'), strong: blow('strong') };
    const { name, critical, moves } = WEAPONS[id];
    return { id, name, light, strong, charged: { ...strong, damage: strong.damage * COMBAT.chargeDamage, poise: strong.poise * COMBAT.chargeDamage }, time: WEAPONS[id].time, critical: light.damage * COMBAT.criticalDamage * critical, reach: reach(id), chain: moves.oneHand.light.length };
  });
  return { weapons, player: FIGHTERS.player, sentry: FIGHTERS.sentry, dummy: FIGHTERS.dummy, enemy: ENEMY, levels: PROGRESS, tonic: TONIC, shard: SHARD, consumables: CONSUMABLES, parry: PARRY, combat: COMBAT, sounds: SOUNDS };
}

export type Move =
  | 'series' | 'strong' | 'running' | 'rolling' // of a weapon
  | 'roll' | 'backstep' | 'block' | 'parry' | 'backstab' | 'drink' | 'throw' | 'rest' | 'death' // of everybody
  | 'turn'; // standing, seen from all sides
type Spec = { move: Move; weapon?: WeaponId; body?: BodyId; kind?: FighterKind };

export async function film({ move, weapon = 'sword', body = 'mannequin', kind = 'player' }: Spec): Promise<string[]> {
  const physics = await createPhysics();
  const { scene, sun, floor } = createSet();
  addBox(new Scene(), physics, [80, 1, 80], [0, -0.5, 0], floor.material as MeshStandardMaterial);

  const hero = new Fighter(physics, kind, [0, 0.02, 0]);
  Object.assign(hero, { weapon, supplies: { tonic: 4, shard: 4 }, activeItem: move === 'throw' ? 'shard' : 'tonic' });
  const cast = [{ fighter: hero, look: new Body(hero, models, body, physics) }];
  const paired = move === 'block' || move === 'parry' || move === 'backstab' || move === 'death';
  const other = paired ? new Fighter(physics, 'sentry', [0, 0.02, 1.4]) : undefined;
  if (other) {
    if (move !== 'backstab') other.reset([0, 0.02, move === 'death' ? 1.5 : 1.7], Math.PI);
    if (move === 'death') other.health = 1;
    cast.push({ fighter: other, look: new Body(other, models, 'hood', physics) });
  }
  for (const { fighter } of cast) scene.add(fighter.character.object);
  const fire = move === 'rest' ? createBeacon(scene, physics, [0, 0, 1.35]) : undefined;
  if (fire) await new Promise((done) => setTimeout(done, 1200)); // its textures
  physics.step();

  const camera = new PerspectiveCamera(32, WIDTH / HEIGHT, 0.1, 100);
  const from = move === 'rest' ? new Vector3(4.6, 1.7, -1.2) : move === 'death' ? new Vector3(7.5, 2.3, 1) : paired ? new Vector3(6.2, 2, 0.8) : kind === 'player' ? new Vector3(3.6, 1.8, 3.9) : new Vector3(3, 1.7, 4.2);
  const middle = new Vector3(0, 0, fire ? 0.7 : move === 'death' ? 2.2 : paired ? 1.3 : 0);
  const frames: string[] = [];
  let [presses, last, still] = [0, 9, 0];
  const swings = move === 'series' ? WEAPONS[weapon].moves.oneHand.light.length : 1;
  const START = 18;

  const play = (i: number): Intent => {
    const now = i - START;
    if (now < 0) return IDLE;
    const run: Intent = { move: AHEAD, sprint: move === 'running' };
    switch (move) {
      case 'series': {
        if (hero.state === 'attack' && hero.time < last) presses++;
        last = hero.state === 'attack' ? hero.time : 9;
        return presses < swings && (now === 0 || hero.attackPhase === 'recovery') ? { ...IDLE, action: 'light' } : IDLE;
      }
      case 'strong': return { ...IDLE, action: now === 0 ? 'strong' : undefined };
      case 'running': return now <= 45 ? { ...run, action: now === 45 ? 'light' : undefined } : IDLE;
      case 'rolling': return now === 0 ? { ...run, action: 'dodge' } : now === 25 ? { ...IDLE, action: 'light' } : IDLE;
      case 'roll': return now < 3 ? { ...run, action: now === 0 ? 'dodge' : undefined } : IDLE;
      case 'backstep': return { ...IDLE, action: now === 0 ? 'dodge' : undefined };
      case 'drink': case 'throw': return { ...IDLE, action: now === 0 ? 'use' : undefined };
      case 'block': return { ...IDLE, block: true };
      case 'parry': {
        const left = other!.state === 'attack' ? other!.timing.windup - other!.time : 9;
        if (left < 0.14 && presses === 0) return (presses = 1), { ...IDLE, action: 'parry' };
        if (other!.state === 'parried' && other!.time > 0.5) return { ...IDLE, action: 'light', prey: [other!] };
        const gap = other!.character.position.z - hero.character.position.z;
        return other!.state === 'parried' && gap > 1.3 ? { move: AHEAD.clone().multiplyScalar(0.5), face: AHEAD } : IDLE;
      }
      case 'backstab': return { ...IDLE, action: now === 0 ? 'light' : undefined, prey: [other!] };
      case 'death': return { ...IDLE, action: now === 0 ? 'strong' : undefined };
      default: return IDLE;
    }
  };
  const answer = (i: number): Intent => ({ ...IDLE, aimAt: hero, action: (move === 'block' || move === 'parry') && i === START ? 'light' : undefined });

  const longest = { rest: 300, turn: 18 + 24 * EVERY, death: 200 }[move as string] ?? 420;
  for (let i = 0; i < longest; i++) {
    hero.stamina = Math.max(hero.stamina, 60);
    if (move === 'rest' && i === START) hero.sit(new Vector3(0, 0, 1.35));
    if (move === 'rest' && i === 210) hero.standUp();
    hero.step(PHYSICS.step, play(i));
    if (other) {
      other.step(PHYSICS.step, answer(i));
      hero.tryHit(other);
      other.tryHit(hero);
      separate([hero, other]);
    }
    physics.step();
    for (const { fighter, look } of cast) {
      fighter.corpse?.step(PHYSICS.step, []);
      fighter.character.render(1);
      fighter.corpse?.render(1);
      look.update(PHYSICS.step);
    }
    fire?.update(PHYSICS.step);
    // The stage goes along with the one who moves, the grid shows how far.
    const focus = middle.clone().add(paired || fire ? new Vector3() : hero.character.position).setY(0.95);
    camera.position.copy(focus).add(from).setY(from.y);
    if (move === 'turn') camera.position.copy(focus).add(new Vector3(0, 0.35, 3.9).applyAxisAngle(new Vector3(0, 1, 0), ((i - START) / (24 * EVERY)) * Math.PI * 2));
    camera.lookAt(focus);
    sun.target.position.copy(focus);
    sun.position.copy(focus).add(new Vector3(3, 6, 2));
    if (i % EVERY === 0 && i >= START - (move === 'turn' ? 0 : 6)) { // before that the body still comes out of its rest pose
      renderer.render(scene, camera);
      frames.push(picture());
    }
    still = i > START + (move === 'running' ? 60 : 20) && cast.every(({ fighter }) => fighter.state === 'free' && !fighter.tail) ? still + 1 : 0;
    if (still > 12 && move !== 'turn' && move !== 'rest') break;
  }
  return frames;
}

/** The whole level from above and aside. */
export async function overview(): Promise<string> {
  const physics = await createPhysics();
  const scene = new Scene();
  new Environment(scene, renderer);
  await loadLevel('bell-foundry', scene, physics);
  await new Promise((done) => setTimeout(done, 1500));
  scene.fog = null;
  scene.add(new HemisphereLight(0xffffff, 0x888888, 1.5));
  const box = new Box3();
  scene.traverse((part) => {
    if (/^far/.test(part.name)) part.visible = false; // the cliffs around
    else if ((part as Mesh).isMesh) {
      ((part as Mesh).material as MeshStandardMaterial).onBeforeCompile = plain;
      const own = new Box3().setFromObject(part);
      if (own.getSize(new Vector3()).length() < 120) box.union(own); // not the sky
    }
  });
  const [middle, size] = [box.getCenter(new Vector3()), box.getSize(new Vector3())];
  const half = Math.max(size.x, size.z) * 0.55;
  const camera = new OrthographicCamera(-half * 1.5, half * 1.5, half, -half, 0.1, 1000);
  camera.position.copy(middle).add(new Vector3(1, 1.15, -1).setLength(200));
  camera.lookAt(middle);
  renderer.setSize(1500, 1000);
  renderer.toneMappingExposure = 0.4;
  renderer.render(scene, camera);
  return picture();
}
