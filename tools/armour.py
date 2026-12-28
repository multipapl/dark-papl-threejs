"""What a realistic character needs after fit_to_skeleton.py --own-shape: materials, a body without slits, armour as stiff things on bones.

A character has a small assemble.py of its own that says which pieces it wears and where:
    sys.path.insert(0, 'F:/repositories/threejs_souls/tools'); from armour import Character
Places are measured on the raw body as Tripo makes it, 1 m tall, facing -Y, its left is +X.
"""
import bpy, bmesh
from math import radians
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree


class Character:
    def __init__(self, folder):
        self.folder = folder; self.arm = bpy.data.objects['Skeleton']; self.body = bpy.data.objects['Body']
        for o in [o for o in bpy.data.objects if o.name.startswith('Armour')]: bpy.data.objects.remove(o)

    def material(self, name, maps=('color', 'normal', 'rm'), **values):
        """From textures/<name>-<map>.jpg. rm: green is roughness, blue is metal."""
        m = bpy.data.materials.new(name); m.use_nodes = True; nodes, links = m.node_tree.nodes, m.node_tree.links
        surface = nodes['Principled BSDF']; m.use_backface_culling = True
        def picture(kind, colour):
            n = nodes.new('ShaderNodeTexImage'); n.image = bpy.data.images.load(f'{self.folder}/textures/{name}-{kind}.jpg')
            n.image.colorspace_settings.name = 'sRGB' if colour else 'Non-Color'; return n.outputs[0]
        links.new(picture('color', True), surface.inputs['Base Color'])
        normal = nodes.new('ShaderNodeNormalMap'); links.new(picture('normal', False), normal.inputs['Color']); links.new(normal.outputs[0], surface.inputs['Normal'])
        if 'rm' in maps:
            split = nodes.new('ShaderNodeSeparateColor'); links.new(picture('rm', False), split.inputs[0])
            links.new(split.outputs[1], surface.inputs['Roughness']); links.new(split.outputs[2], surface.inputs['Metallic'])
        if 'glow' in maps: links.new(picture('glow', True), surface.inputs['Emission Color'])
        for k, v in values.items(): surface.inputs[k.replace('_', ' ')].default_value = v
        return m

    def dress(self, material):
        self.body.data.materials.clear(); self.body.data.materials.append(material)

    def close_slits(self):
        """The retopology of Tripo leaves slits where strands overlap, one can see through the body. The skin next to a slit goes on over it."""
        bm = bmesh.new(); bm.from_mesh(self.body.data); uv = bm.loops.layers.uv.active
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=.0002)
        old = set(bm.faces); bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
        patches = [f for f in bm.faces if f not in old]
        for f in patches:
            f.smooth = True
            for loop in f.loops: loop[uv].uv = next((l[uv].uv for l in loop.vert.link_loops if l.face in old), (0, 0))
        print('SLITS', len(patches), 'the longest has', max((len(f.verts) for f in patches), default=0), 'sides, open edges left', sum(e.is_boundary for e in bm.edges))
        bmesh.ops.triangulate(bm, faces=patches); bm.to_mesh(self.body.data); bm.free()

    def line(self, name):
        """A bone from joint to joint: the tails of the right side of this skeleton point the wrong way."""
        bone = self.arm.data.bones.get(name)
        if bone and 'twist' in name: bone = bone.parent
        kids = bone and [c for c in bone.children if not any(k in c.name for k in ('twist', 'ik_', 'clavicle', 'thigh'))]
        if kids: return bone.head_local, min(kids, key=lambda c: 'middle' not in c.name).head_local
        return bone and name == 'head' and (bone.head_local, bone.head_local + Vector((0, 0, .15)))

    def slim(self, bone, radius):
        """No skin of this limb is further than `radius` metres from the bone."""
        groups = {g.index: g.name for g in self.body.vertex_groups}
        for v in self.body.data.vertices:
            name = groups[max(v.groups, key=lambda g: g.weight).group] if v.groups else ''
            if not name.startswith(bone): continue
            a, b = self.line(name); axis = (b - a).normalized(); middle = a + axis * (v.co - a).dot(axis); out = v.co - middle
            if out.length > radius: v.co = middle + out * (radius / out.length)

    def tuck_in(self, room=.008):
        """After the armour is on: skin that comes through a plate, or nearly does, goes under it, towards its bone. `room` in metres."""
        bones = {g.index: self.line(g.name) for g in self.body.vertex_groups}; verts, faces = [], []
        for o in bpy.data.objects:
            if not o.name.startswith('Armour'): continue
            to = self.arm.data.bones[o.parent_bone].matrix_local; first = len(verts)
            verts += [to @ v.co for v in o.data.vertices]; faces += [[first + i for i in f.vertices] for f in o.data.polygons]
        plates = BVHTree.FromPolygons(verts, faces); moved = 0
        for v in self.body.data.vertices:
            bone = bones[max(v.groups, key=lambda g: g.weight).group] if v.groups else None
            if not bone: continue
            axis = bone[1] - bone[0]; t = max(0, min(1, (v.co - bone[0]).dot(axis) / axis.length_squared))
            middle = bone[0] + axis * t; out = v.co - middle; far = out.length
            if far < 1e-4: continue
            hit = plates.ray_cast(middle, out / far, far + room)[3]
            if hit is not None: v.co = middle + out / far * max(hit - room, hit * .5); moved += 1
        print('TUCKED IN', moved, 'of', len(self.body.data.vertices))

    def load(self, name, turn=0):
        """raw/model/<name>.glb as one mesh, turned by `turn` degrees around Z, its middle at the origin, 1 m tall."""
        before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{self.folder}/raw/model/{name}.glb')
        new = [o for o in bpy.data.objects if o not in before]; piece = next(o for o in new if o.type == 'MESH')
        mesh = piece.data; mesh.transform(piece.matrix_world)
        for o in new: bpy.data.objects.remove(o)
        mesh.transform(Matrix.Rotation(radians(turn), 4, 'Z')); lo, hi = bounds(mesh)
        mesh.transform(Matrix.Scale(1 / (hi.z - lo.z), 4) @ Matrix.Translation(-(lo + hi) / 2))
        return mesh

    def wear(self, name, mesh, material, bone, place, mirror=False):
        """Hangs a mesh on a bone. `place` takes it onto the raw body. `mirror`: `bone` has no side, he gets one on the left and its twin on the right."""
        for side, letter in ((1, '_l'), (-1, '_r')) if mirror else ((1, ''),):
            part = mesh.copy(); part.transform(Matrix.Diagonal((side, 1, 1, 1)) @ place)
            if side < 0: part.flip_normals()
            part.materials.clear(); part.materials.append(material)
            o = bpy.data.objects.new(f'Armour_{name}{letter}', part); bpy.context.scene.collection.objects.link(o)
            b = self.arm.pose.bones[bone + letter]; raw = Matrix([list(b['from_raw'])[i:i + 4] for i in (0, 4, 8, 12)])
            joint = self.arm.data.bones[b.name]; part.transform(joint.matrix_local.inverted() @ raw)
            o.parent = self.arm; o.parent_type = 'BONE'; o.parent_bone = b.name
            o.matrix_parent_inverse = Matrix.Translation((0, -joint.length, 0))   # Blender hangs a child on the tail of a bone
            for f in part.polygons: f.use_smooth = True

    def save(self):
        bpy.context.preferences.filepaths.save_version = 0; bpy.ops.file.pack_all(); bpy.ops.wm.save_mainfile()
        print('ASSEMBLED', [(o.name, len(o.data.polygons)) for o in bpy.data.objects if o.type == 'MESH'])


