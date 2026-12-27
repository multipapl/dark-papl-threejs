"""Export the open level .blend for the game: everything in the collection LEVEL, with the custom properties.

  sh tools/export-level.sh bell-foundry

`marker` on an empty says what stands there: spawn, beacon, enemy, pickup, door, lift. The front is -Y.
`role` on a mesh: "visual" has no collision, "collider" is not drawn. Without it a mesh is both.
"""
import bpy, collections, os

def export(project):
    name = os.path.splitext(os.path.basename(bpy.data.filepath))[0]; out = f'{project}/public/assets/environment/{name}.glb'
    level = bpy.data.collections.get('LEVEL')
    if not level: raise SystemExit('LEVEL: there is no collection with this name')
    inside = set(level.all_objects)
    markers = [o for o in inside if 'marker' in o]
    if sum(o['marker'] == 'spawn' for o in markers) != 1: raise SystemExit('LEVEL: it needs exactly one spawn marker')
    ids = collections.Counter(o.get('id') for o in markers if o['marker'] in ('pickup', 'door', 'lift'))
    wrong = [str(i) for i, n in ids.items() if n > 1 or not i or i == 'change-me']
    if wrong: raise SystemExit(f'LEVEL: the save needs a different id on every pickup, door and lift: {", ".join(wrong)}')

    for o in inside: o.hide_viewport = False; o.hide_set(False)
    for o in bpy.context.view_layer.objects: o.select_set(o in inside)
    for o in markers: o.instance_type = 'NONE'   # the figures are only for Blender
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=out, export_animations=False, use_selection=True, export_extras=True, export_apply=True, export_lights=True,
                              export_import_convert_lighting_mode='COMPAT')   # or a lamp comes out hundreds of times too bright
    print('LEVEL', name, len(inside), 'objects', os.path.getsize(out) // 1024, 'KB')

if __name__ == '__main__': export(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
