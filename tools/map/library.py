"""Every clip of the bought pack on our skeleton, in one file for the picture library: `clips.blend -- out.glb`. Nothing is saved into the .blend."""
import bpy, glob, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from bake_clip import bake, FPS

out = sys.argv[sys.argv.index('--') + 1]
raw = os.path.join(os.path.dirname(bpy.data.filepath), 'raw/simple-sword-shield')
arm = bpy.data.objects['Skeleton']
arm.animation_data.action = None
for bone in arm.pose.bones: bone.matrix_basis.identity()   # how things are held is measured in this pose
for action in list(bpy.data.actions): bpy.data.actions.remove(action)
for o in [o for o in bpy.data.objects if o.type == 'MESH']: bpy.data.objects.remove(o)
for path in sorted(glob.glob(f'{raw}/*/**/SSH_*.fbx', recursive=True)):
    bake(arm, os.path.basename(path)[len('SSH_'):-len('_v001.fbx')], path)
arm.animation_data.action = None
for bone in arm.pose.bones: bone.matrix_basis.identity()
bpy.context.scene.render.fps = FPS; bpy.context.scene.render.fps_base = 1
bpy.ops.export_scene.gltf(
    filepath=out, export_animations=True, export_animation_mode='ACTIONS', export_force_sampling=True,
    export_optimize_animation_size=True, export_optimize_animation_keep_anim_armature=True, export_def_bones=False, export_yup=True)
print('EXPORTED', len(bpy.data.actions), 'clips', os.path.getsize(out) // 2**20, 'MB')
