#!/bin/sh
# Make a .blend for every weapon that has only a raw file, and export it for the game: sh tools/build-weapons.sh
. "$(dirname "$0")/env.sh"
# name:height in metres:where the hand holds it, as a part of the height:turn around the vertical axis, degrees
blender --python tools/fit_weapon.py -- "$project" \
  sword:1.25:0.165:0 thorn:0.64:0.2:180 maul:1.3:0.2:0 axe:1.15:0.27:0 shield:0.75:0.5:0
