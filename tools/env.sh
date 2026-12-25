# Sourced by the build scripts. An empty user folder is a must: with --factory-startup alone, Blender deletes
# the libraries of the owner's add-ons.
cd "$(dirname "$0")/.." || exit 1
project=$(pwd -W 2>/dev/null || pwd)
BLENDER_USER_RESOURCES=$(mktemp -d); export BLENDER_USER_RESOURCES
blender() { "${BLENDER:-/c/Program Files (x86)/Steam/steamapps/common/Blender/blender.exe}" --background --factory-startup --python-exit-code 1 "$@"; }
