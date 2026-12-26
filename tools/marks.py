"""The moments of a move (when the blade cuts, when a parry works) are pose markers of its action in clips.blend.
The action's "speed" says how fast the game plays it. The game takes both the picture and the rules from here."""
import json

FPS = 60
SWING = ('start', 'hit', 'hit_end', 'next', 'end')   # next: from here the following move may begin
DODGE = ('start', 'safe', 'safe_end', 'end')
NEEDED = {
    **{name + grip: SWING for name in ('light1', 'light2', 'strong', 'running', 'rolling') for grip in ('', '_2h')},
    'strong_video': SWING,   # the strong attack made from a generated video, on trial
    'roll': DODGE, 'step_back': DODGE,
    'parry': ('start', 'parry', 'parry_end', 'end'),
    'throw': ('start', 'use', 'end'), 'drink': ('start', 'use', 'end'),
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
        if not action.get('speed', 1) > 0: raise SystemExit(f'MARKS: "{name}" needs a speed above zero')
        result[name] = {'speed': round(action.get('speed', 1), 4), **{mark: round(frames[mark] / FPS, 4) for mark in needed}}
    return result

def write(actions, path):
    with open(path, 'w', encoding='utf-8', newline='\n') as file:
        file.write('{\n' + ',\n'.join(f'  {json.dumps(name)}: {json.dumps(marks)}' for name, marks in read(actions).items()) + '\n}\n')
