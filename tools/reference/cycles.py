"""The views of the game (cameras.json in the folder OUT) from Cycles, in the light and the tones of the game. Called by make.mjs. The .blend is not saved."""
import bpy, json, math, os, tempfile
import numpy as np
from mathutils import Matrix, Vector

SAMPLES = 64
OUT = os.environ['OUT']
scene = bpy.context.scene

def inherited(o, key):
    while o:
        if key in o: return o[key]
        o = o.parent

def lin(h): return [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in ((h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255)]
def to_blender(v): return Vector((v[0], -v[2], v[1]))

def light_up(light):
    """The lights of the game."""
    scene = bpy.context.scene; sun, sky, fire = light['sun'], light['sky'], light['fire']
    for o in list(bpy.data.objects):
        if o.type == 'LIGHT' and inherited(o, 'marker') is None and o.name not in {x.name for x in bpy.data.collections['LEVEL'].all_objects}: bpy.data.objects.remove(o)
    def add(name, kind, **values):
        data = bpy.data.lights.new(name, kind); o = bpy.data.objects.new(name, data); scene.collection.objects.link(o)
        for key, value in values.items(): setattr(data, key, value)
        return o
    e, a = sun['elevation'], sun['azimuth']
    s = add('sun', 'SUN', energy=sun['intensity'], color=lin(sun['color']), angle=math.radians(1))
    s.rotation_euler = to_blender((math.cos(e) * math.sin(a), math.sin(e), math.cos(e) * math.cos(a))).to_track_quat('Z', 'Y').to_euler()
    for o in bpy.data.collections['LEVEL'].all_objects:
        if o.get('marker') == 'beacon':
            f = add('fire', 'POINT', energy=fire['intensity'] * 4 * math.pi, color=lin(fire['color']), shadow_soft_size=.2)
            f.location = o.matrix_world.translation + to_blender(fire['position'])
    world = bpy.data.worlds.new('sky'); scene.world = world; world.use_nodes = True; tree = world.node_tree; tree.nodes.clear()
    node, link = tree.nodes.new, tree.links.new
    way, split, height, ramp, back, out = (node('ShaderNode' + n) for n in ('TexCoord', 'SeparateXYZ', 'MapRange', 'ValToRGB', 'Background', 'OutputWorld'))
    height.inputs[1].default_value = -.5; height.inputs[2].default_value = .45; back.inputs[1].default_value = sky['ambient']
    ramp.color_ramp.interpolation = 'EASE'   # as smoothstep in `makeSky`
    ends = ramp.color_ramp.elements; ends[0].color = (*lin(sky['depths']), 1); ends[1].color = (*lin(sky['zenith']), 1); ends.new(.5 / .95).color = (*lin(sky['horizon']), 1)
    link(way.outputs['Generated'], split.inputs[0]); link(split.outputs['Z'], height.inputs[0]); link(height.outputs[0], ramp.inputs[0]); link(ramp.outputs[0], back.inputs[0]); link(back.outputs[0], out.inputs[0])

def stone(material):
    """Clouds in the colour and the gloss, as `src/world/stone.ts` does with a scan."""
    tree = material.node_tree; node, link = tree.nodes.new, tree.links.new
    shader = next((n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not shader: return
    place = node('ShaderNodeNewGeometry').outputs['Position']
    def noise(scale, detail, low, high):
        n, r = node('ShaderNodeTexNoise'), node('ShaderNodeMapRange')
        n.inputs['Scale'].default_value = scale; n.inputs['Detail'].default_value = detail; link(place, n.inputs['Vector'])
        r.inputs[1].default_value = .3; r.inputs[2].default_value = .7; r.inputs[3].default_value = low; r.inputs[4].default_value = high
        link(n.outputs[0], r.inputs[0]); return n.outputs[0], r.outputs[0]
    color = node('ShaderNodeHueSaturation'); color.inputs['Color'].default_value = shader.inputs['Base Color'].default_value
    both = node('ShaderNodeMath'); both.operation = 'MULTIPLY'; middle, m = noise(3, 6, .85, 1.12); link(noise(.35, 4, .75, 1.15)[1], both.inputs[0]); link(m, both.inputs[1])
    link(both.outputs[0], color.inputs['Value']); link(color.outputs[0], shader.inputs['Base Color'])
    gloss = node('ShaderNodeMath'); gloss.operation = 'ADD'; gloss.inputs[0].default_value = shader.inputs['Roughness'].default_value; link(noise(.35, 4, -.17, .17)[1], gloss.inputs[1])
    link(gloss.outputs[0], shader.inputs['Roughness'])
    bump = node('ShaderNodeBump'); bump.inputs['Strength'].default_value = .35; bump.inputs['Distance'].default_value = .02
    link(middle, bump.inputs['Height']); link(bump.outputs[0], shader.inputs['Normal'])

def tone(light, exposure):
    """`ACESFilmicToneMapping` of three.js and sRGB."""
    into = np.array([[.59719, .35458, .04823], [.076, .90834, .01566], [.0284, .13383, .83777]])
    back = np.array([[1.60475, -.53108, -.07367], [-.10208, 1.10813, -.00605], [-.00327, -.07276, 1.07602]])
    c = (light * exposure / .6) @ into.T; c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .432951) + .238081); c = np.clip(c @ back.T, 0, 1)
    return np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)

