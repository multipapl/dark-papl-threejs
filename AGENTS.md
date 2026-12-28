# Dark Papl

A souls-like action game in the browser, built with three.js. A pet project: the point is to
explore what 3D on the web can do and to enjoy the process. No commercial goal, no deadline.

The repository on GitHub is `multipapl/dark-papl-threejs`; the local folder may have another name.

## What we are making

The feel and mechanics of a classic souls-like: stamina, dodge roll, lock-on, weighty melee,
parry, checkpoints that respawn enemies, losing and recovering currency on death.

The game itself is original: its own name, world, characters, enemies, levels, art, UI and music.
Mechanics are fair to study in other games. Their content is not to be copied, neither by hand nor
through generation prompts.

Nothing beyond "Current state" is designed yet. Do not build ahead: add a system when we get to it.

## Current state

Playable in the Bell Foundry, a blockout for trying things out and not a real location: full melee combat, enemies, and the loop around it (earn
motes, die, go back for them, level up at a beacon, saved between visits), five weapons, thrown
shards, pickups and an equipment menu. Realistic PBR weapons, three realistic characters
(on the test ground, still with the moves of a sentry), the rest paper-like placeholders, and mostly placeholder animations. Basic
spatial sound effects and ambience (generated takes, many still to be redone). The numbers of weapons are placeholders, nothing is balanced yet.

`docs/mechanics.md` lists every mechanic that is done. Keep it
up to date when a mechanic is finished, with a way to try it: the owner does not want to miss things
that already exist. Also add new controls to the list in `src/game-menus.ts`. `docs/glossary.md` lists every invented name: all are
placeholders, add each new one there.

## Working with the owner

- The owner drops thoughts while work is going on. They need no separate reply: act on what is
  actionable now. Write down only what is settled, briefly. Loose ideas are not rules: do not turn
  them into documentation.
- This file is the single entry point for every agent (Claude, Codex, anything else). Do not add
  CLAUDE.md or other per-tool copies.
- Commit each finished, checked stage without asking, not every small edit. Push less often, when a
  few stages have added up or the owner asks.

## The board

`docs/` is an Obsidian vault. Only `mechanics.md` and `glossary.md` are in git. The rest is private to this machine:
the board `Board.canvas` (JSON, the plan and the only list of what comes next), notes, `images/` for references. All in simple
English, only what explains something to the owner (how to try a card) is in Ukrainian. No empty sections for what does not exist yet.

- Columns are groups, a card belongs to the one it lies in: Ideas, Next, Doing, Try, Done. The order of Next is the owner's.
- Only the agent who talks with the owner edits the board, workers do not. Read it at the start of a session and before every write:
  the owner moves cards, writes into them and leaves new ones anywhere.
- Finished work goes to Try with how to try it and what to tell. Only the owner moves a card to Done. With five cards in
  Try start nothing new.
- `Map.canvas` shows what the game has: characters, weapons, levels, interface, enemies, moves, key sounds, the level, with films of the real thing. It is made by
  `node tools/map/make.mjs` (under a minute): run it when any of that changed, never edit its cards by hand. Cards the owner added
  there stay, and so do the places they gave to the others.
- `Clip library.canvas` shows every clip of the bought pack, a series in a row, what plays in the game in green: `sh tools/clip-library.sh`.
  When a clip of the pack comes into the game, add it to `IN_GAME` in `tools/map/library.mjs` and run it again.
- Every step of work on the look is kept in pictures, for a recap later: `tools/steps.mjs` adds a column to `Light against Cycles.canvas`
  (Cycles on the left, then each step to the right, a view is a row). It is the only board of the light: no separate before and after. Never delete pictures from `docs/images/<look>/steps/`.
- The owner likes the board neat and does not want to do it by hand: after they moved cards run `node tools/board.mjs` (colours by
  column, even gaps; Done is wide and lies in rows: fight, world, effects, interface, each grows to the right), and turn the how-to-try of a card in Done into a line about how it ended.
- A card is a few lines. What needs more gets a file, shown on the board as a file card.
- Delete nothing: what is old goes to a second board, `Archive.canvas`. No dates, priorities, tags or estimates.

## Decisions