def bounds(mesh):
    return tuple(Vector([f(v.co[i] for v in mesh.vertices) for i in range(3)]) for f in (min, max))


def place(at, tall, wide=1, deep=None, lean=0, tilt=0):
    """For a piece out of `load`: its middle, its height in metres, how much wider (and deeper) than it came, degrees forward and to his left."""
    return (Matrix.Translation(at) @ Matrix.Rotation(radians(tilt), 4, 'Y') @ Matrix.Rotation(radians(lean), 4, 'X')
            @ Matrix.Diagonal((tall * wide, tall * (deep or wide), tall, 1)))


def split(mesh, group):
    """Cuts one mesh into several: `group` gets the middle and the area of each piece that hangs together and gives a name, or None to throw it away."""
    bm = bmesh.new(); bm.from_mesh(mesh); bm.faces.ensure_lookup_table()
    welded = {}   # seams of the UV map split the vertices, the place is the same
    for v in bm.verts: welded.setdefault(tuple(round(c, 5) for c in v.co), []).append(v)
    twins = {v: same for same in welded.values() for v in same}
    names, seen = {}, set()
    for face in bm.faces:
        if face in seen: continue
        seen.add(face); island, todo = [], [face]
        while todo:
            f = todo.pop(); island.append(f)
            for v in f.verts:
                for twin in twins[v]:
                    for near in twin.link_faces:
                        if near not in seen: seen.add(near); todo.append(near)
        area = sum(f.calc_area() for f in island) or 1
        name = group(sum((f.calc_center_median() * f.calc_area() for f in island), Vector()) / area, area)
        for f in island: names[f.index] = name
    bm.free()
    return {name: only(mesh, [names[i] == name for i in range(len(mesh.polygons))]) for name in {n for n in names.values() if n}}


def cut(mesh, height, normal=(0, 0, 1)):
    """The parts above and below a plane, both keep their UV map."""
    parts = []
    for above in (True, False):
        part = mesh.copy(); bm = bmesh.new(); bm.from_mesh(part)
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=Vector(normal) * height, plane_no=normal, clear_inner=above, clear_outer=not above)
        bm.to_mesh(part); bm.free(); parts.append(part)
    return parts


def only(mesh, keep):
    part = mesh.copy(); bm = bmesh.new(); bm.from_mesh(part); bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep[f.index]], context='FACES'); bm.to_mesh(part); bm.free()
    return part
