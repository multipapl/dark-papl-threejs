"""Everything we add to Blender for the game. One module for each panel, all in the "Dark Papl" tab.
The tab shows up only in the files of the project."""
from . import clips

MODULES = (clips,)

def register():
    for module in MODULES: module.register()

def unregister():
    for module in reversed(MODULES): module.unregister()
