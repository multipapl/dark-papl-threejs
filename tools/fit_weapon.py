"""Bring Tripo weapons to their real size and put the origin where the hand holds them. Run by build-weapons.sh.
A weapon that has its .blend already is left alone.

In the game (Y up) a weapon points along +Y and its cutting edge looks along +Z. The front of a shield looks along +X.
Generated models are heavy and too thick, so this also thins them down and joins their PBR textures into one material.
"""
import bpy, math, os, sys
from mathutils import Matrix, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from export_weapon import export

TRIANGLES = 8000
# Metres from the hand, along the weapon. A blade is made this much thinner between the two heights and above them;
# a shaft is made as thin as a hand can hold, and what sticks out of it further than its radius keeps its size.
BLADES = {'sword': (.12, .2, .45)}
SHAFTS = {'sword': (.021, .8, .07), 'axe': (.027, .7, 9)}   # radius before, what is left of it, up to where

def slim(co, name):
    if name in BLADES:
        low, high, thin = BLADES[name]; part = min(max((co.z - low) / (high - low), 0), 1)
        co.x *= 1 + (thin - 1) * part
    if name in SHAFTS and co.z < SHAFTS[name][2]:
        radius, thin, _ = SHAFTS[name]
        for axis in (0, 1):
            out = max(abs(co[axis]) - radius, 0); co[axis] = math.copysign(min(abs(co[axis]), radius) * thin + out, co[axis])

def material(mesh, name):
    """One clean material from the textures Tripo gives. The FBX importer connects only some of them."""
    images = {i.name.split('.')[0].rsplit('_', 1)[-1]: i for i in bpy.data.images}
    if 'metallic' not in images: return
    new = bpy.data.materials.new(name); new.use_nodes = True; nodes, links = new.node_tree.nodes, new.node_tree.links
    surface = nodes['Principled BSDF']; mesh.data.materials.clear(); mesh.data.materials.append(new)
    for kind, socket in (('basecolor', 'Base Color'), ('metallic', 'Metallic'), ('roughness', 'Roughness'), ('normal', 'Normal')):
        node = nodes.new('ShaderNodeTexImage'); node.image = images[kind]; out = node.outputs['Color']
        if kind != 'basecolor': node.image.colorspace_settings.name = 'Non-Color'
        if kind == 'normal':
            bump = nodes.new('ShaderNodeNormalMap'); links.new(out, bump.inputs['Color']); out = bump.outputs['Normal']
        links.new(out, surface.inputs[socket])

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
    mesh.data.transform(Matrix.Rotation(math.radians(float(turn)), 4, 'Z') @ Matrix.Scale(float(height) / size, 4) @ Matrix.Translation(-hold))
    if name == 'shield':   # the bar behind it runs along the fist, and the fist is a bit further than the wrist
        rim = sorted(v.co.x for v in mesh.data.vertices if v.co.yz.length > float(height) * .4)
        mesh.data.transform(Matrix.Translation((-.015 - rim[len(rim) // 50], -.098, .017)) @ Matrix.Rotation(math.pi / 2, 4, 'X'))
    if mesh.data.has_custom_normals:
        bpy.context.view_layer.objects.active = mesh; bpy.ops.mesh.customdata_custom_splitnormals_clear()
    if len(mesh.data.polygons) > TRIANGLES:
        few = mesh.modifiers.new('few', 'DECIMATE'); few.ratio = TRIANGLES / len(mesh.data.polygons)
        bpy.context.view_layer.objects.active = mesh; bpy.ops.object.modifier_apply(modifier='few')
    for v in mesh.data.vertices: slim(v.co, name)
    material(mesh, name)
    for f in mesh.data.polygons: f.use_smooth = True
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
