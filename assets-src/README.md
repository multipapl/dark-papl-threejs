# Asset sources

Everything here except this file is ignored by git. The owner makes backups by hand when needed.

One asset is one folder: `assets-src/<category>/<asset-name>/`

    assets-src/characters/knight/
      knight.blend      the working file
      raw/              untouched output of a generator or a download
      textures/         textures used by the .blend

The exported file goes to `public/assets/<category>/<asset-name>.glb`.

Characters and weapons are rebuilt from `raw/` and exported by the scripts in `tools/`. Do not edit their
.blend files by hand: the next rebuild overwrites them.

`characters/clips/clips.blend` is the opposite, a working file edited by hand. All characters share one
skeleton, so all animations are there.

- N panel, Dark Papl tab: choose an animation and a weapon, "Save and send to the game" exports it.
- How a thing is held everywhere: move the empties `socket_weapon` and `socket_shield`.
- How it is held in one animation: key the bone `weapon_r` or `weapon_l` there. The raised shield is made so.
- When a move works: its markers, in the Dark Papl tab or under the keys in the Action Editor. A swing has `start`, `hit`,
  `hit_end`, `next` (the following move may begin) and `end`; `tools/blender/dark_papl/marks.py` lists the rest. "Speed in the game"
  makes the whole move faster, and Blender plays it at that speed too.
- A new animation: `sh tools/add-clip.sh <name> <file.FBX>`, then say when it plays in `src/characters/moves.ts`.
- The `_twist_` bones of the arms turn by themselves (`tools/twist.py`), so shoulders and wrists do not wring.
  Do not key them.
- Old copies are in `.old/`.

The tab is our add-on. To install it on a computer: Preferences, Get Extensions, Repositories, +, Add Local Repository,
Custom Directory `tools/blender` of this project; then switch on "Dark Papl Tools" in Add-ons. Blender runs it straight
from the project, so a change needs only a restart of Blender. Do not press Uninstall: that deletes the files here.

Rules:

- Categories: `characters`, `weapons`, `props`, `environment`, `audio`, `ui`, `concepts`. Create the folder with
  its first asset. Add a new category only when nothing fits, and list it here.
- Names are `kebab-case`. No `final`, `new`, `v2`: overwrite, or keep old versions in `raw/`.
- The game never loads anything from `assets-src/`.
- Exports are GLB, in metres, Y up, facing +Z, with the origin at the feet or the base.
- For downloaded assets, put the source link and license in `raw/SOURCE.md`.
