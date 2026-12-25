# Asset sources

Everything here except this file is ignored by git. The owner makes backups by hand when needed.

One asset is one folder: `assets-src/<category>/<asset-name>/`

    assets-src/characters/knight/
      knight.blend      the working file
      raw/              untouched output of a generator or a download
      textures/         textures used by the .blend

The exported file goes to `public/assets/<category>/<asset-name>.glb`.

Characters, clips and weapons are rebuilt from `raw/` and exported by the scripts in `tools/`. Do not edit
their .blend files by hand: the next rebuild overwrites them. All characters share one skeleton, so all
animations are one asset, `characters/clips`. Add a clip in `tools/build-clips.sh` and say when it plays in
`src/characters/moves.ts`.

Rules:

- Categories: `characters`, `weapons`, `props`, `environment`, `audio`, `ui`, `concepts`. Create the folder with
  its first asset. Add a new category only when nothing fits, and list it here.
- Names are `kebab-case`. No `final`, `new`, `v2`: overwrite, or keep old versions in `raw/`.
- The game never loads anything from `assets-src/`.
- Exports are GLB, in metres, Y up, facing +Z, with the origin at the feet or the base.
- For downloaded assets, put the source link and license in `raw/SOURCE.md`.
