"""Put a Tripo body (rigged with spec "unreal") onto the exact UE5 mannequin skeleton and attach clips.

blender --background --factory-startup --python fit_to_skeleton.py -- body.fbx skeleton_clip.FBX out.blend [--rigid-head=1.5] name=clip.FBX ...

Tripo gives the UE5 bone names, but its own rest pose, axes and proportions. Here the body is bent and
stretched until its joints sit on the mannequin's joints, so every clip made for that skeleton just plays.

--rigid-head: everything above this height follows only the head. For hoods and helmets, which Tripo ties
partly to the shoulders, so the skull pokes through them.

--own-shape: the body keeps its own proportions, so nothing is stretched. Its limbs only turn into the rest pose of the mannequin.
That is needed even with the preset "UE5 Mannequin", which copies the axes of the bones but not where the limbs point: a forearm
was 34 degrees off. All of it is sized so that the hips are as high as the mannequin's, or the feet would not meet the floor.
Shading and fingers stay as they came.
"""
import bpy, bmesh, math, os, sys
from mathutils import Matrix, Quaternion, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bake_clip import bake, load, remove
from twist import drive, spread

body_path, skeleton_path, out_path, *clip_args = sys.argv[sys.argv.index('--') + 1:]
RIGID_HEAD = next((float(a.split('=')[1]) for a in clip_args if a.startswith('--rigid-head=')), None)
OWN_SHAPE = '--own-shape' in clip_args
clip_args = [a for a in clip_args if not a.startswith('--')]
SKIP = ('ik_', 'interaction', 'center_of_mass')

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 60
src, meshes = load(body_path)
mesh = meshes[0]
ref, _ = load(skeleton_path)

# --- the skeleton: the mannequin's rest pose in metres, with a real root bone, without helper bones
keep = [b.name for b in ref.data.bones if (b.name in src.data.bones or b.name.startswith('weapon_')) and not b.name.startswith(SKIP)]
rest = {n: (ref.matrix_world @ ref.data.bones[n].matrix_local, ref.data.bones[n].length * ref.matrix_world.median_scale) for n in keep}
up = {n: (ref.data.bones[n].parent.name if ref.data.bones[n].parent else 'root') for n in keep}

# --- the body: Tripo makes it 1 m tall, facing +X or -Y, whichever way it was exported. The mannequin faces -Y, its left is +X
new_head = {n: rest[n][0].translation.copy() for n in keep}
raw = {b.name: src.matrix_world @ b.head_local for b in src.data.bones}
size = new_head['head'].z / raw['head'].z
left = raw['thigh_l'] - raw['thigh_r']
base = Matrix.Scale(size, 4) @ Matrix.Rotation(-round(math.atan2(left.y, left.x) / (math.pi / 2)) * math.pi / 2, 4, 'Z')
old_head = {n: base @ p for n, p in raw.items()}

NEXT = {'pelvis': 'spine_01', 'spine_01': 'spine_02', 'spine_02': 'spine_03', 'spine_03': 'spine_04', 'spine_04': 'spine_05', 'spine_05': 'neck_01', 'neck_01': 'neck_02', 'neck_02': 'head'}
for s in 'lr':
    NEXT |= {f'clavicle_{s}': f'upperarm_{s}', f'upperarm_{s}': f'lowerarm_{s}', f'lowerarm_{s}': f'hand_{s}', f'thigh_{s}': f'calf_{s}', f'calf_{s}': f'foot_{s}'}
    for f in ('index', 'middle', 'ring', 'pinky'): NEXT |= {f'{f}_metacarpal_{s}': f'{f}_01_{s}', f'{f}_01_{s}': f'{f}_02_{s}', f'{f}_02_{s}': f'{f}_03_{s}'}
    NEXT |= {f'thumb_01_{s}': f'thumb_02_{s}', f'thumb_02_{s}': f'thumb_03_{s}'}

