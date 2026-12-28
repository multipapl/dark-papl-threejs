# Mechanics

What the game can do and how to see it. What comes next is on the board, `Board.canvas`. Names, world and content are our own.

Invented words such as motes and beacon are explained in `glossary.md`.

## Done

Each row says how to see it for yourself. Buttons are in the game: Options or I, then Controls.

| Mechanic | Try it |
| --- | --- |
| Stamina | Attack until the lower bar is empty: nothing works until it recovers |
| Roll with safe frames | Roll through a swing. The body is blue while nothing can hit it |
| Step back | Roll without moving the stick |
| Light combo, strong attack | Press light again and again: two or three swings, by the weapon; hold strong and the same swing is heavier: slower to lift, up to 1.8 times the damage. With the sword each blow comes out of the one before. Hold the stick after a blow and you walk out of it early |
| Running and rolling attack | Light attack during a sprint, or during a roll or right after it: it comes out of the roll's end |
| Block and guard break | Block with little stamina left: the guard breaks |
| Enemies that aim | Walk or run round a sentry while it swings: it turns after you until just before the blade, as fast as its weapon lets it. Roll, block, parry or step out of reach |
| Parry and riposte | Parry just before the hit lands: a ring with a deep blow under it, sparks, and the enemy is flung open and sinks down. Then light attack within 2.7 m, at once or in the next second and a half: you step in, cut it down and stab it on the ground, three times the damage of a light blow in two bites. The same after breaking a guard. Any other swing on an open enemy is still critical. If a wall is right beside it there is no room to fall, and light is an ordinary swing. Four sounds of the parry to choose from: AUDIO on the debug panel |
| Backstab | Roll past an enemy as it swings: for a moment after the swing it does not turn. Or walk up from behind (slight tilt of the stick: a run is heard, the keyboard has no walk). Press light attack close behind, also while it swings, drinks or throws, not while it dodges: a paired blow. Either it dies, or it lies and gets up and cannot be hurt until it stands. It needs 1.9 m of floor behind it, or it is an ordinary swing. A sprint gives the running attack. A strong swing from behind still does triple damage |
| Poise | A light hit does not always interrupt a sentry, the maul does |
| Moves of each weapon | Every weapon has a light series of its own (dagger and sword share the first two cuts), all but the dagger share the strong attack. The body goes exactly as far as the feet step |
| A blow on a shield | Hit a sentry that holds its shield up: a light, running or rolling swing bounces back, a strong one does not. Block with your own shield and answer at once |
| Blades that meet | Sparks and a ring of steel, rare: most blows reach a body first. Sword against a sentry with a sword, from about 3 m: press light half a second after its swing starts, both bounce. Bell Maul the same way, a third of a second after: it breaks through. A sentry with the maul (by the stairs of the workshop) breaks through your sword |
| A swing that is not taken back | Trade blows: hit a sentry when its blade is all but coming, the swing still lands and it reels after. The same for you |
| Hit reactions | Get hit from the front, the side or behind: each reads differently, a heavy blow pushes further |
| Blood | Cut a sentry: blood flies the way the blade went and stays on the floor and the walls where it lands, on the body where it was hit, a few drops on you, and more on the blade with every hit. A pool grows under the dead. It dries and turns brown. A rest or a death takes all of it, in the mist. Sparks when a shield or a parry stops a blow. How much blood: IMPACT on the debug panel |
| Dust | Roll, sprint, step back, jump off a ledge, kill somebody: pale dust goes up where the feet or the body meet the floor. How much: EFFECTS on the debug panel |
| A blade on stone | Swing at a wall: sparks, chips, dust and a scrape that stays until a rest. A sword cuts a thin line, the maul leaves a wide one. The swing itself is not changed, enemies do it too |
| Smear of a blade | Swing in front of something dark: the metal is smeared over the last moment of its way, only while it cuts and only when it is fast. EFFECTS on the debug panel |
| Tonic light | Drink: warmth goes once through the body, from the throat to the feet, and a few lights rise |
| Living air | Stand where the sun comes in: specks hang in its light. The fire throws embers that the wind carries off. EFFECTS on the debug panel |
| Lock-on | Lock, then flick the right stick to change the target |
| Enemies | They see you in front of them at 9 m. Behind their back they only hear you, by your speed: a run at 3.5 m, a sprint at 5.7 m, a walk at 1.3 m, standing not at all. Never through a wall. They follow you round corners and up stairs, and go home if they lose you |
| Enemies with other gear | A maul: by the stairs of the workshop. An axe and shards: above them, and at the corner of the high bridge |
| Limp corpses | Kill a sentry and run or roll through it: it catches on the legs, drags a few steps and slides off. Kick one down stairs or off a ledge, the yard behind the beacon has both |
| Beacon | Rest: you turn to the fire and sit while the menu is open; it heals, refills tonics, brings enemies back, opens levelling. The fire breathes out mist that rolls away from it, fireflies wake, circle it and scatter: when it is clear the enemies are back, and the menu opens. Mist hides the way back after a death too. Leave and push the stick to get up sooner |
| Motes fly to you | Kill a sentry: they rise from the body and are drawn into you, the number in the corner runs up as they arrive. The same, in red, from your blood stain, and a few from everything you pick up |
| Motes and the remnant | Die, then return to the blood stain and its rising crimson wisp. Die again first and they are gone |
| Levels | At a beacon: Body, Breath, Force |
| Five weapons | Sword from the start. Thorn: over the beacon. Hewer: under the upper floor of the workshop. Bell Maul: the undercroft. Crescent Bardiche: under the bell. Or "All weapons" on the debug panel |
| Two weapon slots, items | Switch with the D-pad, choose in the equipment menu |
| Thrown shards | A light on the ground near the start gives 4, enemies sometimes drop 2. What they dropped and you left is gone after a rest or a death |
| HUD and equipment | Health and stamina top left, growing with levels. What was lost stays amber for a moment, low health beats like a pulse. Two looks to choose from: HUD on the debug panel. Four slots bottom left, placed as the D-pad: spell (empty), shield, weapon, item. Options or I: pictures, plain names and numbers of every weapon against the one in hand |
| Saving | Reload the page in a fight: same place, same health, but enemies are back |
| Loading screen | Open or reload the page: the game waits behind it until everything is ready, any button starts it. After a death it does not come |
| Level from Blender | The Bell Foundry, a blockout. `?test` in the address is the old flat ground, with its own save |
| Doors from one side | From the gallery the tower goes only down: first its door to the yard, then through the undercroft the gate next to the beacon |
| Lifts | From the bottom of the tower to the high bridge, and from the terrace down to the beacon. After the first ride a lift can be called |
| Training yard | The door behind the beacon: a straight run with a stripe every 5 m, slalom, slopes of 10, 20 and 34 degrees, stairs, drops of 1, 2 and 4 m, the white dummy that never hits back, and one sentry in a pen that does |
| Falls | Up to 4.5 m is free, 13 m kills. Drop from the gallery on the crates, or through the hole over the beacon |
| Names of the animations | Debug panel, Monitor: the clip you play and the clip of the locked or nearest enemy. "Copy last moves" copies your last 12 clips with their times, to paste into the chat. It records only while the panel is open |
| Sound | Click or press a key to unlock audio. Footsteps, swings, hits, blocks, parries, rolls, items, doors, beacons and motes come from their place in the world; ambience shifts between the yard and the undercroft. Master volume is under AUDIO on the debug panel |

## Clips we lack

- Both hands on the weapon: the rules work (`Fighter.twoHanded`), the button is off until there are clips where both hands
  really hold it. The shield then goes on the back
- A throw (now it is the old parry), a two-handed block, two-handed and heavy-weapon attacks, a straight step back (made here
  from a diagonal hop), a recoil off a shield (made here from each swing)
- One riposte and one backstab serve every weapon: with the maul and the bardiche it reads badly
- In the bought pack with no mechanic yet: jump, air and plunging attacks, buff, knockdown, equip, pick up, heal, interaction
