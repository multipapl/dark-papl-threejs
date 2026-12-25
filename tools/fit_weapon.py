"""Bring Tripo weapons to their real size and put the origin where the hand holds them. Run by build-weapons.sh.

In the game (Y up) a weapon points along +Y and its cutting edge looks along +Z. The front of a shield looks along +X.
"""
import bpy, math, os, sys
from mathutils import Matrix, Vector

project, *weapons = sys.argv[sys.argv.index('--') + 1:]
for text in weapons:
    name, height, grip, turn = text.split(':')
    folder = f'{project}/assets-src/weapons/{name}'; out = f'{project}/public/assets/weapons/{name}.glb'
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=f'{folder}/raw/{name}.fbx')
    mesh, = [o for o in bpy.data.objects if o.type == 'MESH']
    world = mesh.matrix_world.copy(); mesh.parent = None
    for o in list(bpy.data.objects):
        if o != mesh: bpy.data.objects.remove(o)
    mesh.data.transform(world); mesh.matrix_world = Matrix.Identity(4)
    zs = [v.co.z for v in mesh.data.vertices]; low, size = min(zs), max(zs) - min(zs)
    for reach in (.1, .2, .4):   # a plain shaft has no vertices in the middle
        near = [v.co for v in mesh.data.vertices if abs((v.co.z - low) / size - float(grip)) < reach]
        if near: break
    hold = sum(near, Vector()) / len(near); hold.z = low + size * float(grip)
    if name == 'shield': hold.x = min(v.co.x for v in mesh.data.vertices)   # behind it
    mesh.data.transform(Matrix.Rotation(math.radians(float(turn)), 4, 'Z') @ Matrix.Scale(float(height) / size, 4) @ Matrix.Translation(-hold))
    if mesh.data.has_custom_normals:
        bpy.context.view_layer.objects.active = mesh; bpy.ops.mesh.customdata_custom_splitnormals_clear()
    for f in mesh.data.polygons: f.use_smooth = False
    mesh.name = mesh.data.name = name
    scene = bpy.context.scene; scene.render.engine = 'CYCLES'; scene.cycles.device = 'GPU'
    scene.unit_settings.system = 'METRIC'; scene.unit_settings.length_unit = 'CENTIMETERS'; scene.unit_settings.scale_length = 1
    bpy.ops.file.pack_all(); bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=f'{folder}/{name}.blend')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=out, export_animations=False)
    print('WEAPON', name, [round(x, 2) for x in mesh.dimensions], os.path.getsize(out) // 1024, 'KB')
