"""Add one animation to the open clips.blend: `-- name file.FBX`. The clips that are already there are not touched."""
import bpy, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bake_clip import bake

name, path = sys.argv[sys.argv.index('--') + 1:]
if name in bpy.data.actions: raise SystemExit(f'{name} is already in the file. Rename or delete it there first')
arm = bpy.data.objects['Skeleton']; shown = arm.animation_data.action
bake(arm, name, path)
arm.animation_data.action = shown
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_mainfile()
