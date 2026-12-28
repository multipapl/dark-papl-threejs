#!/bin/sh
# Icons of the items, one set like studio photographs, into public/assets/ui: sh tools/make-icons.sh
# ComfyUI has to run (the skill `comfy` says how). A new item: its pose in make_icons.py, its place in cut_icons.py, its words below.
# `sh tools/make-icons.sh cut` only cuts the pictures that are there. motes.png in assets-src/ui/icons is made by hand, with `image-krea`.
. "$(dirname "$0")/env.sh"
icons=assets-src/ui/icons; comfy="$HOME/.claude/skills/comfy/comfy.py"; python_comfy=/f/repositories/ComfyUI/python_embeded/python.exe
if [ "$1" != cut ]; then
  mkdir -p $icons/pose
  blender --python tools/make_icons.py -- "$project" || exit 1
  "$python_comfy" tools/cut_icons.py sheet || exit 1
  before="Turn these four objects into premium studio product photographs of real medieval props, one consistent set. Keep the same objects, the same shapes and outlines, the same positions, angles and perspective, floating on the same plain pure black background, no shadows on the background."
  after="Lighting: one large softbox from the upper left with a strong gradient from bright highlight to dark on every surface, warm fill, thin cool rim light on the right edges, rich contrast, every object clearly readable against black. Muted natural colours, slightly worn, sharp focus, fine material detail, photorealistic."
  paint() { python "$comfy" edit "$before $2 $after" $icons/art-$1.png --input $icons/sheet-$1.png --set magic=false shade_match=false || exit 1; }
  paint 0 "Top left, longsword seen from the hilt: polished steel blade with a central fuller and a long soft reflection fading from bright to dark grey, black leather grip, steel guard with a small ring at each end, round steel pommel. Top right, long axe: forged dark steel head with a bright honed edge, oiled ash handle, dark leather wrap at the end. Bottom left, bardiche: long curved steel blade, dark forged back and bright honed edge, steel socket, dark wooden pole. Bottom right, war hammer: head of aged bronze, smooth turned and rounded, two heavy bell shaped ends joined in the middle, golden highlights and dark recesses, oak handle, dark red leather wraps."
  paint 1 "Top left, fighting dagger: broad angular steel blade with a clipped point and a clean bevel, straight iron crossguard, dark horn handle with an iron cap. Top right, round shield seen at an angle: thick wooden planks with worn dark red paint, polished domed iron boss, riveted iron rim with visible thickness. Bottom left, small round flask: dark blood red glazed ceramic with soft glossy highlights, blackened iron bands, natural cork sealed with dark wax. Bottom right, long sharp splinter of smoky translucent crystal with clean facets and light inside."
  for n in 0 1; do python "$comfy" upscale "" $icons/art-$n-large.png --input $icons/art-$n.png --set size=2880 color=lab || exit 1; done
fi
"$python_comfy" tools/cut_icons.py cut
