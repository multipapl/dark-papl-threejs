#!/bin/sh
# Add an animation made for the UE5 mannequin to clips.blend and send it to the game. Close the file in Blender first.
#   sh tools/add-clip.sh kick assets-src/characters/clips/raw/A_Kick.FBX
name=$1; file=$(realpath "$2") || exit 1
. "$(dirname "$0")/env.sh"
here="$project/assets-src/characters/clips"
mkdir -p "$here/.old"; n=$(ls "$here/.old" | wc -l)
cp "$here/clips.blend" "$here/.old/clips_backup_$(printf %03d $((n + 1))).blend" || exit 1
blender "$here/clips.blend" --python tools/add_clip.py -- "$name" "$(cygpath -m "$file" 2>/dev/null || echo "$file")" &&
blender "$here/clips.blend" --python tools/export_character.py -- clips "$project/public/assets/characters/clips.glb" "$project/src/marks.json"
