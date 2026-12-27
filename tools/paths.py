"""Where the weapon and the body are in the clips. The rules of the game move their hitboxes along these paths, so they see
the same as the player without any models. How far every walk and run really goes, so the feet of a new clip do not slide.
And where the root goes in every move, so the body goes exactly where the animation takes it."""
import bpy, cmath, json, math, os, re
from mathutils import Matrix, Vector
from marks import NEEDED, SWING

GAIT = re.compile(r'(walk|run|sprint|guard_walk|walk_2h|run_2h|sprint_2h)_(f|b|l|r|bl|br)$')
FORWARD = {'f': (0, -1), 'b': (0, 1), 'l': (1, 0), 'r': (-1, 0), 'bl': (1, 0), 'br': (-1, 0)}   # the body looks along -Y
ON_GROUND = .025   # metres above the lowest place of the foot

BODY_STEP = 3   # frames, a body is much slower than a blade
BLOCKING = re.compile(r'block$|guard_walk_|guard_hit_')   # the clips somebody behind a shield can be in
SHIELD = Vector((.036, -.098, .018))   # the middle of the shield's face from socket_shield, the face looks along X

def stride(feet, seconds, way):
    """Seconds and metres of one loop, pairs of steps in it, and the part of a pair when the left foot is highest. `feet`: places in every frame."""
    n = len(feet[0]); speeds = []
    for foot in feet:
        low = min(p.z for p in foot)
        for i, a in enumerate(foot):   # a foot on the ground goes back exactly as fast as the body goes forward
            b = foot[(i + 1) % n]
            if (a.z + b.z) / 2 < low + ON_GROUND: speeds.append(-((b.x - a.x) * way[0] + (b.y - a.y) * way[1]) * n / seconds)
    speeds.sort(); metres = speeds[len(speeds) // 2] * seconds
    lift = [a.z - b.z for a, b in zip(*feet)]
    wave = lambda k: sum(v * cmath.exp(-2j * math.pi * k * i / n) for i, v in enumerate(lift))
    pairs = max((1, 2), key=lambda k: abs(wave(k)))
    return {'seconds': round(seconds, 3), 'metres': round(metres, 3), 'pairs': pairs, 'left': round(-cmath.phase(wave(pairs)) / (2 * math.pi) % 1, 3)}

def write(folder):
    scene = bpy.context.scene; arm = bpy.data.objects['Skeleton']; socket = bpy.data.objects['socket_weapon']
    for o in bpy.data.objects:
        if o.type == 'MESH': o.hide_viewport = True   # bending the body would only cost time
    bones = arm.pose.bones; blades = {}; bodies = {}; strides = {}; roots = {}; shield = bpy.data.objects['socket_shield']
    # The game leaves out where the root bone goes, but not how it turns. It has Y up instead of Z.
    still = lambda: Matrix.Translation(-bones['root'].matrix.translation)
    for action in bpy.data.actions:
        if not action.slots: continue
        name = action.name; arm.animation_data.action = action; arm.animation_data.action_slot = action.slots[0]
        # The body: the middle between the feet, the pelvis and the base of the head, one after another.
        # Behind a shield also the middle of the shield and the way its face looks.
        bodies[name] = []
        for frame in range(1, round(action.frame_range[1]) + BODY_STEP, BODY_STEP):
            scene.frame_set(frame); m = still()
            feet = (bones['foot_l'].head + bones['foot_r'].head) / 2
            points = [m @ p for p in (feet, bones['pelvis'].head, bones['head'].head)]
            if BLOCKING.match(name):
                s = m @ arm.matrix_world.inverted() @ shield.matrix_world
                points += [s @ SHIELD, s.to_3x3().col[0].normalized()]
            bodies[name].append([round(v, 3) + 0 for x, y, z in points for v in (x, z, -y)])
        if gait := GAIT.match(name):
            end = round(action.frame_range[1]); feet = ([], [])
            for frame in range(1, end):   # the last frame is the first one again
                scene.frame_set(frame); m = still()
                for foot, side in zip(feet, 'lr'): foot.append(m @ bones[f'ball_{side}'].head)
            strides[name] = stride(feet, (end - 1) / 60, FORWARD[gait[2]])
        else:
            places = []   # of the root in every frame, from the first one, as x and z of the game
            for frame in range(1, round(action.frame_range[1]) + 1):
                scene.frame_set(frame); places.append(bones['root'].matrix.translation.copy())
            way = [(p - places[0]) for p in places]
            if max(math.hypot(p.x, p.y) for p in way) > .01: roots[name] = [[round(p.x, 4) + 0, round(-p.y, 4) + 0] for p in way]
        # The weapon: the place and the rotation of the hand in every frame between "hit" and "hit_end".
        if NEEDED.get(name) != SWING: continue
        frames = {m.name: m.frame for m in action.pose_markers}; blades[name] = []
        for frame in range(frames['hit'], frames['hit_end'] + 1):
            scene.frame_set(frame); m = still() @ arm.matrix_world.inverted() @ socket.matrix_world
            (x, y, z), q = m.translation, m.to_quaternion()
            blades[name].append([round(v, 4) for v in (x, z, -y, q.x, q.z, -q.y, q.w)])
    for file, paths in (('blade-paths.json', blades), ('body-paths.json', bodies), ('strides.json', strides), ('root-paths.json', roots)):
        with open(os.path.join(folder, file), 'w', encoding='utf-8', newline='\n') as out:
            out.write('{\n' + ',\n'.join(f'  {json.dumps(n)}: {json.dumps(paths[n], separators=(",", ":"))}' for n in sorted(paths)) + '\n}\n')