def palm(heads, s):
    along = (heads[f'middle_01_{s}'] - heads[f'hand_{s}']).normalized()
    across = heads[f'index_01_{s}'] - heads[f'pinky_01_{s}']
    across = (across - along * across.dot(along)).normalized()
    return Matrix((along, across, along.cross(across))).transposed()

def own_shape():
    """The joints of the body in the rest pose of the mannequin, with its own lengths."""
    ue = {n: rest[n][0].translation for n in keep}; turn, at = {}, {'pelvis': ue['pelvis'].copy()}
    for n in keep:   # parents come first
        p = up[n]
        if p in at:
            if n.startswith('weapon_'): at[n] = at[p] + ue[n] - ue[p]
            elif NEXT.get(p) == n: at[n] = at[p] + (ue[n] - ue[p]).normalized() * (old_head[n] - old_head[p]).length
            elif 'twist' in n: at[n] = at[p] + (ue[n] - ue[p]) * (old_head[NEXT[p]] - old_head[p]).length / (ue[NEXT[p]] - ue[p]).length
            else: at[n] = at[p] + turn[p] @ (old_head[n] - old_head[p])
        s = n[-1]; before = turn.get(p, Quaternion())
        if n in ('foot_l', 'foot_r'):
            a, b = old_head[f'ball_{s}'] - old_head[n], ue[f'ball_{s}'] - ue[n]; a.z = b.z = 0; turn[n] = a.rotation_difference(b)
        elif n == 'head': turn[n] = Quaternion()
        elif n in ('hand_l', 'hand_r'): turn[n] = (palm(ue, s) @ palm(old_head, s).transposed()).to_quaternion()
        elif n in NEXT: turn[n] = (before @ (old_head[NEXT[n]] - old_head[n])).rotation_difference(ue[NEXT[n]] - ue[n]) @ before
        else: turn[n] = before
    return at

if OWN_SHAPE:
    at = own_shape(); legs = at['pelvis'].z - (at['foot_l'].z + at['foot_r'].z) / 2 + (old_head['foot_l'].z + old_head['foot_r'].z) / 2
    more = new_head['pelvis'].z / legs; base = Matrix.Scale(more, 4) @ base
    old_head = {n: p * more for n, p in old_head.items()}; new_head = own_shape()

arm = bpy.data.objects.new('Skeleton', bpy.data.armatures.new('Skeleton'))
scene.collection.objects.link(arm); bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
root = arm.data.edit_bones.new('root'); root.head = (0, 0, 0); root.tail = (0, .2, 0)
for n in keep:
    b = arm.data.edit_bones.new(n); m, length = rest[n]
    b.head = new_head[n]; b.tail = new_head[n] + m.to_3x3().normalized().col[1] * max(length, .01)
    b.align_roll(m.to_3x3().normalized().col[2])
for n in keep: arm.data.edit_bones[n].parent = arm.data.edit_bones[up[n]]
bpy.ops.object.mode_set(mode='OBJECT')

rot, move, twist = {}, {}, {}
for bone in arm.data.bones:   # parents come first
    n = bone.name
    if n == 'root' or n not in old_head: continue
    parent = rot.get(bone.parent.name, Quaternion())
    stretch = Matrix.Identity(4); side = n[-1]
    if n in ('foot_l', 'foot_r', 'ball_l', 'ball_r'):
        d0 = old_head[f'ball_{side}'] - old_head[f'foot_{side}']; d1 = new_head[f'ball_{side}'] - new_head[f'foot_{side}']
        d0.z = d1.z = 0; q = d0.rotation_difference(d1)
        # the sole must stay on the floor whatever the height of the ankle
        z0, z1 = old_head[n].z, new_head[n].z
        if not OWN_SHAPE: stretch = Matrix.Scale(z1 / z0, 4, (0, 0, 1))
    elif n == 'head': q = Quaternion()
    elif n in ('hand_l', 'hand_r'): q = (palm(new_head, side) @ palm(old_head, side).transposed()).to_quaternion()
    elif n in NEXT:
        d0 = old_head[NEXT[n]] - old_head[n]; d1 = new_head[NEXT[n]] - new_head[n]
        q = (parent @ d0).rotation_difference(d1) @ parent
        if not OWN_SHAPE: stretch = Matrix.Scale(d1.length / d0.length, 4, d0.normalized())
    else:
        q = parent
        if 'twist' in n: move[n] = move[bone.parent.name]; rot[n] = q; continue
    rot[n] = q
    move[n] = Matrix.Translation(new_head[n]) @ q.to_matrix().to_4x4() @ stretch @ Matrix.Translation(-old_head[n])
