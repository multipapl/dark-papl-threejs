"""Bake the light of a level that the game does not work out itself: the sky, and every bounce of the sky, the sun, the lamps and the fire.

  sh tools/bake-level.sh bell-foundry

Everything happens in memory, the .blend is not saved. The level goes to the game with a second UV map, and next to it
`<name>.light` with the light on its surfaces and in the air (six directions of every probe). The plain export writes a level without
that UV map, so an old bake is never shown on it. `src/world/baked-light.ts` reads all this.
"""
import bpy, gzip, json, math, os, sys, tempfile, time, zlib
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import export_level

DENSITY = 16                                     # texels to a metre
COARSE = {'rock': 3, 'far': .25}                 # the same for what nobody comes near to
HIDDEN = .5                                      # and for faces that lie inside other things
LARGEST = 4096
GAP = 4                                          # texels between two islands
SAMPLES = {'INDIRECT': 384, 'DIRECT': 96}       # the light of the sky alone has little noise
CELL = 1                                         # metres between probes
PROBE = 2                                        # texels along the side of a probe's face, they are averaged
REACH = 8                                        # texels that the light goes on past an edge

def fail(why): raise SystemExit(f'LEVEL: {why}')

def inherited(o, key):
    while o:
        if key in o: return o[key]
        o = o.parent

def lin(h): return [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in ((h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255)]
def to_blender(v): return Vector((v[0], -v[2], v[1]))

def select(objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects: o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]

def find_stills():
    things = list(bpy.data.collections['LEVEL'].all_objects)
    for o in things: o.hide_viewport = False; o.hide_set(False)
    stills, rest = [], []
    for o in things:
        still = (o.type == 'MESH' and inherited(o, 'role') != 'collider' and inherited(o, 'marker') not in ('door', 'lift')
                 and any(m and m.name != 'lamp' for m in o.data.materials))
        (stills if still else rest).append(o)
    return stills, [o for o in rest if o.type != 'LIGHT']

def buried(o, others):
    """Which faces lie wholly inside other things: a ray that leaves the face meets the back of a closed shape."""
    M = o.matrix_world; N = M.to_3x3().inverted().transposed(); out = np.zeros(len(o.data.polygons), bool)
    for f in o.data.polygons:
        n = (N @ f.normal).normalized(); corners = [M @ o.data.vertices[i].co for i in f.vertices]; mid = sum(corners, Vector()) / len(corners)
        def inside(p):
            hit = others.ray_cast(p, n)
            return hit[0] is not None and hit[1].dot(n) > 1e-3
        spots = [mid] + [c.lerp(mid, t) for c in corners for t in (.02, .3, .6)] + [a.lerp(b, .5).lerp(mid, .02) for a, b in zip(corners, corners[1:] + corners[:1])]
        out[f.index] = all(inside(p + n * .01) for p in spots)
    return out

def unwrap(stills):
    """The second UV map: flat pieces, their size on the picture follows their size in the world."""
    select(stills); bpy.ops.object.make_single_user(object=True, obdata=True); bpy.ops.object.convert(target='MESH')
    points, faces = [], []
    for o in stills:
        at = len(points); points += [o.matrix_world @ v.co for v in o.data.vertices]; faces += [[at + i for i in f.vertices] for f in o.data.polygons]
    everything = BVHTree.FromPolygons(points, faces)
    for o in stills:
        maps = o.data.uv_layers
        if len(maps) > 1: fail(f'{o.name} has {len(maps)} UV maps, the light needs the second one')
        if not maps: maps.new(name='UVMap')
        maps.new(name='light'); maps.active = maps['light']
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(50), island_margin=0)
    bpy.ops.object.mode_set(mode='OBJECT')
    texels, largest = 0, (0,)
    for o in stills:
        me = o.data; layer = me.uv_layers['light'].uv; uv = np.empty(len(me.loops) * 2, np.float32); layer.foreach_get('vector', uv); uv = uv.reshape(-1, 2)
        s = [abs(x) for x in o.matrix_world.to_scale()]; area = sum(f.area for f in me.polygons) * (s[0] * s[1] * s[2]) ** (2 / 3)
        flat = 0
        for f in me.polygons:
            p = uv[list(f.loop_indices)]; q = np.roll(p, -1, 0); flat += abs((p[:, 0] * q[:, 1] - p[:, 1] * q[:, 0]).sum()) / 2
        hidden = buried(o, everything); even = math.sqrt(area / flat)
        for f in me.polygons:
            density = HIDDEN if hidden[f.index] else COARSE.get(me.materials[f.material_index].name, DENSITY)
            if density == DENSITY: largest = max(largest, (f.area, o.name, f.index))
            uv[list(f.loop_indices)] *= even * density; texels += f.area * density ** 2
        layer.foreach_set('vector', uv.ravel())
    guess = math.sqrt(texels / .7)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='CARDINAL', scale=True, margin_method='FRACTION', margin=GAP / guess, shape_method='AABB')
    bpy.ops.object.mode_set(mode='OBJECT')
    # The packing scaled all of it by the same number: how large a picture brings the density back?
    o = bpy.data.objects[largest[1]]; f = o.data.polygons[largest[2]]
    p = np.array([o.data.uv_layers['light'].uv[i].vector[:] for i in f.loop_indices]); q = np.roll(p, -1, 0)
    size = DENSITY * math.sqrt(f.area / (abs((p[:, 0] * q[:, 1] - p[:, 1] * q[:, 0]).sum()) / 2))
    print(f'BAKE {texels / 1e6:.1f} M texels, a side of {size:.0f}')
    return min(math.ceil(size / 64) * 64, LARGEST)