for o in list(bpy.data.collections['LEVEL'].all_objects): # a copy, showing one renews the collection
    o.hide_viewport = False; o.hide_set(False)
    if o.type == 'EMPTY': o.instance_type = 'NONE'
    elif inherited(o, 'role') == 'collider': o.hide_render = True
    elif o.type == 'MESH' and o.data.materials and o.data.materials[0] and o.data.materials[0].name == 'lamp': o.visible_shadow = False
for name in ('MARKER_ASSETS', 'MARKER_SHAPES'):
    if name in bpy.data.collections: bpy.data.collections[name].hide_render = True
light_up(json.loads(os.environ['LIGHT']))
for m in bpy.data.materials:
    if m.use_nodes and m.name not in ('lamp', 'moving'): stone(m)

# The sky is dimmer to the eye than the light it gives.
tree = scene.world.node_tree; node, link = tree.nodes.new, tree.links.new; light = next(n for n in tree.nodes if n.type == 'BACKGROUND'); out = next(n for n in tree.nodes if n.type == 'OUTPUT_WORLD')
seen, ray, mix = node('ShaderNodeBackground'), node('ShaderNodeLightPath'), node('ShaderNodeMixShader')
link(light.inputs[0].links[0].from_socket, seen.inputs[0]); link(ray.outputs['Is Camera Ray'], mix.inputs[0]); link(light.outputs[0], mix.inputs[1]); link(seen.outputs[0], mix.inputs[2]); link(mix.outputs[0], out.inputs[0])

r, c = scene.render, scene.cycles
r.engine = 'CYCLES'; p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'OPTIX'; p.get_devices()
for d in p.devices: d.use = d.type == 'OPTIX'
c.device = 'GPU'; c.samples = SAMPLES; c.use_denoising = True; c.denoiser = 'OPENIMAGEDENOISE'; c.max_bounces = c.diffuse_bounces = 8; c.sample_clamp_indirect = 10
r.resolution_x, r.resolution_y, r.resolution_percentage = 3840, 2160, 100; r.use_persistent_data = True; r.image_settings.file_format = 'OPEN_EXR'; r.image_settings.color_depth = '16'
camera = bpy.data.objects.new('view', bpy.data.cameras.new('view')); scene.collection.objects.link(camera); scene.camera = camera; camera.data.sensor_fit = 'VERTICAL'
upright = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
cameras = json.load(open(f'{OUT}/cameras.json')); folder = tempfile.mkdtemp()
for name in os.environ['VIEWS'].split(','):
    at = cameras[name]; camera.matrix_world = upright @ Matrix([at['matrix'][i::4] for i in range(4)]); camera.data.angle_y = math.radians(at['fov'])
    r.filepath = f'{folder}/{name}.exr'; bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(r.filepath); image.colorspace_settings.name = 'Non-Color'
    px = np.empty(3840 * 2160 * 4, np.float32); image.pixels.foreach_get(px); px = px.reshape(-1, 4); px[:, :3] = tone(px[:, :3], at['exposure']); px[:, 3] = 1
    done = bpy.data.images.new(name, 3840, 2160); done.pixels.foreach_set(px.ravel()); done.file_format = 'JPEG'; done.filepath_raw = f'{OUT}/{name}-cycles.jpg'; done.save(quality=93)
    print('REFERENCE', name, flush=True)
