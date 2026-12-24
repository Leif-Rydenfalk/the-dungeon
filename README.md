# The Dungeon

A game from a dream: pipes of cold water, white tile, light panels, long dark rooms, and no map. Ordinary doors open onto places kilometres wide. Everybody in your group is in the same dungeon, and it changes behind your backs.

**Play it now: https://play.ce-net.com/play-api/dungeon/** (computer, phone, tablet, TV browser; up to four controllers on one screen)

**Read the dream it came from: [DREAM.md](DREAM.md)**

| | | |
|---|---|---|
| ![A slide through a lit hall](shots/1.jpg) | ![The start of a slide](shots/2.jpg) | ![Out of the pipe, into the pool](shots/3.jpg) |
| ![Black gates over an evening lake](shots/7.jpg) | ![A valley inside a tiled hall](shots/8.jpg) | ![A village under a red sun](shots/9.jpg) |
| ![Autumn trees under light panels](shots/10.jpg) | ![An arch over a bridge in the clouds](shots/11.jpg) | ![Gates over a flooded hall](shots/12.jpg) |
| ![The purple room](shots/4.jpg) | ![A round basin in the dark](shots/5.jpg) | ![Arches](shots/6.jpg) |

Open source under the [AGPL-3.0](LICENSE). Rust server, three.js page, no accounts, no trackers, no build step for the page.

## Play with your family

1. One person opens the address above and starts a game. The page shows six digits.
2. Everybody else opens the same address on a phone, computer or TV and types the digits.
3. Write a name, press start, choose a level, go in.

Up to four controllers share one screen; PS5 controllers connect by cable or Bluetooth.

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

- **A dungeon is dug from one number.** About 560 rooms on three levels and a tower. Your group shares it: what you take, kill, pull or open stays that way for everybody.
- **Doors lead somewhere far too big.** A place there is also one number: ground, sky, forest, weather, and what was built in it, from 17 kinds of ground, 15 kinds of landscape and 28 kinds of architecture that are never the same size twice. There are about four billion. Each has a door in and, far away, a door out.
- **Nothing is the same when you come back.** While somebody is in a place it stays as it is, so you see the same thing together. When the last one has left, it becomes another place. The ordinary rooms change too, once nobody is near: other tiles, other light, other things standing in them.
- **Another dungeon each time.** When everybody has been away for ten minutes, the next game is in a new one. What you carry you keep.
- **Dying ends your round.** You keep your gold, guns and level, and come back in from the level pages.
- Lava, saws, walls in the pipes and long falls kill at once. Follow a slide and you come out safely; it never runs steeper than about 30 degrees. Jump off it and you had better land on another one.
- Every dungeon has the rooms from the dream: the great hall, where the long slide takes you across and a second one below it on the right (jump, or take the stairwell beside the first room) goes to the arena, and the arena with a stair in the middle and one on each side.
- A new dungeon takes a few minutes to light, once, while you already play. Going back up to help somebody costs you your place further down. The elevator at the bottom goes up once.

## Change it

- `server/src/gen.rs` digs the dungeon. `server/src/main.rs` runs the shared world.
- `server/src/bake.rs` builds and lights the rooms (once per dungeon, kept in `rooms-<seed>.v4`). `public/gfx.js` draws them, `public/physics.js` moves you, `public/menu.js` holds the few words of the start screen; `dream()` in `public/main.js` is the picture behind them: the camera drifting through real rooms, and everybody who joined standing in their level.
- `public/dream.js` makes the great chambers up, `public/chambers.js` holds 22 drawn by hand that sometimes come back, `public/lands.js` builds them (in a worker, no drawing, so the tests can walk them), `public/landscape.js` and `public/trees.js` draw them, `public/chamber.js` has the doors and the walking. `public/rooms.js` changes the ordinary rooms.
- Sound: the building itself (`public/ambience.js`, one steady bed that leans a little by place), one short room reverb (`public/audio.js`), physical sounds by Gemini Hydrogen (`public/tones.js`), music in the arenas and the tower only, by Gemini Neon (`public/music.js`).
- Rooms: `strange()` in `gen.rs` holds the kinds of room (23 halls, 7 corridors). A new kind is one line there, made of the shapes in `ms()`; nothing solid is allowed just inside a doorway.
- `public/rooms-worker.js` works out how a changed room looks, away from the drawing. Weak graphics chips and phones draw with fewer lights and mirror steps; `#lite` or `#full` after the address forces either.
- `tools/creatures.mjs` sculpts the figures into `public/creatures.bin`.

Build and run the server: `cd server && cargo run --release -- ../public 8666 ../save.json`

Tests: `node tools/walk.mjs 200` walks from door to door and back in 200 chambers. `node tools/rooms.mjs <game address>` fills every room many times and checks that no doorway is shut off. `node tools/explore.mjs 1,2,3` walks up to every slide, rides it, and walks every level of those dungeons. `node tools/sealed.mjs 11` lists rooms nobody can enter. `node tools/party.mjs` plays a four-player game. Both use the `START DUNGEON` program in this folder; it is the built server (`server/target/release/dream-dungeon`, or your own cargo target folder).

Speed, in a hidden Chrome through `node tools/look.mjs <game> <script>` (`GL=gl-egl` uses the real card on Linux, `SLOW=4` a processor four times slower): `tools/perf.mjs` every picture's length through a visit, `tools/hitch.mjs` what caused the long ones, `tools/great.mjs` the great chambers, `tools/family.mjs` a keyboard, four controllers and three other screens at once, `tools/phone.mjs` two thumbs, `tools/load.mjs` the wait before the start, `tools/shaky.mjs` a bad connection, `tools/open.mjs` the first seconds after it opens.

`public/mat/small.webp` holds all 36 surfaces small (six by six, 256 pixels each: a0 to a17, then n0 to n17). The game opens on it and fetches the sharp ones afterwards, so make it again when a surface changes.

## Put it on the internet

- `DUNGEON_ROOMS=<folder>`: games with a six-digit code, one file each. Wrong codes are limited per visitor.
- `DUNGEON_HOME=https://example.org/dungeon/`: the address players use.
- `DUNGEON_PATH=/dungeon`: serve everything below that path.
- `DUNGEON_BIND=127.0.0.1`: listen only to the web server in front of it.
- `DUNGEON_AWAY=600`: seconds everybody has to be gone before the next dungeon.

`deploy/dream-dungeon.service` is the unit play.ce-net.com runs, and `node tools/codes.mjs https://your.address/dungeon/` checks it from outside.

Positions and hits are reported by the players' own computers, so a cheater can cheat. That is fine for a family; keep it in mind for a public one.

## Licence

The game is AGPL-3.0: use it, change it, sell it, host it, and share your changes under the same terms. three.js is used under its MIT licence (`public/three.LICENSE.txt`).
