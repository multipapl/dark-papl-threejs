"""Bring Tripo weapons to their real size and put the origin where the hand holds them. Run by build-weapons.sh.
A weapon that has its .blend already is left alone.

In the game (Y up) a weapon points along +Y and its cutting edge looks along +Z. The front of a shield looks along +X.
"""
import bpy, math, os, sys
from mathutils import Matrix, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from export_weapon import export

project, *weapons = sys.argv[sys.argv.index('--') + 1:]
for text in weapons:
    name, height, grip, turn = text.split(':')
    folder = f'{project}/assets-src/weapons/{name}'
    if os.path.exists(f'{folder}/{name}.blend'): print('SKIPPED', name, 'has a .blend already, it is edited by hand'); continue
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
    if name != 'shield':   # a first guess, from the hand to the tip
        for end, part in (('start', 0), ('end', .95)):
            o = bpy.data.objects.new(f'hitbox_{end}', None); scene.collection.objects.link(o)
            o.empty_display_type = 'SPHERE'; o.empty_display_size = .05; o.lock_scale = (True,) * 3
            o.location.z = max(v.co.z for v in mesh.data.vertices) * part
    bpy.ops.file.pack_all(); bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=f'{folder}/{name}.blend')
    export(project)
