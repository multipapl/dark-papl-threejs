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

One platform, procedural sky, sun with shadows, a capsule character that walks, sprints, falls off
the edge and respawns, an orbit camera, gamepad and keyboard + mouse input, and a debug panel.
No combat, animation, sound or model loading.

## Working with the owner

- The owner drops thoughts while work is going on. They need no separate reply: act on what is
  actionable now and record the rest under "Decisions" or "Open questions".
- This file is the single entry point for every agent (Claude, Codex, anything else). Do not add
  CLAUDE.md or other per-tool copies.
- Commit each finished, checked stage without asking, not every small edit. Push less often, when a
  few stages have added up or the owner asks.

## Decisions

- **Gamepad first.** The owner plays on a DualSense. Keyboard + mouse must always work too, because
  it is quicker for testing. The mechanics are identical on both.
- **The dodge roll goes in any direction** the stick points, also while locked on. Never snap it to
  four directions: that is the one thing about the first Dark Souls we deliberately do not take.
- **The gamepad layout is the classic souls one** (table below).
- **No Git LFS.** Assets stay local and out of git, the owner backs them up by hand.
- **Look matters as much as feel**, but it comes after the base mechanics.

## Controls

| Action | DualSense | Keyboard + mouse | Status |
| --- | --- | --- | --- |
| Move, slight tilt walks | Left stick | WASD | done |
| Camera | Right stick | Mouse | done |
| Sprint | Hold Circle | Hold Space | done |
| Roll, backstep when standing | Tap Circle | Tap Space | |
| Lock on | R3 | | |
| Switch target | Right stick flick | | |
| Light / strong attack | R1 / R2 | | |
| Block / parry | L1 / L2 | | |
| Interact | Cross | | |
| Use item | Square | | |
| Two-hand the weapon | Triangle | | |
| Switch spell, item, left or right hand | D-pad | | |
| Menu | Options | | |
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

## Open questions

- Level workflow. Being discussed: Blender as the level editor, exported to GLB.
- Visual style. The plan is a separate session of local image generation to find it.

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
- `src/config.ts`: every tunable number.
- `src/core/`: not tied to this game's content: loop, input, physics, camera.
- `src/world/`: sky, light, levels.
- `src/debug/`: the debug panel.
- `src/characters/`: anything that walks. `Character` does not know who drives it, so the player
  and enemies share it.

Add a folder when there is real code for it, not before.

## Conventions

- Units: metres, seconds, radians. Y is up. A character's origin is at its feet and it faces +Z.
- Game logic goes in `step(dt)`, which runs at a fixed 60 Hz. Visuals go in `render(alpha)`.
  Never move game objects in `render`, or speed will depend on the display.
- Game code asks `Input` for actions ("dodge"), never for keys or button numbers.
- Imports use the `.ts` extension, because Node runs the tests directly from source.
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
