"""Export an open character .blend for the game: `-- body out.glb` (mesh and skeleton) or `-- clips out.glb` (skeleton, sockets and animations)."""
import bpy, os, sys

kind, out = sys.argv[sys.argv.index('--') + 1:]
clips = kind == 'clips'
arm = bpy.data.objects['Skeleton']
arm.animation_data.action = None
for bone in arm.pose.bones: bone.matrix_basis.identity()   # or the last frame becomes the rest pose
if clips:   # the bodies and weapons are files of their own, here only the skeleton with its sockets
    for o in [o for o in bpy.data.objects if o.type == 'MESH']: bpy.data.objects.remove(o)
os.makedirs(os.path.dirname(out), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=out, export_animations=clips, export_animation_mode='ACTIONS', export_force_sampling=True,
    export_optimize_animation_size=True, export_optimize_animation_keep_anim_armature=True, export_def_bones=False, export_yup=True)
print('EXPORTED', out, os.path.getsize(out) // 1024, 'KB')