- **Gamepad first.** The owner plays on a DualSense. Keyboard + mouse must always work too, because
  it is quicker for testing. The mechanics are identical on both.
- **The dodge roll goes in any direction** the stick points, also while locked on. Never snap it to
  four directions: that is the one thing about the first Dark Souls we deliberately do not take.
- **The gamepad layout is the classic souls one** (table below).
- **No Git LFS.** Assets stay local and out of git, the owner backs them up by hand.
- **One continuous world**, zones joined by paths and shortcuts. Each zone is its own
  .blend, modelled around its own origin. `world.blend` links them all and is the only place that
  says where a zone stands. Each zone is exported separately, so it can be loaded on its own later.
  Do not build streaming until a real scene needs it.
- **Levels are made in Blender** and exported one way, Blender to game. Markers (spawn, enemy,
  checkpoint) are empties with custom properties, a workflow the owner knows from other projects.
  The markers are ready-made assets in the Asset Browser with the properties already filled in, not an
  add-on. `assets-src/README.md` says how a level is made. There is one zone, so no `world.blend` yet.
- **One combat system for everyone**, the useful idea of Unreal's Gameplay Ability System without its
  machinery. The player and enemies are the same `Fighter`; attacks and stats are data in
  `config.ts`. Add effects or tags only when a real mechanic needs them.
- **Enemy attacks must be readable**: a person needs about 0.35 s to react and let the button go. A
  test in `fighter.test.ts` checks that such a reaction dodges every blow of every weapon, and the whole combo, in any direction.
- **Walking aside does not save from an enemy's blow.** It turns after its target (`aimAt` of the intent) until `commit` s before
  the blade, at most `turn` rad/s (a heavy weapon slower), a little ahead of them (`lead`), in `FIGHTERS`. A dodge is not
  followed. The player's own aim is `COMBAT.aimPart`.
- **An enemy's back can be reached in a fight.** After a swing it does not turn for `ENEMY.rest`, then at most `pivot` rad/s:
  slow enough for a backstab after a roll past it, too fast to be circled for ever.
- **The owner describes feel in words**, the agent turns it into numbers. Keep only a handful of
  controls on the debug panel, for what is being tried right now.
- **The dead are limp bodies**, physics and not a pose made by code: the start of the `death` clip, then capsules on joints.
  A corpse stays until the enemies come back, and legs drag it along. It never blocks, slows or throws anybody.
  Weapons and shields have no physics, in a dead hand either: that they poke through a wall or a floor is accepted.
- **Real animations with root motion**, not poses made by code: the movement of a roll or a swing
  comes from the clip itself. Sources to try: AI motion capture, or a generated video used as
  reference for hand keys in Blender. The body moves by the root bone of the clip (a dodge keeps
  the shape and takes its length from the panel). The clips we have now are placeholders.
- **3D work happens in Blender, not in the game.** Clips, poses and the way things are held are edited in
  `clips.blend`, which is the owner's working file. The game plays what is there: do not add offsets or poses
  in code. A pose that needs two clips mixed gets baked into a clip of its own.
- **One skeleton for every humanoid: the Unreal Engine 5 mannequin.** Most ready combat clips already use
  it, and Tripo can rig to it. Clips made for another skeleton are retargeted to it in Blender.
  Placeholder clips came from an Unreal course; check their licences before anything is published.
- **First the feel of the classic, then our own.** We bring the base mechanics to where the genre's best stand, one good fight
  first, and only then throw out, add and change.
- **A held strong attack is the same swing, heavier to lift**: its first part goes slower (`COMBAT.chargePart`, `chargeSlowest`), the rest at
  the usual speed. No pose of its own, no stop, no glow: the owner rejected those.
- **No acrobatics.** Bodies move and fall as fast as real ones do. The owner turned down the pack's second execution, a jump onto the
  lying victim. The clips of the pack fall far too fast: measure the hips, and slow a fall down when it is baked.
- **No lore and no setting yet.** Now we make a low-cost version of the classic. "Bell Foundry", "motes" and the like are only working
  names, not a theme to design from. Ideas are welcome: propose them to the owner in a line, and build on one only after they took it.
  When they turn one down, everything that grew out of it goes too, also from the briefs of work already running.
