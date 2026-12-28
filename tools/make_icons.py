"""Step 1 of the icons, see make-icons.sh: every item posed like a product photograph, into assets-src/ui/icons/pose.

Weapons and the shield are their real models, appended from their .blend files, which are never saved. The flask and the
shard are made here. These renders only give shape, pose and light: the pictures of the game are painted over them.
"""
import bpy, bmesh, math, os, sys
from mathutils import Matrix, Vector

project = sys.argv[sys.argv.index('--') + 1]
OUT = f'{project}/assets-src/ui/icons/pose'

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

def weapon(name):
    with bpy.data.libraries.load(f'{project}/assets-src/weapons/{name}/{name}.blend') as (source, target):
        target.objects = source.objects
    found = []
    for o in target.objects:
        if o and o.type == 'MESH':
            bpy.context.scene.collection.objects.link(o); found.append(o)
    return found

# what: turn in the picture, how far the top leans to the camera, turn around its own length, distance of the camera in lengths
POSES={'sword':(38,-55,20,1.05),'axe':(35,40,18,1.2),'glaive':(14,50,20,.95),'maul':(35,38,30,1.3),'thorn':(38,32,24,1.5),
       'shield':(-8,14,-40,2.2),'tonic':(14,16,20,2.4),'shard':(42,20,35,1.6)}
def pose(name, make, tilt, lean, roll, far):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene=bpy.context.scene; objects=make(); bpy.context.view_layer.update()
    allp=[o.matrix_world @ v.co for o in objects for v in o.data.vertices]
    mid=sum(((Vector([f(p[i] for p in allp) for i in range(3)])) for f in (min,max)),Vector())/2
    size=max(max(p[i] for p in allp)-min(p[i] for p in allp) for i in range(3))
    R=Matrix.Rotation(math.radians(-tilt),4,'X')@Matrix.Rotation(math.radians(lean),4,'Y')@Matrix.Rotation(math.radians(roll),4,'Z')@Matrix.Translation(-mid)
    for o in objects:
        w=o.matrix_world.copy(); o.parent=None; o.matrix_world=R@w
    bpy.context.view_layer.update()
    d=far*size; ps=[R@p for p in allp]; ys=[p.y/(d-p.x) for p in ps]; zs=[p.z/(d-p.x) for p in ps]
    E=max(max(ys)-min(ys),max(zs)-min(zs))*1.05
    c=bpy.data.cameras.new('c'); c.sensor_width=36; c.lens=36/E; c.clip_start=.001
    c.shift_x=(max(ys)+min(ys))/2/E; c.shift_y=(max(zs)+min(zs))/2/E
    o=bpy.data.objects.new('c',c); scene.collection.objects.link(o); scene.camera=o; o.location=(d,0,0); o.rotation_euler=(math.pi/2,0,math.pi/2)
    def area(at,energy,colour,s):
        l=bpy.data.lights.new('a','AREA'); l.energy=energy*size*size; l.color=colour; l.size=s*size; q=bpy.data.objects.new('a',l); scene.collection.objects.link(q)
        q.location=Vector(at)*size; q.rotation_euler=Vector(at).to_track_quat('Z','Y').to_euler()
    area((1.3,-1.6,1.5),55,(1,.93,.82),1.1); area((.8,1.8,-.4),14,(.75,.85,1),1.2); area((-1.2,1.2,1.2),45,(.85,.92,1),.5)
    scene.world=bpy.data.worlds.new('w'); scene.world.use_nodes=True; b=scene.world.node_tree.nodes['Background']; b.inputs['Color'].default_value=(.4,.42,.45,1); b.inputs['Strength'].default_value=.35
    scene.render.engine='CYCLES'; scene.cycles.samples=64
    pr=bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type='OPTIX'; pr.get_devices(); scene.cycles.device='GPU'
    scene.render.film_transparent=True; scene.view_settings.view_transform='AgX'
    scene.render.resolution_x=scene.render.resolution_y=700
    scene.render.image_settings.file_format='PNG'; scene.render.image_settings.color_mode='RGBA'
    scene.render.filepath=f'{OUT}/{name}.png'; bpy.ops.render.render(write_still=True); print('POSE',name)
for n,p in POSES.items():
    pose(n,{'tonic':tonic,'shard':shard}.get(n,lambda:weapon(n)),*p)
