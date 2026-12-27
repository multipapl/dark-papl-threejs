"""Export the open weapon .blend for the game: its model, and its hitbox into src/hitboxes.json.

The hitbox is a capsule between the empties "hitbox_start" and "hitbox_end", their size is its radius. A shield has none.
"""
import bpy, json, os

def export(project):
    name = os.path.splitext(os.path.basename(bpy.data.filepath))[0]; out = f'{project}/public/assets/weapons/{name}.glb'
    ends = [bpy.data.objects.get(f'hitbox_{end}') for end in ('start', 'end')]
    if any(ends) and not all(ends): raise SystemExit('HITBOX: it needs both hitbox_start and hitbox_end')
    if all(ends):
        path = f'{project}/src/hitboxes.json'
        with open(path, encoding='utf-8') as file: known = json.load(file)
        places = [o.matrix_world.translation for o in ends]
        known[name] = {'start': [round(v, 4) + 0 for v in (places[0].x, places[0].z, -places[0].y)],
                       'end': [round(v, 4) + 0 for v in (places[1].x, places[1].z, -places[1].y)], 'radius': round(ends[0].empty_display_size, 4)}
        with open(path, 'w', encoding='utf-8', newline='\n') as file:
            file.write('{\n' + ',\n'.join(f'  {json.dumps(n)}: {json.dumps(h)}' for n, h in known.items()) + '\n}\n')
    for o in bpy.data.objects: o.select_set(o.type == 'MESH')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=out, export_animations=False, use_selection=True, export_image_format='JPEG', export_image_quality=90)
    print('WEAPON', name, os.path.getsize(out) // 1024, 'KB')

if __name__ == '__main__': export(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
