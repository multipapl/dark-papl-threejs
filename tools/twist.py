"""Spread the twist of an arm along its length, so that a shoulder or a wrist does not wring like a towel.

The mannequin has helper bones for this. Unreal turns them while the game runs, the clips do not contain it.
Here drivers turn them, so it is visible in Blender with any animation, and the export writes it into the clips.
"""

def _parts(bones):
    """Each half of an arm: its bone, the bone at its far end, the two helpers from the near one to the far one."""
    for s in 'lr':
        for part, end in (('upperarm', 'lowerarm'), ('lowerarm', 'hand')):
            start = bones[f'{part}_{s}'].head_local; along = bones[f'{end}_{s}'].head_local - start
            helpers = sorted((f'{part}_twist_{i}_{s}' for i in ('01', '02')), key=lambda n: (bones[n].head_local - start).dot(along))
            yield part, s, start, along, helpers

def drive(arm):
    """At the shoulder the skin takes nothing of the turn of the upper arm, at the wrist all the turn of the hand."""
    for part, s, _, _, (near, far) in _parts(arm.data.bones):
        turning, shares = (f'upperarm_{s}', (-1, -.5)) if part == 'upperarm' else (f'hand_{s}', (.5, 1))
        for name, share in zip((near, far), shares):
            bone = arm.pose.bones[name]; bone.matrix_basis.identity(); bone.rotation_mode = 'XYZ'
            bone.driver_remove('rotation_euler', 0)
            driver = bone.driver_add('rotation_euler', 0).driver
            var = driver.variables.new(); var.name = 't'; var.type = 'TRANSFORMS'
            target = var.targets[0]; target.id = arm; target.bone_target = turning
            target.transform_type = 'ROT_X'; target.rotation_mode = 'SWING_TWIST_X'; target.transform_space = 'LOCAL_SPACE'
            # A joint turns much further one way than the other: count from -240 to 120 degrees, or half of the turn jumps at 180.
            driver.expression = f'{share} * (t - 2 * pi * floor((t + 4 * pi / 3) / (2 * pi)))'
            if not driver.is_simple_expression: raise SystemExit('Blender would block this driver')

def spread(mesh, bones):
    """Hand the weights of each half of an arm over to the bones along it."""
    for part, s, start, along, helpers in _parts(bones):
        main = f'{part}_{s}'; order = [*helpers, main] if part == 'upperarm' else [main, *helpers]
        groups = [mesh.vertex_groups.get(n) or mesh.vertex_groups.new(name=n) for n in order]
        mine = {g.index for g in groups}
        for v in mesh.data.vertices:
            weight = sum(g.weight for g in v.groups if g.group in mine)
            if not weight: continue
            t = min(1, max(0, ((v.co - start).dot(along) / along.length_squared - .1) / .8)) * 2
            for i, group in enumerate(groups): group.add([v.index], weight * max(0, 1 - abs(t - i)), 'REPLACE')
    for v in mesh.data.vertices:   # a game file holds four bones for a vertex
        kept = sorted(((g.weight, g.group) for g in v.groups), reverse=True); total = sum(w for w, _ in kept[:4])
        for i, (w, g) in enumerate(kept):
            if i < 4 and w: mesh.vertex_groups[g].add([v.index], w / total, 'REPLACE')
            else: mesh.vertex_groups[g].remove([v.index])
