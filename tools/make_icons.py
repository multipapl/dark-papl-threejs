"""Render the HUD icons into public/assets/ui: sh tools/make-icons.sh

Weapons and the shield are their real models, appended from their .blend files, which are never saved. The flask,
the shard and the motes sign are made here. One camera direction and one light for all.
"""
import bpy, bmesh, math, os, sys
from mathutils import Matrix, Vector

project = sys.argv[sys.argv.index('--') + 1]
OUT = f'{project}/public/assets/ui'
SIZE = 256

def material(colour, roughness, metallic=0.0, glow=0.0):
    m = bpy.data.materials.new('m'); m.use_nodes = True; s = m.node_tree.nodes['Principled BSDF']
    s.inputs['Base Color'].default_value = (*colour, 1); s.inputs['Roughness'].default_value = roughness
    s.inputs['Metallic'].default_value = metallic
    s.inputs['Emission Color'].default_value = (*colour, 1); s.inputs['Emission Strength'].default_value = glow
    return m

def worn(m, scale=60):
    """Darker blotches, so a thing made here does not look like new plastic."""
    nodes, links = m.node_tree.nodes, m.node_tree.links; s = nodes['Principled BSDF']
    noise = nodes.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value = scale; noise.inputs['Detail'].default_value = 8
    ramp = nodes.new('ShaderNodeValToRGB'); colour = s.inputs['Base Color'].default_value[:3]
    for stop, position, part in zip(ramp.color_ramp.elements, (.38, .62), (.35, 1.25)):
        stop.position = position; stop.color = (*(c * part for c in colour), 1)
    links.new(noise.outputs['Fac'], ramp.inputs['Fac']); links.new(ramp.outputs['Color'], s.inputs['Base Color'])
    return m

def mesh(name, bm, mat, smooth=True):
    data = bpy.data.meshes.new(name); bm.to_mesh(data); bm.free(); data.materials.append(mat)
    for f in data.polygons: f.use_smooth = smooth
    o = bpy.data.objects.new(name, data); bpy.context.scene.collection.objects.link(o)
    return o

def lathe(name, profile, mat, sides=32):
    """A solid of revolution around Z from (radius, height) pairs."""
    bm = bmesh.new()
    rows = [[bm.verts.new((r * math.cos(a), r * math.sin(a), z)) for a in (k * 2 * math.pi / sides for k in range(sides))] for r, z in profile]
    for a, b in zip(rows, rows[1:]):
        for k in range(sides): bm.faces.new((a[k], a[(k + 1) % sides], b[(k + 1) % sides], b[k]))
    bm.faces.new(rows[0][::-1]); bm.faces.new(rows[-1])
    return mesh(name, bm, mat)

def tonic():
    """A small worn flask: dull dark red clay, iron bands, a cork."""
    iron = worn(material((.17, .145, .11), .5, 1))
    return [
        lathe('body', [(.028, 0), (.046, .008), (.052, .045), (.046, .078), (.018, .100), (.016, .128), (.022, .132), (.021, .138)], worn(material((.17, .028, .018), .48))),
        lathe('band', [(.0525, .034), (.0545, .037), (.0545, .050), (.0525, .053)], iron),
        lathe('neck', [(.0185, .104), (.0195, .106), (.0195, .115), (.0185, .117)], iron),
        lathe('cork', [(.013, .136), (.017, .162), (.015, .165)], worn(material((.19, .11, .055), .9), 200)),
    ]