- **Few animations, each polished.** Three move sets for weapons and no more: balanced, slow and heavy, quick and light. A move
  set may have any number of weapons that look different. Variety comes from situations, enemies, levels and the world, not
  from the number of moves.
- **Clips come from the bought pack first** (`raw/simple-sword-shield`): one author, so moves look of one piece. Another source only for what it does not have.
- **The setting is realistic**, not stylised: materials, light, fire, proportions. What looks like a cartoon is a placeholder.
- **A cold world with warm accents.** What the player should notice is warm.
- **A pickup is seen from any distance.** If it should be hidden, the level hides it: a column, a wall, a corner.
- **Dropped consumables vanish** when the enemies come back (a rest, a death). A key item that was dropped never does, until it is taken.
- **Cycles is the reference for the picture.** A look is first made in Cycles, from the cameras of the game, and the game is then
  brought as near to it as the frame time allows. Compare on the whole of the owner's screen, 3840x2160: a smaller picture hides the flaws.
- **The game is drawn at 2560x1440**, not at 4K (`PICTURE.pixels`), and the screen enlarges it. Frame times are for that size on an RTX 3090. Weak
  hardware is not a goal now.
- **Light is fully live, nothing of it is baked.** The owner wants a level to have its right light as soon as it is exported, and lamps that can go
  out in the middle of the game. Shadows are sharp near the player. Cycles stays the reference only. The last baked version is the tag `baked-light`.
- **The camera never shakes and nothing is laid over the screen when somebody is hurt.** A blow gets its weight from the world: blood, dust, sparks,
  marks. A trail behind a weapon is a faint smear of the metal, never a glowing band.
- **Look matters as much as feel**, but it comes after the base mechanics.
- **Weapons look real, not cartoonish**: PBR, metal that shines, wood that is wood, true proportions, a grip that fits the
  hand. The paper-like characters, Thorn and the Bell Maul are older placeholders.

## Controls

| Action | DualSense | Keyboard + mouse | Status |
| --- | --- | --- | --- |
| Move, slight tilt walks | Left stick | WASD | done |
| Camera | Right stick | Mouse | done |
| Roll, backstep when standing | Tap Circle | Space, on press | done |
| Sprint | Hold Circle | Hold Shift | done |
| Lock on, or centre the camera | R3 | Q | done |
| Switch target | Right stick flick | Wheel | done |
| Light attack | R1 | Left button | done |
| Strong attack, hold for a heavier one | R2 | F | done |
| Block | L1 | Right button | done |
| Parry | L2 | C | done |
| Use item (tonic) | Square | R | done |
| Interact, choose in a menu | Cross | E | done |
| Move in a menu / leave it | D-pad or left stick / Circle | Arrows or W S / Backspace | done |
| Both hands on the weapon | Triangle | | off: no clips where both hands hold it. The rules and the `_2h` clips are still there |
| Next weapon / next item | D-pad right / down | X / V | done |
| Next spell / left hand | D-pad up / left | | |
| Equipment menu, the world keeps going | Options | I | done |
| Debug panel | | ` | done |

Empty keyboard cells are chosen when the action is built.

## Debug panel

A live tool, not a settings menu: it holds only what is being tuned right now.

- `src/debug/menu.ts` lists the controls. Add and delete lines there freely. When you build a
  mechanic, add its numbers; when it is settled, remove them.
- `src/debug/panel.ts` and `panel.css` are the frame and the one visual standard. No per-control
  styling.
- Sliders edit the objects in `src/config.ts` directly. One folder per config object, same name.
- Values that change by themselves go to the `Monitor` folder as read-only rows.
- "Copy changes" gives the owner lines like `CHARACTER.moveSpeed: 4 -> 7`. When they paste them
  here, write those values into `src/config.ts`.
- Tweaks survive a page reload in the same tab. A new tab starts from the code.

## Stack

- TypeScript, Vite, three.js (`WebGLRenderer`)
- Rapier (`@dimforge/rapier3d-compat`) for collisions
- lil-gui, the copy bundled with three.js, for the debug panel
- No UI framework and no ECS

## Commands

- `npm run dev`: dev server
- `npm test`: tests, run in plain Node without a browser
- `npm run build`: type check and production build

## Code layout

- `src/main.ts`: creates everything and wires it together. No game logic here.
- `src/game.ts`: the rules: who hits whom, lock-on, beacons, motes, death.
- `src/audio.ts`: Web Audio spatial effects and ambience, driven by fighter state and game events.
- `src/items.ts`: every weapon and consumable, as data. A weapon multiplies the numbers of `ATTACKS`.
- `src/game-menus.ts`: what the beacon and equipment menus contain.
- `src/progress.ts`: what outlives a death or a reload, and the save format (in `localStorage`).
- `src/config.ts`: every tunable number, except the timing of moves and the hitboxes (made by Blender).
- `src/core/`: not tied to this game's content: loop, input, physics, camera, menu logic.
- `src/world/`: sky, light, the level from Blender, its doors and lift, and the flat test ground (`?test` in the address).
- `src/debug/`: the debug panel.
- `src/combat/`: `Fighter` (health, stamina, state machine), the blade, lock-on, enemy AI, player control, projectiles.
- `src/characters/`: `Character` (the moving body), `Body` (the animated look), `moves.ts` (which clip plays when),
  `Ragdoll` (the dead), `Mannequin` (boxes, shown when the models are not on the disk).
- `src/ui/`: the HUD and the drawing of menus, plain HTML and CSS. One thin gold arc around the thing looked at, one bright point on
  the choice, no frames. Fonts in `public/assets/fonts` (Newsreader, Source Sans 3), system ones without them. Its icons are one set that looks like studio
  photographs, each thing posed at an angle and never flat to the eye: `sh tools/make-icons.sh` poses the real models in Blender, ComfyUI paints them, the
  result is cut out into `public/assets/ui/`. What is picked up is told in one small line: most of it is small stuff.
  `liquid.ts` draws health and stamina on a small canvas of its own: flat matt pigment that folds into itself,
  calm until a blow stirs it. No glass, gleam or volume: the owner found that looked like a mobile game.
  `loading.ts` is the loading screen (it stands in `index.html`): behind it everything is loaded, compiled and drawn once, also the HUD, and any button starts
  the game and its sound. A tool that opens the game waits for `#loading.ready` and presses a key.
