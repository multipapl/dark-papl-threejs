"""Where the hand holds the weapon in every frame of a swing between "hit" and "hit_end". The rules of the game move the
hitbox of the weapon along this path, so they see the same blade as the player without any models."""
import bpy, json
from mathutils import Matrix
from marks import NEEDED, SWING

def write(path):
    scene = bpy.context.scene; arm = bpy.data.objects['Skeleton']; socket = bpy.data.objects['socket_weapon']
    for o in bpy.data.objects:
        if o.type == 'MESH': o.hide_viewport = True   # bending the body would only cost time
    root = arm.pose.bones['root']; lines = []
    for name in (n for n, needed in NEEDED.items() if needed == SWING):
        action = bpy.data.actions[name]; arm.animation_data.action = action; arm.animation_data.action_slot = action.slots[0]
        frames = {m.name: m.frame for m in action.pose_markers}; places = []
        for frame in range(frames['hit'], frames['hit_end'] + 1):
            scene.frame_set(frame)
            # The game leaves out where the root bone goes, but not how it turns. It has Y up instead of Z.
            m = Matrix.Translation(-root.matrix.translation) @ arm.matrix_world.inverted() @ socket.matrix_world
            (x, y, z), q = m.translation, m.to_quaternion()
            places.append([round(v, 4) for v in (x, z, -y, q.x, q.z, -q.y, q.w)])
        lines.append(f'  {json.dumps(name)}: {json.dumps(places)}')
    with open(path, 'w', encoding='utf-8', newline='\n') as file: file.write('{\n' + ',\n'.join(lines) + '\n}\n')
