import bpy, functools
from pathlib import Path

@functools.lru_cache
def _above(file):
    return next((folder for folder in Path(file).parents if (folder / 'tools/blender/dark_papl').is_dir()), None) if file else None

def root():
    """The folder of the game the open file belongs to, or None."""
    return _above(bpy.data.filepath)
