#!/bin/sh
# Bake the light of a level and send both to the game: sh tools/bake-level.sh bell-foundry
. "$(dirname "$0")/env.sh"
LIGHT=$(node -e "import('./src/world/baked-light.ts').then((m) => console.log(JSON.stringify(m.lightSources())))") || exit 1
export LIGHT
blender "assets-src/environment/$1/$1.blend" --python tools/bake_level.py