for n, m in move.items(): arm.pose.bones[n]['from_raw'] = [v for row in m @ Matrix.Scale(base.median_scale, 4) for v in row]   # for armour placed on the raw body, 1 m tall and facing -Y
for s in 'lr':   # the forearm turns gradually from the elbow to the wrist
    axis = (new_head[f'hand_{s}'] - new_head[f'lowerarm_{s}']).normalized()
    q = rot[f'hand_{s}'] @ rot[f'lowerarm_{s}'].inverted()
    if q.w < 0: q.negate()
    twist[s] = (axis, 2 * math.atan2(Vector((q.x, q.y, q.z)).dot(axis), q.w))
    print('FOREARM TWIST', s, round(twist[s][1] * 57.3))

names = {g.index: g.name for g in mesh.vertex_groups}
near = {}   # Tripo leaves a vertex here and there without weights: it goes with one it hangs on
for e in mesh.data.edges:
    for a, b in (e.vertices, reversed(e.vertices)):
        if any(g.weight for g in mesh.data.vertices[b].groups): near[a] = b
for v in mesh.data.vertices:
    if not any(g.weight for g in v.groups) and v.index in near:
        for g in list(mesh.data.vertices[near[v.index]].groups): mesh.vertex_groups[g.group].add([v.index], g.weight, 'REPLACE')
world = mesh.matrix_world.copy(); points = []; loose = 0
for v in mesh.data.vertices:
    p = base @ world @ v.co; total = Vector(); weight = 0
    for g in v.groups:
        n = names[g.group]
        if n not in move or g.weight == 0: continue
        q = move[n] @ p
        if n.startswith('lowerarm'):
            s = n[-1]; axis, angle = twist[s]; a = new_head[f'lowerarm_{s}']; length = (new_head[f'hand_{s}'] - a).length
            t = min(1, max(0, (q - a).dot(axis) / length)); q = a + Quaternion(axis, angle * t) @ (q - a)
        total += q * g.weight; weight += g.weight
    if weight == 0: loose += 1; points.append(p)
    else: points.append(total / weight)
print('LOOSE VERTICES', loose, 'WEIGHTED TO', sorted({names[g.group] for v in mesh.data.vertices for g in v.groups if g.weight > .01} - set(keep)))
mesh.parent = None; mesh.matrix_world = Matrix.Identity(4)
for v, p in zip(mesh.data.vertices, points): v.co = (p.x, p.y, max(p.z, 0))   # flat soles on the floor
if mesh.data.shape_keys: raise SystemExit('unexpected shape keys')
if mesh.data.has_custom_normals:
    bpy.context.view_layer.objects.active = mesh; bpy.ops.mesh.customdata_custom_splitnormals_clear()
for f in mesh.data.polygons: f.use_smooth = OWN_SHAPE
mesh.modifiers.clear(); mesh.name = mesh.data.name = 'Body'
mod = mesh.modifiers.new('Skeleton', 'ARMATURE'); mod.object = arm; mesh.parent = arm