- `tools/`: scripts that prepare assets. `build-character.sh` puts a body rigged by Tripo (spec `unreal`)
  onto the exact UE5 skeleton, so every clip plays on every character. `build-weapons.sh` makes a weapon from its raw file once, then its .blend is edited by hand, `add-clip.sh`
  adds an animation to `clips.blend`.
- `tools/reference/make.mjs`: ten views of the level at 3840x2160, from the game and from Cycles, to compare them.
- `tools/board.mjs`: tidies the columns of the owner's board.
- `tools/map/`: the visual map for the owner's vault, see The board. `stage.ts` plays the moves in a headless Chrome, `make.mjs` lays out the cards.
- `F:/repositories/addons/dark-papl-tools`: our Blender add-on, the "Dark Papl" tab, a git repo of its own. Everything we
  add to Blender's interface goes there, one module for each panel, never into scripts inside a .blend. It uses
  `tools/marks.py` and `tools/export_character.py` from here.

How a fighter works: the player's input or `EnemyBrain` produces an `Intent`, `Fighter.step` applies
the rules, `Body` only reads the state and shows it. The timing of a move (windup, hit, parry window, safe
part of a roll) comes from the markers in `clips.blend`, which the owner moves by feel. The export writes them to
`src/marks.json` (and the length of every walk and run to `src/strides.json`), `src/marks.ts` turns them into seconds, and both the rules and the picture use them. Do not put
such times into `config.ts`. A slow weapon or enemy only stretches the windup and recovery.

One blow flows into the next by two optional marks of a swing. `chain`: a blow of the player that comes out of another blow
or a roll starts here and not at `start` (enemies keep the whole windup, to be read). `move`: from here a held stick walks
out of the swing. `next` sits where the pack's series hands over, just after `hit_end`, and the blade does not stop
there (see the passages below). A light attack may also begin at the
mark `move` of a roll. Only the sword's clips are tuned this way so far.

Every passage from one clip to another is made the same way, in `Body`: the pose at the cut goes on the way it was moving,
slower and slower, while the new clip, playing from its first moment, takes over. How long that lasts is `FADE` in
`src/characters/moves.ts`.