def light_up(light):
    """The lights of the game. Returns those whose own light the game draws, only their bounces are baked."""
    scene = bpy.context.scene; sun, sky, fire = light['sun'], light['sky'], light['fire']
    for o in list(bpy.data.objects):
        if o.type == 'LIGHT' and inherited(o, 'marker') is None and o.name not in {x.name for x in bpy.data.collections['LEVEL'].all_objects}: bpy.data.objects.remove(o)
    def add(name, kind, **values):
        data = bpy.data.lights.new(name, kind); o = bpy.data.objects.new(name, data); scene.collection.objects.link(o)
        for key, value in values.items(): setattr(data, key, value)
        return o
    e, a = sun['elevation'], sun['azimuth']
    s = add('sun', 'SUN', energy=sun['intensity'], color=lin(sun['color']), angle=math.radians(2.5))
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
    return [o for o in bpy.data.objects if o.type == 'LIGHT']

def make_probes(stills):
    """Six little squares in every cell of the air above the floors, looking along the axes of the game: +x -x +y -y +z -z."""
    low, high = np.full(3, 1e9), np.full(3, -1e9)
    for o in stills:
        if any(m.name in ('floor', 'stairs', 'wall') for m in o.data.materials):
            for c in o.bound_box: p = o.matrix_world @ Vector(c); p = (p.x, p.z, -p.y); low = np.minimum(low, p); high = np.maximum(high, p)
    low = np.floor(low); cells = np.ceil((high - low) / CELL).astype(int); nx, ny, nz = cells
    z, y, x = np.meshgrid(range(nz), range(ny), range(nx), indexing='ij'); at = low + (np.stack([x, y, z], -1).reshape(-1, 3) + .5) * CELL
    sides = []
    for axis in range(3):
        for sign in (1, -1):
            u, v = np.eye(3)[(axis + 1) % 3], np.eye(3)[(axis + 2) % 3] * sign   # u x v looks out
            sides.append([(-u - v), (u - v), (u + v), (-u + v)])
    p = (at[None, :, None] + np.array(sides)[:, None] * .01).reshape(-1, 3); p = np.stack([p[:, 0], -p[:, 2], p[:, 1]], -1)
    count = len(p) // 4; row = math.ceil(math.sqrt(count)); size = row * PROBE
    me = bpy.data.meshes.new('probes'); me.from_pydata([], [], []); me.vertices.add(count * 4); me.loops.add(count * 4); me.polygons.add(count)
    me.vertices.foreach_set('co', p.ravel().astype(np.float32)); me.loops.foreach_set('vertex_index', np.arange(count * 4, dtype=np.int32)); me.polygons.foreach_set('loop_start', np.arange(count, dtype=np.int32) * 4)
    me.update(calc_edges=True)
    i = np.arange(count); corner = np.array([(0, 0), (1, 0), (1, 1), (0, 1)]); uv = (np.stack([i % row, i // row], -1)[:, None] + corner) / row
    me.uv_layers.new(name='light').uv.foreach_set('vector', uv.ravel().astype(np.float32))
    white = bpy.data.materials.new('probe'); white.use_nodes = True; me.materials.append(white)
    o = bpy.data.objects.new('probes', me); bpy.context.scene.collection.objects.link(o)
    for ray in ('camera', 'diffuse', 'glossy', 'transmission', 'shadow'):   # not 'volume_scatter': Cycles drops a thing that no ray at all can see
        setattr(o, 'visible_' + ray, False)
    return o, size, low, cells

def bake(o, size, lights):
    """Irradiance, a square of floats, and which of them belong to something. The game's own lights only bounce, the sky shines too."""
    image = bpy.data.images.new('bake', size, size, float_buffer=True, alpha=True); image.colorspace_settings.name = 'Non-Color'
    for m in o.data.materials:
        n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = image; m.node_tree.nodes.active = n
    o.data.uv_layers.active = o.data.uv_layers['light']; select([o]); total = 0
    for part in ('INDIRECT', 'DIRECT'):
        bpy.context.scene.cycles.samples = SAMPLES[part]
        for l in lights: l.hide_render = part == 'DIRECT'
        start = time.time(); bpy.ops.object.bake(type='DIFFUSE', pass_filter={part}, margin=0, use_clear=True)
        px = np.empty(size * size * 4, np.float32); image.pixels.foreach_get(px); px = px.reshape(size, size, 4); total = total + px[:, :, :3] * math.pi
        print(f'BAKE {o.name} {part} {size} {time.time() - start:.0f} s', flush=True)
    for l in lights: l.hide_render = False
    return total, px[:, :, 3] > 0

def spread(light, known, steps):
    """The nearest known texels go on into the unknown ones."""
    light = light * known[..., None]; known = known.astype(np.float32)
    for _ in range(steps):
        sums, count = np.zeros_like(light), np.zeros_like(known)
        for axis in range(known.ndim):
            for way in (1, -1): sums += np.roll(light, way, axis); count += np.roll(known, way, axis)
        new = (known == 0) & (count > 0); light[new] = sums[new] / count[new][:, None]; known[new] = 1
    return light, known > 0

def grow(mask):
    out = mask.copy()
    for y in (-1, 0, 1):
        for x in (-1, 0, 1): out |= np.roll(mask, (y, x), (0, 1))
    return out

def around(light, known, reach=5):
    """The unknown texels get the average of the known ones near them, so the denoiser sees no edge there."""
    sums = np.dstack([light * known[..., None], known])
    for axis in (0, 1): sums = sum(np.roll(sums, i, axis) for i in range(-reach, reach + 1))
    return np.where(known[..., None], light, sums[..., :3] / np.maximum(sums[..., 3:], 1e-6))

def denoise(light):
    """Cycles does not clean a bake, the compositor can."""
    size = len(light); scene = bpy.context.scene; r = scene.render
    image = bpy.data.images.new('noisy', size, size, float_buffer=True, alpha=True); image.colorspace_settings.name = 'Non-Color'
    image.pixels.foreach_set(np.dstack([light, np.ones((size, size))]).astype(np.float32).ravel()); image.update()
    tree = scene.compositing_node_group = bpy.data.node_groups.new('denoise', 'CompositorNodeTree'); tree.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    source, clean, out = tree.nodes.new('CompositorNodeImage'), tree.nodes.new('CompositorNodeDenoise'), tree.nodes.new('NodeGroupOutput')
    source.image = image; clean.inputs['HDR'].default_value = True; tree.links.new(source.outputs['Image'], clean.inputs['Image']); tree.links.new(clean.outputs['Image'], out.inputs[0])
    r.resolution_x = r.resolution_y = size; r.resolution_percentage = 100; r.image_settings.file_format = 'OPEN_EXR'; r.image_settings.color_depth = '32'
    r.filepath = os.path.join(tempfile.mkdtemp(), 'clean.exr'); bpy.ops.render.render(write_still=True)
    result = bpy.data.images.load(r.filepath); result.colorspace_settings.name = 'Non-Color'
    px = np.empty(size * size * 4, np.float32); result.pixels.foreach_get(px); return np.maximum(px.reshape(size, size, 4)[:, :, :3], 0)

def pack(rgb):
    """RGB9E5: three numbers and one exponent for them in 32 bits, fine enough for the dark."""
    rgb = np.clip(rgb, 0, 65408).astype(np.float64); top = np.maximum(rgb.max(-1), 1e-9)
    e = np.maximum(np.floor(np.log2(top)), -16) + 16; e += np.floor(top / 2.0 ** (e - 24) + .5) == 512
    r, g, b = (np.floor(rgb[..., i] / 2.0 ** (e - 24) + .5).astype(np.uint32) for i in range(3))
    return r | g << 9 | b << 18 | e.astype(np.uint32) << 27

def check():
    colors = np.array([[0, 0, 0], [1, .5, .25], [.001, .002, .003], [511.9, 3, 65000]]); bits = pack(colors)
    back = np.stack([bits >> i & 511 for i in (0, 9, 18)], -1) * 2.0 ** ((bits >> 27).astype(float) - 24)[:, None]
    assert (abs(back - colors) <= colors.max(-1, keepdims=True) / 500).all(), back
    light, known = spread(np.array([[5., 7.], [0, 0]])[..., None], np.array([[True, False], [False, False]]), 2)
    assert known.all() and (light == 5).all(), light

def main():
    check()
    start = time.time(); project = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); light = json.loads(os.environ['LIGHT'])
    scene = bpy.context.scene; scene.render.engine = 'CYCLES'; c = scene.cycles
    p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'OPTIX'; p.get_devices()
    for d in p.devices: d.use = d.type == 'OPTIX'
    c.device = 'GPU'; c.max_bounces = c.diffuse_bounces = 8; c.caustics_reflective = c.caustics_refractive = False; c.sample_clamp_indirect = 10; c.use_adaptive_sampling = False

    stills, rest = find_stills(); size = unwrap(stills)
    select(stills); bpy.ops.object.duplicate(); bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM'); bpy.ops.object.join(); whole = bpy.context.view_layer.objects.active; whole.name = 'level'; whole.hide_render = False
    for o in stills + rest: o.hide_render = True
    for o in rest:
        if o.type == 'EMPTY': o.instance_type = 'NONE'
    lights = light_up(light); probes, probe_size, low, cells = make_probes(stills)

    print(f'BAKE {len(stills)} things, {" x ".join(map(str, cells))} probes', flush=True)

    raw, covered = bake(whole, size, lights)
    inside = covered & (raw.sum(-1) == 0)   # not one ray came to the light: this part is in a wall, and must not darken the floor next to it
    known = covered & ~grow(inside)
    surfaces, _ = spread(denoise(around(raw, known)), known, REACH)

    raw, _ = bake(probes, probe_size, lights); row = probe_size // PROBE
    air = raw.reshape(row, PROBE, row, PROBE, 3).mean((1, 3)).reshape(-1, 3)[:6 * cells.prod()].reshape(6, *cells[::-1], 3)
    known = air.sum((0, -1)) > 0
    # A probe in a floor takes the light from above it: feet stand on floors and nobody touches a ceiling.
    over = np.roll(known, -1, 1) & ~known; over[:, -1] = False; air = np.where(over[None, ..., None], np.roll(air, -1, 2), air); known |= over
    air = np.stack([spread(side, known, 3)[0] for side in air])
    # Its floors are laid out as pictures side by side for the denoiser.
    nx, ny, nz = cells; plans = air.transpose(0, 2, 1, 3, 4).reshape(-1, nz, nx, 3); wide = math.ceil(math.sqrt(len(plans))); sheet = np.zeros((wide * max(nx, nz),) * 2 + (3,), np.float32)
    places = [(i // wide * nz, i % wide * nx) for i in range(len(plans))]
    for plan, (y, x) in zip(plans, places): sheet[y:y + nz, x:x + nx] = plan
    sheet = denoise(sheet); air = np.stack([sheet[y:y + nz, x:x + nx] for y, x in places]).reshape(6, ny, nz, nx, 3).transpose(0, 2, 1, 3, 4)
    air = np.concatenate([air, air.mean(0, keepdims=True)])

    data = pack(surfaces[::-1]).tobytes() + pack(air).tobytes(); stamp = zlib.crc32(data); name = os.path.splitext(os.path.basename(bpy.data.filepath))[0]
    folder = f'{project}/public/assets/environment'; os.makedirs(folder, exist_ok=True)
    with open(f'{folder}/{name}.light', 'wb') as file: file.write(gzip.compress(np.uint32(stamp).tobytes() + data, 6))
    bpy.data.objects.remove(whole); bpy.data.objects.remove(probes)
    scene['bake'] = json.dumps({'id': stamp, 'size': size, 'from': low.tolist(), 'cells': cells.tolist(), 'light': light})
    export_level.export(project)
    print(f'BAKE {name}.light {os.path.getsize(f"{folder}/{name}.light") / 1e6:.1f} MB, {len(data) / 1e6:.0f} MB in the video memory')
    print(f'BAKE all {time.time() - start:.0f} s')

if __name__ == '__main__': main()
