"""The moments of a move (when the blade cuts, when a parry works) are pose markers of its action in clips.blend.
The action's "speed" says how fast the game plays it. The game takes both the picture and the rules from here."""
import json

FPS = 60
SWING = ('start', 'hit', 'hit_end', 'next', 'end')   # next: from here the following move may begin
# A swing may also have `chain`, where it is entered out of a blow or a roll (before `hit`), and `move`, from where a held
# stick walks out of it (after `hit_end`).
DODGE = ('start', 'safe', 'safe_end', 'move', 'end')   # move: from here a held stick takes the body into its walk or run
PARRY = ('start', 'parry', 'parry_end', 'end')
REACT = ('start', 'end')   # the length of a blow on a shield, for the one behind it and for the one whose swing bounces
# The swings that bounce off a shield, each has a recoil of its own: `<name>_recoil`.
BOUNCE = ('attack_a1', 'attack_a2', 'attack_b1', 'attack_b2', 'attack_b3a', 'attack_thrust', 'attack_d1', 'attack_d2',
          'attack_run_thrust', 'running', 'attack_a3', 'light1_2h', 'light2_2h', 'rolling_2h', 'running_2h')
NEEDED = {
    **{name: SWING for name in BOUNCE}, 'attack_stab': SWING, 'attack_slam': SWING, 'strong_2h': SWING,
    **{name + '_recoil': REACT for name in BOUNCE}, 'guard_hit_light': REACT, 'guard_hit_heavy': REACT,
    'dodge_roll': DODGE, 'dodge_back': DODGE,
    'guard_parry': PARRY, 'parry': PARRY,   # with a shield and with both hands on the weapon
    'throw': ('start', 'use', 'end'), 'drink': ('start', 'use', 'end'),
    # The paired blow: the attacker's marks time both sides. stab: the blade goes in; release: the victim is let go.
    'execute': ('start', 'stab', 'release', 'end'), 'executed_front': REACT, 'executed_back': REACT,
    'rise_from_back': REACT, 'rise_from_face': REACT,
    # The one after a parry has two blows. cut: the first one, which throws the victim down.
    'riposte': ('start', 'cut', 'stab', 'release', 'end'), 'riposted': REACT, 'rise_from_side': REACT,
    'sit_down': REACT, 'stand_up': ('start', 'move', 'end'),   # move: from here a held stick walks out of getting up
}

def read(actions):
    """Every move with its moments in seconds of the clip. Stops with a clear message if something is wrong."""
    result = {}
    for name, needed in NEEDED.items():
        action = actions.get(name)
        if not action: raise SystemExit(f'MARKS: there is no clip "{name}"')
        frames = {m.name: m.frame for m in action.pose_markers}
        for mark in needed:
            if mark not in frames: raise SystemExit(f'MARKS: "{name}" has no marker "{mark}"')
        order = [frames[mark] for mark in needed]
        if any(a >= b for a, b in zip(order, order[1:])): raise SystemExit(f'MARKS: "{name}" needs this order: {", ".join(needed)}')
        if order[0] < 1 or order[-1] > action.frame_range[1]: raise SystemExit(f'MARKS: "{name}" has markers outside of the animation')
        if needed == SWING:
            if 'chain' in frames and not order[0] <= frames['chain'] < order[1]: raise SystemExit(f'MARKS: "{name}" needs "chain" between start and hit')
            if 'move' in frames and not order[2] < frames['move'] <= order[-1]: raise SystemExit(f'MARKS: "{name}" needs "move" between hit_end and end')
            needed += tuple(mark for mark in ('chain', 'move') if mark in frames)
        if not action.get('speed', 1) > 0: raise SystemExit(f'MARKS: "{name}" needs a speed above zero')
        result[name] = {'speed': round(action.get('speed', 1), 4), **{mark: round(frames[mark] / FPS, 4) for mark in needed}}
    return result

def write(actions, path):
    with open(path, 'w', encoding='utf-8', newline='\n') as file:
        file.write('{\n' + ',\n'.join(f'  {json.dumps(name)}: {json.dumps(marks)}' for name, marks in read(actions).items()) + '\n}\n')
