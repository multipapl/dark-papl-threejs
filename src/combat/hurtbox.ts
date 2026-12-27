import { Line3, Vector3, type Matrix4 } from 'three';
import data from '../body-paths.json' with { type: 'json' };
import { choosePose, type Sample } from '../characters/moves.ts';
import type { Fighter } from './fighter.ts';

// Written by Blender: in every clip, 20 times a second, the middle between the feet, the pelvis and the base of the head.
const PATHS: Record<string, number[][]> = data;
const PATH_RATE = 20;
const FIRST = 1 / 60; // clips begin at frame 1

// Clips of somebody behind a shield also have its middle and the way its face looks.
type Points = [feet: Vector3, pelvis: Vector3, head: Vector3, shield: Vector3, normal: Vector3];
const points = (): Points => [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const other = new Vector3();

function mix(samples: Sample[]): Points {
  const result = points();
  for (const sample of samples) {
    if (sample.weight <= 0) continue;
    const path = PATHS[sample.clip];
    const last = path.length - 1;
    const wanted = 'at' in sample ? (sample.at - FIRST) * PATH_RATE : (sample.loop % 1) * last;
    const frame = Math.min(Math.max(wanted, 0), last);
    const [a, b] = [path[Math.floor(frame)], path[Math.ceil(frame)]];
    result.forEach((point, i) => {
      if (i * 3 >= a.length) return;
      point.addScaledVector(other.fromArray(a, i * 3), sample.weight * (1 - (frame % 1)));
      point.addScaledVector(other.fromArray(b, i * 3), sample.weight * (frame % 1));
    });
  }
  return result;
}

/** What can be hit: a capsule along the legs and one along the back. They follow the pose the way `Body` shows it. */
export class Hurtbox {
  readonly lines = [new Line3(), new Line3()]; // in the world
  shield?: { at: Vector3; normal: Vector3 }; // in the world, only while it is raised
  private now = points();
  private from = points();
  private key = '';
  private lastTime = 0;
  private sinceCut = Infinity;

  /** `dt` of Infinity takes the pose at once. */
  update(fighter: Fighter, dt: number, place: Matrix4): void {
    const pose = choosePose(fighter, 0, 0); // shortcut: legs and breath stand still, they hardly move the body
    if (pose.key !== this.key || (fighter.state !== 'free' && fighter.time < this.lastTime)) {
      this.from = this.now;
      this.key = pose.key;
      this.sinceCut = 0;
    }
    this.lastTime = fighter.time;
    this.sinceCut += dt;

    const [feet, pelvis] = mix(pose.lower);
    const [, waist, top, shield, normal] = mix(pose.upper);
    // Not blended with the pose before: a shield is up in a tenth of a second.
    this.shield = fighter.blocking ? { at: shield.applyMatrix4(place), normal: normal.transformDirection(place) } : undefined;
    const t = Math.min(this.sinceCut / pose.fade, 1);
    this.now = [feet, pelvis, top.sub(waist).add(pelvis), new Vector3(), new Vector3()];
    this.now.forEach((point, i) => point.lerp(this.from[i], 1 - t * t * (3 - 2 * t)));

    const [a, b, c] = this.now;
    this.lines[0].set(a, b).applyMatrix4(place);
    this.lines[1].set(b, c).applyMatrix4(place);
  }
}
