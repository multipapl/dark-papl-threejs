"""Choose an animation and a weapon, move the marks of its moments, send everything to the game."""
import bpy, os, subprocess, tempfile
from .marks import FPS, NEEDED
from .project import root

def skeleton():
    found = bpy.data.objects.get('Skeleton')
    return found if found and found.animation_data and found.animation_data.action else None

def get_speed(scene): return skeleton().animation_data.action.get('speed', 1)

def set_speed(scene, value):
    skeleton().animation_data.action['speed'] = value
    show_speed(scene)

def show_speed(scene):   # Blender plays as fast as the game, the keys stay where they are
    scene.render.fps = FPS; scene.render.fps_base = 1 / get_speed(scene)

def play(scene, _):
    action = bpy.data.actions[scene.dark_papl_clip]; arm = skeleton()
    arm.animation_data.action = action
    if action.slots: arm.animation_data.action_slot = action.slots[0]
    scene.frame_start, scene.frame_end = (round(f) for f in action.frame_range)
    scene.frame_set(scene.frame_start)
    show_speed(scene)
    bpy.context.view_layer.objects.active = arm   # the Action Editor shows the marks of the active object

def weapons():
    socket = bpy.data.objects.get('socket_weapon')
    return socket.children if socket else ()

names = []   # Blender needs somebody to hold on to the texts of a list
def weapon_names(scene, _):
    names[:] = [(o.name, o.name, '') for o in weapons()]
    return names

def show_weapon(scene, _):
    for o in weapons(): o.hide_viewport = o.hide_render = o.name != scene.dark_papl_weapon

class DARK_PAPL_UL_clips(bpy.types.UIList):
    def draw_item(self, context, layout, data, item, icon, active_data, active_prop, index):
        layout.prop(item, 'name', text='', emboss=False)
        layout.label(text=f'{(item.frame_range[1] - item.frame_range[0]) / FPS:.2f} s')

class DARK_PAPL_OT_go(bpy.types.Operator):
    bl_idname = 'dark_papl.go'; bl_label = 'Show this frame'; bl_options = {'INTERNAL'}
    frame: bpy.props.IntProperty()

    def execute(self, context):
        context.scene.frame_set(self.frame); return {'FINISHED'}

class DARK_PAPL_OT_export_clips(bpy.types.Operator):
    bl_idname = 'dark_papl.export_clips'; bl_label = 'Save and send to the game'
    bl_description = 'Then reload the page of the game'

    @classmethod
    def poll(cls, context): return root() is not None

    def execute(self, context):
        bpy.ops.wm.save_mainfile()
        # Another Blender does it, so nothing changes here. Its own empty user folder keeps the add-ons safe.
        with tempfile.TemporaryDirectory() as empty:
            run = subprocess.run([bpy.app.binary_path, '--background', '--factory-startup', '--python-exit-code', '1', bpy.data.filepath,
                                  '--python', root() / 'tools/export_character.py', '--', 'clips',
                                  root() / 'public/assets/characters/clips.glb', root() / 'src/marks.json'],
                                 env={**os.environ, 'BLENDER_USER_RESOURCES': empty}, capture_output=True, text=True)
        if run.returncode:
            print(run.stdout, run.stderr)
            why = [line for line in (run.stdout + run.stderr).splitlines() if line.startswith('MARKS: ')]
            self.report({'ERROR'}, why[0] if why else 'The export failed, see the system console'); return {'CANCELLED'}
        self.report({'INFO'}, 'Sent. Reload the page of the game'); return {'FINISHED'}

class DARK_PAPL_PT_clips(bpy.types.Panel):
    bl_label = 'Clips'; bl_space_type = 'VIEW_3D'; bl_region_type = 'UI'; bl_category = 'Dark Papl'

    @classmethod
    def poll(cls, context): return root() is not None and skeleton() is not None

    def draw(self, context):
        layout, scene = self.layout, context.scene
        layout.template_list('DARK_PAPL_UL_clips', '', bpy.data, 'actions', scene, 'dark_papl_clip', rows=14)
        layout.operator('screen.animation_play', text='Play / pause', icon='PLAY')
        if weapons(): layout.prop(scene, 'dark_papl_weapon', text='Weapon')
        if bpy.path.basename(bpy.data.filepath) != 'clips.blend': return   # the game takes the clips from that file only
        action = skeleton().animation_data.action; needed = NEEDED.get(action.name)
        if needed:
            box = layout.box(); box.prop(scene, 'dark_papl_speed')
            marks = {m.name: m for m in action.pose_markers}; start = marks.get('start')
            for name in needed:
                row = box.row(align=True); mark = marks.get(name)
                if not mark: row.label(text=f'No marker "{name}"', icon='ERROR'); continue
                row.operator('dark_papl.go', text='', icon='PMARKER_ACT' if mark.frame == scene.frame_current else 'PMARKER').frame = mark.frame
                row.prop(mark, 'frame', text=name)
                if start: row.label(text=f'{(mark.frame - start.frame) / FPS / get_speed(scene):.2f} s')
        layout.operator('dark_papl.export_clips', icon='EXPORT')

CLASSES = (DARK_PAPL_UL_clips, DARK_PAPL_OT_go, DARK_PAPL_OT_export_clips, DARK_PAPL_PT_clips)
PROPERTIES = {
    'dark_papl_clip': bpy.props.IntProperty(name='Clip', update=play),
    'dark_papl_speed': bpy.props.FloatProperty(name='Speed in the game', min=.1, soft_min=.5, soft_max=2.5, step=5, get=get_speed, set=set_speed),
    'dark_papl_weapon': bpy.props.EnumProperty(name='Weapon', items=weapon_names, update=show_weapon),
}

def register():
    for c in CLASSES: bpy.utils.register_class(c)
    for name, prop in PROPERTIES.items(): setattr(bpy.types.Scene, name, prop)

def unregister():
    for name in PROPERTIES: delattr(bpy.types.Scene, name)
    for c in reversed(CLASSES): bpy.utils.unregister_class(c)