Which clip an action plays is data: a weapon names a move set in `src/items.ts` (light chain, strong, running, rolling, parry,
each for one hand and for two), and weapons may share a set. Player and enemies use the same. A new swing needs its marks and,
unless it is a strong attack, a recoil clip `<name>_recoil` (`tools/marks.py` lists both).

A blow on a raised shield: the defender is in `guardHit`, and a light, running or rolling swing that met it `bounce`s, which
ends the swing. A strong attack goes on, and so does a swing that breaks the guard. A raised shield is a disk in front of the
body (`src/combat/blade.ts`, its place in `src/body-paths.json`), a blade from the front meets it first. The recoil clip is the
swing backwards from its `hit_end`, and `Fighter` enters it at the moment the blade was stopped. Both states are as long as the marks of their
clips say; the defender is free first, and an open `bounce` is no critical. A hit that breaks the stance (`stagger`) plays a clip
chosen by the side it came from and by its weight (`COMBAT.heavyBlow`, only the picture). For effects to come: `tryHit` returns
what happened (`HitResult`), and the fighter that was met keeps `contact`, `hurtFrom` and `heavyBlow`.

Blades that meet (`Fighter.clash`, asked for the player and every enemy before any hit on a body): both swinging and facing each
other, the two middle lines within `COMBAT.clashGap`, at once or `clashTime` apart. The weight of a blow is its poise damage.
Equal blows hurt nobody, one `clashWins` times heavier goes on and hurts the lighter side. The loser `bounce`s; a strong attack
has no recoil, so it swings on but cannot hurt that opponent. A blow that already got through is never undone by a clash.

A paired blow (`Fighter.execute`): a light attack of a fighter with `executes` in `FIGHTERS` (only the player) on somebody in
`Intent.prey` who is seen from close behind, or is parried or guard-broken, is two clips instead of a swing, `front` or `back`
of the weapon's move set (`src/items.ts`, with the floor they need). Both get into place in `COMBAT.pairSlide` or a little longer
(`pairSpeed`), then only the roots move them, and nobody else can hurt or push them (`Fighter.apart`). The marks `stab` and
`release` of the one who strikes time both sides: the damage, and when a killed one goes limp (`letGo`: no death clip, only the
push). A survivor lies, gets up (`rise`) and is safe until it stands. After a parry that met a blow (`deflected`) a light attack may start as soon as the parry stops working, and from
`COMBAT.riposteRange`: the enemy reels back, and who parried must not have to run after it.

Resting (`Fighter.sit`, `standUp`): `sit_down`, the loop `sit` (no marks) while the beacon menu is open, the only time the
player steps in a paused game, then `stand_up`, which the stick cuts from its mark `move`.

A broken stance does not take back a blade that is cutting or less than `COMBAT.commit` from it: the swing goes on to
`hit_end`, then comes the `stagger`. Death, a parry, a broken guard and a critical end it at once.

How a move carries the body: the export writes where the root bone goes in every clip that travels (`src/root-paths.json`),
and `Fighter` moves the body by it at the same clip time the picture shows, so the feet do not skate. There is no push made
by code: a clip made on the spot does not move anybody. A swing, a hit or a dodge is over at its mark `end`, and the rest of its clip
(`Fighter.tail`) plays on for as long as the fighter does nothing, with its own steps, so a clip has to end in the idle stance. Roll and backstep go in any direction for `distance` metres, the
clip only says how that is spread over time. Under a roll lies the speed it was started with, which goes over into what the
stick asks for, and the faster of the two leads: it speeds up out of a run and comes back down to it. `distance` is that of
a dodge from standing with the stick let go. With the stick held, from the mark `move` the body is already walking or
running (`Fighter.movingOut`) while nothing else may start yet: the clip goes on getting up and the walk or run takes it
over by the end of the dodge. A rolling attack keeps the speed of the roll for `COMBAT.rollMomentum`.
`Body` leaves the root out of the pose.

How large a body is: `size` of an enemy in the level (`Character.size`, 1 is a man). Its steps, reach, weapon, hitboxes, corpse and marks on the
screen grow with it, the clips and their speed stay. A paired blow works only between equals: on a giant it is a plain critical swing.

