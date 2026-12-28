#!/bin/sh
# The picture library of the bought clips in the owner's vault: sh tools/clip-library.sh [part of a film's name, to film only those again]
# The first run puts all the clips of the pack on our skeleton. After changing the pack delete library.glb.
. "$(dirname "$0")/env.sh"
clips=assets-src/characters/clips
[ -f $clips/library.glb ] || blender $clips/clips.blend --python tools/map/library.py -- "$project/$clips/library.glb" || exit 1
node tools/map/library.mjs "$@"
