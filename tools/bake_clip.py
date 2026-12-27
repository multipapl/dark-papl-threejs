"""Copy an animation from an FBX made for the UE5 mannequin onto our copy of its skeleton, as an action."""
import bpy
from mathutils import Matrix

FPS = 60   # a fast swing turns the hand by 145 degrees in 1/30 s, half of its arc would be lost
MOVING = ('pelvis', 'weapon_l', 'weapon_r')   # the bones that also change their place, the others only turn

# How the pack "Simple Sword and Shield" holds things: the blade is -Y of weapon_r and cuts with -Z. In our weapons it is Z and -Y.
# The shield is on the forearm, its front is Z of shield_l and its top is -X.
HOLDS = {'weapon_r': ('weapon_r', 'socket_weapon', Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))),
         'weapon_l': ('shield_l', 'socket_shield', Matrix(((0, 0, -1, 0), (0, 1, 0, 0), (1, 0, 0, 0), (0, 0, 0, 1))))}

def holds(arm, clip):
    """For the bones that carry things: the bone of the clip to follow, and the way from it to ours through our socket."""
    if 'shield_l' not in clip.pose.bones: return {}
    bpy.context.view_layer.update(); result = {}
    for ours, (theirs, socket, turn) in HOLDS.items():
        socket = bpy.data.objects[socket].matrix_world
        held = (arm.matrix_world @ arm.pose.bones[ours].matrix).inverted() @ socket
        result[ours] = theirs, turn @ held.inverted()
    return result

def load(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    return next(o for o in new if o.type == 'ARMATURE'), [o for o in new if o.type == 'MESH']

def remove(arm):
    data = arm.data; bpy.data.objects.remove(arm); bpy.data.armatures.remove(data)

def bake(arm, name, path):
    """World rotations, plus the position of the pelvis and of the root."""
    scene = bpy.context.scene
    if not arm.animation_data: arm.animation_data_create()
    clip, extra = load(path)
    for o in extra: bpy.data.objects.remove(o)
    # Blender's importer turns Unreal's root bone into the armature object
    first, last = clip.animation_data.action.frame_range
    held = holds(arm, clip)
    old_fps = scene.render.fps / scene.render.fps_base
    action = bpy.data.actions.new(name); action.use_fake_user = True; arm.animation_data.action = action
    scene.frame_set(int(first)); start = clip.matrix_world.copy()
    start_yaw = start.to_quaternion(); before = {}   # the bones cannot be asked: they show the frame of the timeline
    for i in range(round(last - first) + 1):   # the frames that were recorded, a smooth curve fills the rest
        scene.frame_set(round(first) + i)
        t = 1 + i * FPS / old_fps
        r = arm.pose.bones['root']; r.rotation_mode = 'QUATERNION'
        w = Matrix.Translation(clip.matrix_world.translation - start.translation) @ (clip.matrix_world.to_quaternion() @ start_yaw.inverted()).to_matrix().to_4x4()
        at_root = w @ arm.data.bones['root'].matrix_local   # r.matrix cannot be read back: it is still the last evaluated one
        r.matrix = at_root
        if i and r.rotation_quaternion.dot(before['root']) < 0: r.rotation_quaternion.negate()
        before['root'] = r.rotation_quaternion.copy()
        r.keyframe_insert('location', frame=t); r.keyframe_insert('rotation_quaternion', frame=t)
        pose = {'root': at_root}
        shift = Matrix.Translation(-start.translation)
        for bone in arm.data.bones:
            n = bone.name
            if n == 'root' or '_twist_' in n: continue   # the helper bones follow the arm, see twist.py
            pb = arm.pose.bones[n]; pb.rotation_mode = 'QUATERNION'
            place = pose[bone.parent.name] @ bone.parent.matrix_local.inverted() @ bone.matrix_local
            if n in held:
                m = shift @ clip.matrix_world @ clip.pose.bones[held[n][0]].matrix
                goal = Matrix.Translation(m.translation) @ m.to_quaternion().to_matrix().to_4x4() @ held[n][1]
            elif n in clip.pose.bones:
                m = shift @ clip.matrix_world @ clip.pose.bones[n].matrix
                at = m.translation if n == 'pelvis' else place.translation
                goal = Matrix.Translation(at) @ m.to_quaternion().to_matrix().to_4x4()
            else: goal = place
            basis = place.inverted() @ goal; pose[n] = goal
            q = basis.to_quaternion()
            if i and q.dot(before[n][0]) < 0: q.negate()
            pb.rotation_quaternion = q; pb.keyframe_insert('rotation_quaternion', frame=t)
            if n in MOVING:
                if i and (basis.translation - before[n][1]).length > .5: raise SystemExit(f'{name}: the body jumps at frame {t}')
                pb.location = basis.translation; pb.keyframe_insert('location', frame=t)
            before[n] = q, basis.translation.copy()
    if old_fps != FPS:   # a key on every whole frame, whatever the recording had
        end = round(1 + (last - first) * FPS / old_fps)
        for curve in action.layers[0].strips[0].channelbags[0].fcurves: curve.bake(1, end, step=1, remove='ALL')
    print('CLIP', name, 'seconds', round((last - first) / old_fps, 2), 'root moves', round((clip.matrix_world.translation - start.translation).length, 2))
    source = clip.animation_data.action; remove(clip); bpy.data.actions.remove(source)
    scene.render.fps = FPS; scene.render.fps_base = 1
    return action