How a hit works: a weapon has a capsule between the empties `hitbox_start` and `hitbox_end` in its .blend (`src/hitboxes.json`).
It exists between the marks `hit` and `hit_end` and follows the hand through the clip (`src/blade-paths.json`).
`src/combat/blade.ts` checks everything it passes between two steps against the body: two capsules, along the legs and along
the back, which follow the pose (`src/combat/hurtbox.ts`, `src/body-paths.json`). The upright capsule of `Character` is only
for walls and pushing. Blender writes these files, do not edit them. "showHitboxes" on the debug panel shows it.

How a corpse works: `src/characters/ragdoll.ts`. `RAGDOLL.after` seconds into death (a quarter of that after a heavy blow)
`Body` hands the pose, its speed and the push of the blow to eleven capsules on joints (knees and elbows are hinges, the
other joints are turned back by `limit`). From then on `Fighter.corpse` drives those bones: `step` after the physics,
`render` between steps. A corpse touches only the level (`GROUPS` in `src/core/physics.ts`), neither weapons nor other
corpses. Living fighters shove it by setting velocities (`shove`), not with a solid shape, which pushed it through floors.
Lifts carry it and never wait for it, below `RULES.killHeight` it leaves the physics, `Fighter.reset` removes it. The
box `Mannequin` has none.

How the light works: the sun and the lamps are lights of three.js, all of them with shadows (below). The rest, the sky and everything
that bounces, is worked out while the game runs, nothing is prepared: `src/world/bounce-light.ts`. When a level loads, `src/world/charts.ts` lays
every flat side of it out on one picture, four texels to a metre, and sorts its triangles for rays. Each texel has 128 fixed rays, and the
card keeps where they end. A bounce is then only a sum of what those places shine back, again and again, a quarter of the picture in every frame, so a lamp that
goes out or a sun that turns is right within about half a second, and nothing is ever noisy. The rays are found again only around a door or a
lift that moves. The air has the same every metre, for what moves, the haze and the mirrors (`PROBES` in `src/world/sky-cover.ts`), and a
probe behind a wall does not count. Every level gets this, the test ground too. Things to know: at most 15 lamps bounce; walls must be
closed boxes, a ray that meets the back of a face finds it dark; figures and pickups do not bounce light; a lamp goes out by
`intensity = 0`, never by `visible`, which makes three.js build all shaders anew and the game stops for seconds.
What can come into the scene while the game runs belongs into `later` in `main.ts`, or the game stops when it is first seen.
`src/world/stone.ts` gives bare stone its colour, gloss and slope from one scan. `src/world/picture.ts` draws the depth first and works out, at
half the size, the haze with the sun in it and what floors mirror (a ray over the screen of the last frame, the probes
where it goes out of sight). Every standard material reads all this in `shelter` (`src/world/sky-cover.ts`). After the scene only the glow of what is bright is laid over it
(`finish`, from the same kept frame that floors mirror), so the canvas keeps its own smooth edges.
`src/world/mist.ts` hides what must not be seen changing: when enemies come back or the dead player does, mist rolls out of the fire or the body, `swap`
changes the world, and it clears outwards after itself. All of it goes one way only: anything that turns back looks like a film played backwards. It is one sheet over the whole screen that reads `PLACE`, drawn before flames, motes and sparks, which shine
through it. `src/world/motes.ts` is all the lights that fly: to the player (`send`), and the fireflies around a fire (`wake`).
`src/world/blood.ts` is what a hit leaves on the level: the whole way of a drop is worked out by rays when it starts, and its mark waits where it will
land. `src/world/decals.ts` is every mark on the level, blood and scrapes: a box that multiplies the colour of the pixels of the still level inside it
(`PLACE`), so it needs no light of its own. Moving doors and lifts and the fighters get none. `src/world/stain.ts` is the blood on a body and a blade, part of their own material (`STAINED`):
the rules put it into `stains` and `bloody` of `Fighter`, `Body` finds the place in the rest pose. Both go when enemies come back.
`src/world/strikes.ts` looks where the blade of anybody goes through stone (`Fighter.cut`), after the rules are done with it, and leaves a scrape, sparks and
dust. `src/world/dust.ts` is dust and chips, and `lightInAir`, the light for everything small in the air: a shader asks for it in each corner. The specks
(`air.ts`) and the smear of a blade (`trail.ts`, one for every `Body`) use it too. `raiseDust` in `game.ts` says when feet and bodies raise dust.
The haze is only for a camera down in the undercroft: seen from above it filled the pits with grey. Numbers are in `PICTURE`.
Fighters and what they hold get a light of their own (`figureLight` in `sky-cover.ts`), which the level does not: they have to be read before any
wall. It fills in only what the place lacks, and fades on the dead (`presence` in `Body`). A material without `userData.presence` has none of it.
Eyes get used to a place (`usedTo` in `sky-cover.ts`): the exposure follows the light in the air where the player stands, not what the camera
sees, so a turn of the camera never changes it. The still parts of a level cast their shadows as one merged mesh:
their own `castShadow` is false.

