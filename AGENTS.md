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

One platform, procedural sky, sun with shadows, a capsule character that walks, runs, falls off the
edge and respawns, and an orbit camera. No combat, animation, sound or model loading.

## Stack

- TypeScript, Vite, three.js (`WebGLRenderer`)
- Rapier (`@dimforge/rapier3d-compat`) for collisions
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
- `src/characters/`: anything that walks. `Character` does not know who drives it, so the player
  and enemies share it.

Add a folder when there is real code for it, not before.

## Conventions

- Units: metres, seconds, radians. Y is up. A character's origin is at its feet and it faces +Z.
- Game logic goes in `step(dt)`, which runs at a fixed 60 Hz. Visuals go in `render(alpha)`.
  Never move game objects in `render`, or speed will depend on the display.
- Game code asks `Input` for actions ("run"), never for key codes.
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
