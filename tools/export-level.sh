#!/bin/sh
# Send a level to the game without opening Blender: sh tools/export-level.sh bell-foundry
. "$(dirname "$0")/env.sh"
blender "assets-src/environment/$1/$1.blend" --python tools/export_level.py