# --- fingers: Tripo spends a third of all triangles on noise there. Smooth it away, then keep a few flat facets
if not OWN_SHAPE:
    FINGERS = ('index_0', 'middle_0', 'ring_0', 'pinky_0', 'thumb_0')
    group_name = {g.index: g.name for g in mesh.vertex_groups}
    fingers = {v.index for v in mesh.data.vertices if sum(g.weight for g in v.groups if group_name[g.group].startswith(FINGERS)) > .5}
    near = {v.index: [] for v in mesh.data.vertices}
    for e in mesh.data.edges:
        a, b = e.vertices; near[a].append(b); near[b].append(a)
    co = [v.co.copy() for v in mesh.data.vertices]
    for step in range(60):   # Taubin: one step in, one slightly bigger step out, so that fingers do not get thin
        k = .5 if step % 2 == 0 else -.52
        co2 = {i: co[i] + (sum((co[j] for j in near[i]), Vector()) / len(near[i]) - co[i]) * k for i in fingers}
        for i, c in co2.items(): co[i] = c
    for i in fingers: mesh.data.vertices[i].co = co[i]
    bm = bmesh.new(); bm.from_mesh(mesh.data); before = len(bm.faces)
    finger_faces = sum(all(v.index in fingers for v in f.verts) for f in bm.faces); bm.free()
    want = 10 * 44   # ten fingers, about 44 triangles each
    group = mesh.vertex_groups.new(name='decimate'); group.add(sorted(fingers), 1, 'REPLACE')
    thin = mesh.modifiers.new('Thin', 'DECIMATE'); thin.vertex_group = 'decimate'; thin.vertex_group_factor = 1000; thin.ratio = max(.05, (before - finger_faces + want) / before)
    bpy.context.view_layer.objects.active = mesh
    while mesh.modifiers[0] != thin: bpy.ops.object.modifier_move_up(modifier='Thin')
    bpy.ops.object.modifier_apply(modifier='Thin'); mesh.vertex_groups.remove(mesh.vertex_groups['decimate'])
    for f in mesh.data.polygons: f.use_smooth = False
    print('FINGERS', finger_faces, 'of', before, 'faces, now', len(mesh.data.polygons), 'in all')

if RIGID_HEAD:
    for v in mesh.data.vertices:
        t = min(1, max(0, (v.co.z - RIGID_HEAD) / .03 + 1))   # 3 cm of transition at the neck
        if t == 0: continue
        for g in list(v.groups): mesh.vertex_groups[g.group].add([v.index], g.weight * (1 - t), 'REPLACE')
        old = next((g.weight for g in v.groups if mesh.vertex_groups[g.group].name == 'head'), 0)
        mesh.vertex_groups['head'].add([v.index], old + t, 'REPLACE')

spread(mesh, arm.data.bones); drive(arm)

zs = [v.co.z for v in mesh.data.vertices]; print('BODY', len(mesh.data.vertices), 'z', round(min(zs), 3), round(max(zs), 3))
remove(src); remove(ref)

# --- clips
mesh.hide_viewport = True   # bending the body on every frame would double the time
for text in clip_args:
    name, path = text.split('=', 1)
    bake(arm, name, path)
mesh.hide_viewport = False
made = {text.split('=')[0] for text in clip_args}   # the importer keeps its own copy of every clip
for a in list(bpy.data.actions):
    if a.name not in made: bpy.data.actions.remove(a)

scene.render.engine = 'CYCLES'; scene.cycles.device = 'GPU'; scene.cycles.preview_denoiser = 'OPENIMAGEDENOISE'
for view in ('ACES 2.0', 'ACES 2.0 SDR'):
    try: scene.view_settings.view_transform = view; break
    except TypeError: pass
print('VIEW', scene.view_settings.view_transform)
unit = scene.unit_settings; unit.system = 'METRIC'; unit.length_unit = 'CENTIMETERS'; unit.scale_length = 1
arm.animation_data.action = bpy.data.actions[clip_args[0].split('=')[0]]
arm.show_in_front = False; arm.data.display_type = 'WIRE'
scene.frame_start, scene.frame_end = 1, int(arm.animation_data.action.frame_range[1])
bpy.ops.file.pack_all()
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=out_path)
print('SAVED', len(arm.data.bones), 'bones')
