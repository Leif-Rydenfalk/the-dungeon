# The Dungeon

A game from a dream: pipes of cold water, white tile, light panels, long dark rooms, and no map. Made to be played by one family on a TV, laptops and phones at once.

## Play

1. On the Mac by the TV, double-click **START DUNGEON** and leave its small window open. If the Mac asks about incoming connections, press **Allow**.
2. Write your name, press **START**, scroll down through the levels, press **START** again. You see everybody who has joined, in the level they are in.
3. **PHONES** shows the code phones scan, on the same wifi. PS5 controllers connect to the Mac by cable or Bluetooth: ✕ to appear, up and down to choose a level, ✕ to go in. Up to four share the screen.

| | Trackpad and keys | PS5 controller | Phone |
|---|---|---|---|
| Move | W A S D | left stick | left thumb |
| Look | one finger, two fingers, or arrow keys | right stick | right thumb |
| Jump | Space | ✕ | jump |
| Shoot | click or F | R2 | fire |
| Use | E | □ | tap the words |
| Change gun | Q | △ | gun |
| Duck | Shift | ○ | duck |
| Pause | M | Options | ≡ |

On a trackpad or phone the gun fires by itself when it is aimed at something. Turn that off in the pause menu.

## How it works

- **The dungeon is dug once and shared.** About 540 rooms on four levels, different every time it is dug. Everybody plays the same one. What you take, kill, pull or open stays that way for everybody.
- **Mega reset** (pause menu, press twice) destroys it for good and digs a new one.
- **Dying ends your round.** You keep your gold, guns and level, and come back in from the level pages.
- Lava, saws, walls in the pipes and long falls kill at once. Follow a slide and you come out safely; it never runs steeper than about 30 degrees. Jump off it and you had better land on another one.
- Every dungeon has the two rooms from the dream: the great hall, where the long slide takes you across and a second one below it on the right (jump, or take the stairwell beside the first room) goes to the arena, and the arena with a stair in the middle and one on each side.
- A new dungeon takes a few minutes to light, once, while you already play. Going back up to help somebody costs you your place further down. The elevator at the bottom goes up once.

## Change it

- `server/src/gen.rs` digs the dungeon. `server/src/main.rs` runs the shared world.
- `server/src/bake.rs` builds and lights the rooms (once per dungeon, kept in `rooms-<seed>.v3`). `public/gfx.js` draws them, `public/physics.js` moves you, `public/menu.js` holds the few words of the start screen; `dream()` in `public/main.js` is the picture behind them: the camera drifting through real rooms, and everybody who joined standing in their level.
- Sound: the building itself (`public/ambience.js`, one steady bed that leans a little by place), one short room reverb (`public/audio.js`), physical sounds by Gemini Hydrogen (`public/tones.js`), music in the arenas and the tower only, by Gemini Neon (`public/music.js`).
- Rooms: `strange()` in `gen.rs` holds the kinds of room (23 halls, 7 corridors). A new kind is one line there, made of the shapes in `ms()`; nothing solid is allowed just inside a doorway.
- `tools/creatures.mjs` sculpts the figures into `public/creatures.bin`.

Build and run the server: `cd server && cargo run --release -- ../public 8666 ../save.json`

Tests: `node tools/explore.mjs 1,2,3` walks up to every slide, rides it, and walks every level of those dungeons. `node tools/sealed.mjs 11` lists rooms nobody can enter. `node tools/party.mjs` plays a four-player game. Both use the `START DUNGEON` program in this folder; it is the built server (`server/target/release/dream-dungeon`, or your own cargo target folder).

three.js is used under its MIT licence (`public/three.LICENSE.txt`).
