# Glossary

Every name we made up. **All of them are placeholders** until the owner picks the final ones.
Add a row with each new invented name. To rename one, change it here, in the code and in the UI text.
Names that go into the save stay as they are in the code: the keys of `WEAPONS` and `CONSUMABLES` and the fields of `Progress`.
Rename one of those and the player's progress is lost. The name on the screen is free to change.

| Name | What it is | On screen | In code |
| --- | --- | --- | --- |
| Dark Papl | The game | Page title | `index.html` |
| Motes | Currency, from killed enemies, spent on levels | Counter, "Recover your motes" | `progress.motes` |
| Beacon | Checkpoint, a brazier with a fire: rest, level up, respawn | "Rest" | `level.beacons` |
| Remnant | Blood stain with a rising crimson wisp holding the motes lost on death | "Recover your motes" | `progress.remnant` |
| Tonic | Healing item, refilled at a beacon | Bottom slot, with its count | `supplies.tonic` |
| Shard | Throwing blade | Quick slot | `supplies.shard` |
| Road Sword | Balanced starting weapon | Quick slot | `WEAPONS.sword` |
| Thorn | Quick short blade, strong from behind | Quick slot | `WEAPONS.thorn` |
| Bell Maul | Slow heavy hammer | Quick slot | `WEAPONS.maul` |
| Hewer | Long-handled axe, heavy cuts | Quick slot | `WEAPONS.axe` |
| Crescent Bardiche | Long reach, weak critical | Quick slot | `WEAPONS.glaive` |
| Body | Attribute: health | Beacon menu | `levels.body` |
| Breath | Attribute: stamina | Beacon menu | `levels.breath` |
| Force | Attribute: damage | Beacon menu | `levels.force` |
| Bell Foundry | The test level, not a real location: keep, yard, workshop, gantry, tower, undercroft, high bridge, terrace, training yard | | `bell-foundry.blend` |
| Sentry | The basic enemy | | `FIGHTERS.sentry` |
| Hood, Charcoal, Paper | Bodies of the sentries and the dummy | | `BODY_IDS` |
| Burnt Knight | Body of a boss to come: coal that glows in its cracks, steel on shoulders and shins. For now worn by a sentry | | `burnt-knight` in `BODY_IDS` |
| Rooted Soldier | Body of an enemy to come: dry roots in a rusty helmet and breastplate. For now worn by a sentry | | `rooted-soldier` in `BODY_IDS` |
| Pale Knight | Body of a boss to come: bright fluted plate from head to foot. For now worn by a sentry | | `pale-knight` in `BODY_IDS` |
| Dummy | Training target that does not fight, white | | `FIGHTERS.dummy` |
| "You have fallen" | Death message | Death screen | `src/ui/hud.ts` |
