#!/bin/sh
# Rebuild one character .blend from its raw files and export it for the game:
#   sh tools/build-character.sh mannequin mannequin-ash-p1-rig.fbx
#   sh tools/build-character.sh hood hood-p1-rig.fbx --rigid-head=1.5
name=$1; body=$2; shift 2
. "$(dirname "$0")/env.sh"
here="$project/assets-src/characters"; clips="$here/clips/raw"
blender --python tools/fit_to_skeleton.py -- "$here/$name/raw/model/$body" "$clips/A_U_Idle.FBX" "$here/$name/$name.blend" "$@" \
  idle="$clips/A_U_Idle.FBX" run="$clips/A_Jog_Fwd.FBX" &&
blender "$here/$name/$name.blend" --python tools/export_character.py -- body "$project/public/assets/characters/$name.glb"
