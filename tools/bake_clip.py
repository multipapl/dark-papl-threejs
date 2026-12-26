"""Copy an animation from an FBX made for the UE5 mannequin onto our copy of its skeleton, as an action at 30 fps."""
import bpy
from mathutils import Matrix

MOVING = ('pelvis', 'weapon_l', 'weapon_r')   # the bones that also change their place, the others only turn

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
    old_fps = scene.render.fps / scene.render.fps_base
    action = bpy.data.actions.new(name); action.use_fake_user = True; arm.animation_data.action = action
    scene.frame_set(int(first)); start = clip.matrix_world.copy()
    count = round((last - first) / old_fps * 30); start_yaw = start.to_quaternion()
    for i in range(count + 1):
        f = first + (last - first) * i / count
        scene.frame_set(int(f), subframe=f - int(f))
        t = 1 + i
        r = arm.pose.bones['root']; r.rotation_mode = 'QUATERNION'
        w = Matrix.Translation(clip.matrix_world.translation - start.translation) @ (clip.matrix_world.to_quaternion() @ start_yaw.inverted()).to_matrix().to_4x4()
        at_root = w @ arm.data.bones['root'].matrix_local   # r.matrix cannot be read back: it is still the last evaluated one
        r.matrix = at_root
        r.keyframe_insert('location', frame=t); r.keyframe_insert('rotation_quaternion', frame=t)
        pose = {'root': at_root}
        shift = Matrix.Translation(-start.translation)
        for bone in arm.data.bones:
            n = bone.name
            if n == 'root' or '_twist_' in n: continue   # the helper bones follow the arm, see twist.py
            pb = arm.pose.bones[n]; pb.rotation_mode = 'QUATERNION'
            place = pose[bone.parent.name] @ bone.parent.matrix_local.inverted() @ bone.matrix_local
            if n in clip.pose.bones:
                m = shift @ clip.matrix_world @ clip.pose.bones[n].matrix
                at = m.translation if n == 'pelvis' else place.translation
                goal = Matrix.Translation(at) @ m.to_quaternion().to_matrix().to_4x4()
            else: goal = place
            basis = place.inverted() @ goal; pose[n] = goal
            q = basis.to_quaternion()
            if i and q.dot(pb.rotation_quaternion) < 0: q.negate()
            pb.rotation_quaternion = q; pb.keyframe_insert('rotation_quaternion', frame=t)
            if n in MOVING:
                if i and (basis.translation - pb.location).length > .5: raise SystemExit(f'{name}: the body jumps at frame {t}')
                pb.location = basis.translation; pb.keyframe_insert('location', frame=t)
    print('CLIP', name, 'seconds', round((last - first) / old_fps, 2), 'root moves', round((clip.matrix_world.translation - start.translation).length, 2))
    source = clip.animation_data.action; remove(clip); bpy.data.actions.remove(source)
    scene.render.fps = 30; scene.render.fps_base = 1
    return action
