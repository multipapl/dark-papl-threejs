"""The "Clips" tab in the N panel of clips.blend: choose an animation and a weapon, move the marks of its moments,
send everything to the game."""
import bpy, os, subprocess, sys, tempfile

TOOLS = os.path.normpath(bpy.path.abspath('//../../../tools'))
GAME_FILE = os.path.normpath(bpy.path.abspath('//../../../public/assets/characters/clips.glb'))
MARKS_FILE = os.path.normpath(bpy.path.abspath('//../../../src/marks.json'))
if TOOLS not in sys.path: sys.path.insert(0, TOOLS)
from marks import FPS, NEEDED

def playing(): return bpy.data.objects['Skeleton'].animation_data.action

def get_speed(scene): return playing().get('speed', 1)

def set_speed(scene, value):
    playing()['speed'] = value
    show_speed(scene)

def show_speed(scene):   # Blender plays as fast as the game, the keys stay where they are
    scene.render.fps = FPS; scene.render.fps_base = 1 / get_speed(scene)

def play(scene, index):
    action = bpy.data.actions[index]; data = bpy.data.objects['Skeleton'].animation_data
    data.action = action
    if action.slots: data.action_slot = action.slots[0]
    scene.frame_start, scene.frame_end = (round(f) for f in action.frame_range)
    scene.frame_set(scene.frame_start)
    show_speed(scene)
    bpy.context.view_layer.objects.active = bpy.data.objects['Skeleton']   # the Action Editor shows the marks of the active object

def weapons(self=None, context=None):
    return [(o.name, o.name, '') for o in bpy.data.objects['socket_weapon'].children]

def show_weapon(scene, _):
    for o in bpy.data.objects['socket_weapon'].children: o.hide_viewport = o.hide_render = o.name != scene.clips_weapon

class CLIPS_UL_list(bpy.types.UIList):
    def draw_item(self, context, layout, data, item, icon, active_data, active_prop, index):
        layout.prop(item, 'name', text='', emboss=False)
        layout.label(text=f'{(item.frame_range[1] - item.frame_range[0]) / FPS:.2f} s')

class CLIPS_OT_go(bpy.types.Operator):
    bl_idname = 'clips.go'; bl_label = 'Show this frame'
    frame: bpy.props.IntProperty()

    def execute(self, context):
        context.scene.frame_set(self.frame); return {'FINISHED'}

class CLIPS_OT_export(bpy.types.Operator):
    bl_idname = 'clips.export'; bl_label = 'Save and send to the game'
    bl_description = 'Then reload the page of the game'

    def execute(self, context):
        bpy.ops.wm.save_mainfile()
        # Another Blender does it, so nothing changes here. Its own empty user folder keeps the add-ons safe.
        env = {**os.environ, 'BLENDER_USER_RESOURCES': tempfile.mkdtemp()}
        run = subprocess.run([bpy.app.binary_path, '--background', '--factory-startup', '--python-exit-code', '1', bpy.data.filepath,
                              '--python', os.path.join(TOOLS, 'export_character.py'), '--', 'clips', GAME_FILE, MARKS_FILE], env=env, capture_output=True, text=True)
        if run.returncode:
            print(run.stdout, run.stderr)
            why = [line for line in (run.stdout + run.stderr).splitlines() if line.startswith('MARKS: ')]
            self.report({'ERROR'}, why[0] if why else 'The export failed, see the system console'); return {'CANCELLED'}
        self.report({'INFO'}, 'Sent. Reload the page of the game'); return {'FINISHED'}

class CLIPS_PT_panel(bpy.types.Panel):
    bl_label = 'Clips'; bl_space_type = 'VIEW_3D'; bl_region_type = 'UI'; bl_category = 'Clips'

    def draw(self, context):
        layout, scene = self.layout, context.scene
        layout.template_list('CLIPS_UL_list', '', bpy.data, 'actions', scene, 'clips_index', rows=14)
        layout.operator('screen.animation_play', text='Play / pause', icon='PLAY')
        layout.prop(scene, 'clips_weapon', text='Weapon')
        action = playing(); needed = NEEDED.get(action.name)
        if needed:
            box = layout.box(); box.prop(scene, 'clips_speed')
            marks = {m.name: m for m in action.pose_markers}; start = marks.get('start')
            for name in needed:
                row = box.row(align=True); mark = marks.get(name)
                if not mark: row.label(text=f'No marker "{name}"', icon='ERROR'); continue
                row.operator('clips.go', text='', icon='PMARKER_ACT' if mark.frame == scene.frame_current else 'PMARKER').frame = mark.frame
                row.prop(mark, 'frame', text=name)
                if start: row.label(text=f'{(mark.frame - start.frame) / FPS / get_speed(scene):.2f} s')
        layout.operator('clips.export', icon='EXPORT')

def register():
    # Registered again after every opening of the file: drop what the last one left.
    for c in CLASSES:
        old = getattr(bpy.types, c.__name__, None)
        if old: bpy.utils.unregister_class(old)
        bpy.utils.register_class(c)
    bpy.types.Scene.clips_index = bpy.props.IntProperty(name='Clip', update=lambda scene, _: play(scene, scene.clips_index))
    bpy.types.Scene.clips_speed = bpy.props.FloatProperty(name='Speed in the game', min=.1, soft_min=.5, soft_max=2.5, step=5, get=get_speed, set=set_speed)
    bpy.types.Scene.clips_weapon = bpy.props.EnumProperty(items=weapons, update=show_weapon)

CLASSES = (CLIPS_UL_list, CLIPS_OT_go, CLIPS_OT_export, CLIPS_PT_panel)
register()
