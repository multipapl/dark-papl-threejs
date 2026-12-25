import { CONTROLS } from '../config.ts';
import type { FollowCamera } from '../core/follow-camera.ts';
import type { Input } from '../core/input.ts';
import type { Action, Fighter, Intent } from './fighter.ts';

function chooseAction(input: Input): Action | undefined {
  if (input.pressed('dodge')) return 'dodge';
  // The shared gamepad button can only dodge on release: until then it may still become a sprint.
  if (input.released('dodgeOrSprint') && input.heldFor('dodgeOrSprint') < CONTROLS.tapTime) return 'dodge';
  if (input.pressed('light')) return 'light';
  if (input.pressed('strong')) return 'strong';
  if (input.pressed('parry')) return 'parry';
  if (input.pressed('item')) return 'tonic';
  return undefined;
}

/** Turns the player's input into an intent. */
export function readPlayer(input: Input, view: FollowCamera, player: Fighter, target?: Fighter): Intent {
  const stick = input.move();
  return {
    move: view.toWorld(stick.x, stick.y),
    face: target?.character.position.clone().sub(player.character.position).setY(0),
    sprint: input.isHeld('sprint') || (input.isHeld('dodgeOrSprint') && input.heldFor('dodgeOrSprint') >= CONTROLS.tapTime),
    block: input.isHeld('block'),
    charge: input.isHeld('strong'),
    action: chooseAction(input),
  };
}
