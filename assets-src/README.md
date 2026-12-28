# Asset sources

Everything here except this file is ignored by git. The owner makes backups by hand when needed.

One asset is one folder: `assets-src/<category>/<asset-name>/`

    assets-src/characters/knight/
      knight.blend      the working file
      raw/              untouched output of a generator or a download
      textures/         textures used by the .blend

The exported file goes to `public/assets/<category>/<asset-name>.glb`.

Characters are rebuilt from `raw/` and exported by the scripts in `tools/`. Do not edit their .blend files by hand: the
next rebuild overwrites them.

A weapon is made from `raw/` once (`tools/build-weapons.sh`; the bardiche was modelled by `glaive/model.py`), then its .blend is a working file. Its hitbox is a capsule
between the empties `hitbox_start` and `hitbox_end`. In the N panel, Dark Papl tab: its radius and "Save and send to the game".

`characters/clips/clips.blend` is the opposite, a working file edited by hand. All characters share one
skeleton, so all animations are there.

- N panel, Dark Papl tab: choose an animation and a weapon, "Save and send to the game" exports it.
- How a thing is held everywhere: move the empties `socket_weapon` and `socket_shield`.
- How it is held in one animation: key the bone `weapon_r` or `weapon_l` there. The raised shield is made so.
- When a move works: its markers, in the Dark Papl tab or under the keys in the Action Editor. A swing has `start`, `hit`,
  `hit_end`, `next` (the following move may begin) and `end`, optionally `chain` (where it starts when it comes out of
  another blow or a roll) and `move` (from where a held stick walks out); `tools/marks.py` lists the rest. "Speed in the game"
  makes the whole move faster, and Blender plays it at that speed too.
- A new animation: `sh tools/add-clip.sh <name> <file.FBX>`, then say when it plays: a swing in a move set of `src/items.ts`,
  anything else in `src/characters/moves.ts`.
- The body goes where the root bone of a move goes, and only there: a swing with a step needs the root to travel. A clip
  made on the spot gets its root from the planted foot, in Blender.
- A walk or run (`walk`, `run`, `guard_walk`, `walk_2h`, `run_2h`, each with `_f`, `_b`, `_l`, `_r`, and `_bl`, `_br`: sideways with the hips
  turned back; `sprint` and `sprint_2h` only `_f`) is one loop on the spot that starts and ends in the same pose.
  The export measures how far it really goes and the game steps at that rate, so a new clip needs no numbers. "feet, m/s" on the
  debug panel below "speed, m/s" means the clip is too slow for that speed.
- The clips of the pack "Simple Sword and Shield" are in `characters/clips/raw/simple-sword-shield/`, `import.py` there says how they came in.
- The `_twist_` bones of the arms turn by themselves (`tools/twist.py`), so shoulders and wrists do not wring.
  Do not key them.
- Old copies are in `.old/`.

`environment/<zone>/<zone>.blend` is a level, a working file edited by hand. Everything in the collection `LEVEL` goes to the
game, by "Save and send to the game" in the Dark Papl tab or `sh tools/export-level.sh <zone>`.

- A mesh is seen and solid. With the property `role` it is only one of them: `visual` or `collider`. Stairs are a `visual`
  with a smooth ramp inside, a `collider`, so nobody shakes on the steps. Move the stairs and the ramp goes along.
- Things of the game are markers, empties with the property `marker`: `spawn`, `beacon`, `enemy`, `pickup`, `door`, `lift`. The nose
  of the figure (-Y) is the front. Copy one, or drag it from the Asset Browser, "Current File".
- `enemy`: `kind` (sentry, dummy), `body` (hood, charcoal, paper), `weapon` (sword, thorn, maul, axe, glaive), `shards`.
  `pickup`: `weapon`, or `consumable` and `count`.
- `door` and `lift` move the meshes that are their children up by `rise` metres. A door opens only from its front.
- A lift starts at the top, with `starts` = `down` at the bottom.
- `id` of a pickup, door or lift is in the save: every one has its own, and an old one is never used again.
- Point lights go to the game as they are. Give a lamp a custom distance, or it shines through walls.
- The name of a material says what it is: `lamp` and `moving` get no stone from `src/world/stone.ts`, `rock` and `far` get baked
  light with little detail. Colour and roughness come from Blender. The one texture of the stone is made by `environment/stone/make.py`.

The light of a level is baked by `sh tools/bake-level.sh <zone>`, about a minute on the RTX 3090. It works on the saved file, does not change it, and
sends the level too. In the bake: the sky, and what bounces from the sky, the sun, the lamps and the fire. Not in it: the light
that comes straight from the sun, the lamps and the fire, the game draws that with its shadows. Doors and lifts are not in it either.

- Bake again after moving a wall or a lamp, and after changing the sun, the sky (`src/config.ts`) or the fire (`src/world/beacon.ts`).
- "Save and send to the game" sends a level without baked light. The game then measures the light itself, rougher and
  brighter. It does the same, with a warning in the console, when the sun, the sky or the fire changed after the bake.
- A mesh may have one UV map of its own, the second is made for the light.

The tab is our add-on "Dark Papl Tools", `F:/repositories/addons/dark-papl-tools`.

Rules:

- Categories: `characters`, `weapons`, `props`, `environment`, `audio`, `ui`, `concepts`. Create the folder with
  its first asset. Add a new category only when nothing fits, and list it here.
- Names are `kebab-case`. No `final`, `new`, `v2`: overwrite, or keep old versions in `raw/`.
- The game never loads anything from `assets-src/`.
- Exports are GLB, in metres, Y up, facing +Z, with the origin at the feet or the base.
- For downloaded assets, put the source link and license in `raw/SOURCE.md`.
