#!/bin/sh
# Rebuild one character .blend from its raw files, from the project root:
#   sh tools/build-character.sh mannequin mannequin-ash-p1-rig.fbx
cd "$(dirname "$0")/.." || exit 1
here=$(pwd -W 2>/dev/null || pwd)/assets-src/characters; clips="$here/mannequin/raw/clips"
"${BLENDER:-/c/Program Files (x86)/Steam/steamapps/common/Blender/blender.exe}" --background --factory-startup \
  --python tools/fit_to_skeleton.py -- "$here/$1/raw/model/$2" "$clips/A_U_Idle.FBX" "$here/$1/$1.blend" \
  idle="$clips/A_U_Idle.FBX" run="$clips/A_Jog_Fwd.FBX" roll="$clips/A_EvadeForward.FBX" \
  roll_long="$clips/A_RollUE5.FBX" light1="$clips/A_Attack_PrimaryA.FBX"
