#!/bin/sh
# Render the HUD icons from the weapon .blend files (read only) into public/assets/ui: sh tools/make-icons.sh
. "$(dirname "$0")/env.sh"
blender --python tools/make_icons.py -- "$project"