How shadows work: `src/world/shadows.ts`, not the ones of three.js. The bounce does not read them, it has rays of its own. The maps of what stands
still lie in one array: seven for the sun around the player, each twice as rough as the one before, and one for each lamp (at most ten), drawn
once. Whoever moves is not in them. Every fighter has a map of their own for each light that reaches them (`src/world/figure-shadows.ts`),
just as large as they are, drawn in every frame, with a texel finer than a pixel: so the edge glides with an idle body. Its smaller
sizes, for soft edges, also say how much of every texel is covered (`shares` in `shadow-maps.ts`). The map does not move with the body
as long as it fits in, or the edge would tremble. What they leave open is multiplied into what the level leaves open, so a fighter throws a
shadow also in the soft edge of a wall's. A door or a lift on its way counts as a fighter, and as a still part again when it stands.
An edge is worked out from how large the light is (`SHADOWS` in `config.ts`, `userData.size` of a lamp) and how far the thing is, without noise.
All lights are worked out once for every pixel of the screen (first every fourth, then every second: what agrees there is not looked at again, and a shader
without the long loop goes over the easy places first), so
a material needs one texture for all shadows, whatever the number of lamps. Known limit: a map knows only what is nearest to the light, so
where the soft edges of two walls cross there can be a small lit wedge. `src/world/shadow-maps.ts` has what both files share.
The last channel of the same texture is the light from all around (`around` in `picture.ts`): how much of it gets into corners, under things, between an arm and
a body. Fighters get a tighter one on top, so feet stand on the floor in the shade too. It never touches the light of the sun and the lamps.
All of them read where a pixel is from a 32 bit float picture of metres (`PLACE`), never from the depth of the screen: that is too rough beyond some
10 m, and a wall beside a lamp then shadows itself in rows of dots.
Do not copy depth with `blitFramebuffer`: through ANGLE the next reader gets the old one about every second time.

How an enemy finds its way: there is no navigation mesh. When it cannot walk straight to the player, it follows the points
where the player walked (`trail` in `game.ts`), and its own steps back home. `isWalkable` in `src/core/physics.ts` answers
what straight means.

Add a folder when there is real code for it, not before.

## Conventions

- Units: metres, seconds, radians. Y is up. A character's origin is at its feet and it faces +Z.
- Game logic goes in `step(dt)`, which runs at a fixed 60 Hz. Visuals go in `render(alpha)`.
  Never move game objects in `render`, or speed will depend on the display.
- Game code asks `Input` for actions ("dodge"), never for keys or button numbers.
- Imports use the `.ts` extension, because Node runs the tests directly from source.
- No `.blend1` files: set `bpy.context.preferences.filepaths.save_version = 0` before a script saves a .blend.
  Real backups go to the `.old` folder next to the file.
- A known limit gets a comment: `shortcut: <the limit>, <when to upgrade>`.
- All code, comments and documentation are in English.

## Assets

Source files live in `assets-src/`, files the game loads live in `public/assets/`. Both are out of
git. Read `assets-src/README.md` before adding any asset.

Tools available on the owner's machine:

- Tripo 3D over MCP: 3D generation, the choice for characters
- ComfyUI, local: textures, concept art, sound
- Blender: cleanup, retopology, rigging, export
- FFmpeg and Python: conversion and batch work
