"""The "Clips" tab in the N panel of clips.blend: choose an animation, choose a weapon, send everything to the game."""
import bpy, os, subprocess, tempfile

TOOLS = os.path.normpath(bpy.path.abspath('//../../../tools'))
GAME_FILE = os.path.normpath(bpy.path.abspath('//../../../public/assets/characters/clips.glb'))

def play(scene, index):
    action = bpy.data.actions[index]; data = bpy.data.objects['Skeleton'].animation_data
    data.action = action
    if action.slots: data.action_slot = action.slots[0]
    scene.frame_start, scene.frame_end = (round(f) for f in action.frame_range)
    scene.frame_set(scene.frame_start)

def weapons(self=None, context=None):
    return [(o.name, o.name, '') for o in bpy.data.objects['socket_weapon'].children]

def show_weapon(scene, _):
    for o in bpy.data.objects['socket_weapon'].children: o.hide_viewport = o.hide_render = o.name != scene.clips_weapon

class CLIPS_UL_list(bpy.types.UIList):
    def draw_item(self, context, layout, data, item, icon, active_data, active_prop, index):
        layout.prop(item, 'name', text='', emboss=False)
        layout.label(text=f'{(item.frame_range[1] - item.frame_range[0]) / context.scene.render.fps:.2f} s')

class CLIPS_OT_export(bpy.types.Operator):
    bl_idname = 'clips.export'; bl_label = 'Save and send to the game'
    bl_description = 'Then reload the page of the game'

    def execute(self, context):
        bpy.ops.wm.save_mainfile()
        # Another Blender does it, so nothing changes here. Its own empty user folder keeps the add-ons safe.
        env = {**os.environ, 'BLENDER_USER_RESOURCES': tempfile.mkdtemp()}
        run = subprocess.run([bpy.app.binary_path, '--background', '--factory-startup', '--python-exit-code', '1', bpy.data.filepath,
                              '--python', os.path.join(TOOLS, 'export_character.py'), '--', 'clips', GAME_FILE], env=env, capture_output=True, text=True)
        if run.returncode:
            print(run.stdout, run.stderr); self.report({'ERROR'}, 'The export failed, see the system console'); return {'CANCELLED'}
        self.report({'INFO'}, 'Sent. Reload the page of the game'); return {'FINISHED'}

class CLIPS_PT_panel(bpy.types.Panel):
    bl_label = 'Clips'; bl_space_type = 'VIEW_3D'; bl_region_type = 'UI'; bl_category = 'Clips'

    def draw(self, context):
        layout, scene = self.layout, context.scene
        layout.template_list('CLIPS_UL_list', '', bpy.data, 'actions', scene, 'clips_index', rows=14)
        layout.operator('screen.animation_play', text='Play / pause', icon='PLAY')
        layout.prop(scene, 'clips_weapon', text='Weapon')
        layout.operator('clips.export', icon='EXPORT')

def register():
    # Registered again after every opening of the file: drop what the last one left.
    for c in CLASSES:
        old = getattr(bpy.types, c.__name__, None)
        if old: bpy.utils.unregister_class(old)
        bpy.utils.register_class(c)
    bpy.types.Scene.clips_index = bpy.props.IntProperty(name='Clip', update=lambda scene, _: play(scene, scene.clips_index))
    bpy.types.Scene.clips_weapon = bpy.props.EnumProperty(items=weapons, update=show_weapon)

CLASSES = (CLIPS_UL_list, CLIPS_OT_export, CLIPS_PT_panel)
register()