def shard():
    """The same long octahedron that flies in the game (src/combat/projectiles.ts)."""
    bm = bmesh.new()
    points = [bm.verts.new(p) for p in ((.07, 0, 0), (-.07, 0, 0), (0, .07, 0), (0, -.07, 0), (0, 0, .245), (0, 0, -.245))]
    for x in (0, 1):
        for y in (2, 3):
            for z in (4, 5): bm.faces.new((points[x], points[y], points[z]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = mesh('shard', bm, worn(material((.42, .46, .52), .3, .9), 3), smooth=False)
    o.data.transform(Matrix.Rotation(math.radians(35), 4, 'Z'))   # or one edge splits it in half
    return [o]

def motes():
    """The ring of light that a remnant is, seen from the front."""
    bpy.ops.mesh.primitive_torus_add(major_radius=.38, minor_radius=.07, major_segments=64, rotation=(0, math.pi / 2, 0))
    ring = bpy.context.object; ring.data.materials.append(material((.55, .2, .04), .5, 0, 1.0))
    bpy.ops.mesh.primitive_uv_sphere_add(radius=.11)
    core = bpy.context.object; core.data.materials.append(material((.8, .38, .1), .5, 0, 1.0))
    return [ring, core]

def weapon(name):
    with bpy.data.libraries.load(f'{project}/assets-src/weapons/{name}/{name}.blend') as (source, target):
        target.objects = source.objects
    found = []
    for o in target.objects:
        if o and o.type == 'MESH':
            bpy.context.scene.collection.objects.link(o); found.append(o)
    return found

def sun(rotation, strength, colour):
    light = bpy.data.lights.new('sun', 'SUN'); light.energy = strength; light.color = colour; light.angle = math.radians(20)
    o = bpy.data.objects.new('sun', light); bpy.context.scene.collection.objects.link(o)
    o.rotation_euler = Vector(rotation).normalized().to_track_quat('Z', 'Y').to_euler()

# A long weapon is a thin stick in a small place, so it has a second picture there: the end that tells it apart, the
# rest running out of the frame. Metres along the weapon, from its top (positive) or from its bottom (negative).
CLOSE = {'sword': -.45, 'axe': .3, 'glaive': .84}

def render(name, make, tilt, part=0):
    """With `part` the camera frames only that end, into <name>-small."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    objects = make()
    bpy.context.view_layer.update()
    heights = [(o.matrix_world @ v.co).z for o in objects for v in o.data.vertices]
    bottom, top = min(heights), max(heights)
    framed = [o.matrix_world @ v.co for o in objects for v in o.data.vertices]
    if part: framed = [p for p in framed if (p.z >= top - part if part > 0 else p.z <= bottom - part)]
    # The camera looks along -X, so a turn around X is a turn in the picture: the point goes up and to the right.
    turn = Matrix.Rotation(math.radians(-tilt), 4, 'X')
    for o in objects:
        world = o.matrix_world.copy(); o.parent = None; o.matrix_world = turn @ world
    bpy.context.view_layer.update()
    points = [turn @ p for p in framed]
    low = Vector([min(p[i] for p in points) for i in range(3)]); high = Vector([max(p[i] for p in points) for i in range(3)])
    centre = (low + high) / 2
    camera = bpy.data.cameras.new('camera'); camera.type = 'ORTHO'; camera.ortho_scale = max(high.y - low.y, high.z - low.z) * 1.04
    o = bpy.data.objects.new('camera', camera); scene.collection.objects.link(o); scene.camera = o
    o.location = (high.x + 5, centre.y, centre.z); o.rotation_euler = (math.pi / 2, 0, math.pi / 2)
    sun((.7, -.6, .65), 4.0, (1, .95, .86))    # key: from the upper left
    sun((.6, .8, -.1), 1.2, (.7, .8, 1))       # cold fill
    sun((-.5, .3, .8), 6.0 if part else 3.0, (1, .9, .75))      # rim, so dark wood stands out on a dark slot
    scene.world = bpy.data.worlds.new('world'); scene.world.use_nodes = True
    back = scene.world.node_tree.nodes['Background']; back.inputs['Color'].default_value = (.5, .48, .45, 1); back.inputs['Strength'].default_value = .8
    scene.render.engine = 'CYCLES'; scene.cycles.samples = 48
    preferences = bpy.context.preferences.addons['cycles'].preferences
    preferences.compute_device_type = 'OPTIX'; preferences.get_devices(); scene.cycles.device = 'GPU'
    scene.render.film_transparent = True
    scene.view_settings.view_transform = 'Standard'
    scene.render.resolution_x = scene.render.resolution_y = SIZE
    scene.render.image_settings.file_format = 'WEBP'; scene.render.image_settings.color_mode = 'RGBA'; scene.render.image_settings.quality = 92
    scene.render.filepath = f'{OUT}/{name}{"-small" if part else ""}.webp'
    bpy.ops.render.render(write_still=True)
    print('ICON', name)

os.makedirs(OUT, exist_ok=True)
for name in ('sword', 'axe', 'glaive', 'maul', 'thorn'):
    render(name, lambda: weapon(name), 45)
for name, part in CLOSE.items():
    render(name, lambda: weapon(name), 45, part)
render('shield', lambda: weapon('shield'), 0)
render('tonic', tonic, 20)
render('shard', shard, 45)
render('motes', motes, 0)
