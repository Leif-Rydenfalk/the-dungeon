# The Dungeon

A game from a dream: one enormous building that only goes down. Every room could be a place you have been, a pool, a school, a hotel corridor, a station, and something about where it stands is wrong. It was a prison for gods, so nothing in it was made for people: no railings, stairs too big to climb, holes with no bottom. Everybody in your group is in the same dungeon, and it changes behind your backs.

**Play it now: https://play.ce-net.com/play-api/dungeon/** (computer, phone, tablet, TV browser; up to four controllers on one screen)

**Read the dream it came from: [DREAM.md](DREAM.md)**

| | | |
|---|---|---|
| ![A slide through a lit hall](shots/1.jpg) | ![The start of a slide](shots/2.jpg) | ![Out of the pipe, into the pool](shots/3.jpg) |
| ![Black gates over an evening lake](shots/7.jpg) | ![A valley inside a tiled hall](shots/8.jpg) | ![A village under a red sun](shots/9.jpg) |
| ![Autumn trees under light panels](shots/10.jpg) | ![An arch over a bridge in the clouds](shots/11.jpg) | ![Gates over a flooded hall](shots/12.jpg) |
| ![The purple room](shots/4.jpg) | ![A round basin in the dark](shots/5.jpg) | ![Arches](shots/6.jpg) |

Open source under the [AGPL-3.0](LICENSE). Rust server, three.js page, no accounts, no trackers, no build step for the page.

## Side wings and treasure

Vitruvian draws side wings off the first three levels. A school corridor can lead to a laboratory, or a platform to a baggage hall. Explore the ends of the wings for armor, weapon upgrades and permanent health boosts. Walk close to collect loot. A closed door blocks collection. A pickup message appears for the player who collected it.

This generator uses save format 15. When an older world opens, its layout and world progress reset. Players keep their inventory. Back up the saves before upgrading.

## Play with your family

1. One person opens the address above and starts a game. The page shows six digits.
2. Everybody else opens the same address on a phone, computer or TV and types the digits.
3. Write a name, press start, choose a level, go in.

Up to four controllers share one screen; PS5, Xbox, and Nintendo Switch controllers (Pro Controller, paired Joy-Cons, or single sideways Joy-Cons) connect by cable or Bluetooth. Controller support depends on what the browser exposes through its Gamepad API.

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
| Send a picture and what is wrong | Ctrl B | | menu |

On a trackpad or phone the gun fires by itself when it is aimed at something. Turn that off in the pause menu.

## How it works

- **A dungeon is dug from one number.** Hundreds of rooms on three levels and a tower. Your group shares it: what you take, kill, pull or open stays that way for everybody.
- **Everything is one building.** No door takes you somewhere else: what you see through a door, a window or a hole is really there, and you can walk, climb, slide or fall to it. The rooms are laid out by [Vitruvian](https://github.com/Leif-Rydenfalk/vitruvian), architecture written as rules: 132 kinds of room, how high each should be, vaults, domes, gables and saw roofs, stairs, ramps and ladders that a person could use, and lamps that hang from something.
- **The great hall is empty the first time.** You go past it and further down. What you do there turns the lights off, and then it is not empty.
- **Nothing is the same when you come back.** While somebody is in a place it stays as it is, so you see the same thing together. When the last one has left, it becomes another place. The ordinary rooms change too, once nobody is near: other tiles, other light, other things standing in them.
- **Another dungeon each time.** When everybody has been away for ten minutes, the next game is in a new one. What you carry you keep.
- **Dying ends your round.** You keep your gold, guns and level, and come back in from the level pages.
- Lava, saws, walls in the pipes and long falls kill at once. Follow a slide and you come out safely; it never runs steeper than about 30 degrees. Jump off it and you had better land on another one.
- Every dungeon has the rooms from the dream: the great hall, where the long slide takes you across and a second one below it on the right (jump, or take the stairwell beside the first room) goes to the arena, and the arena with a stair in the middle and one on each side.
- A new dungeon takes a few minutes to light, once, while you already play. Going back up to help somebody costs you your place further down. The elevator at the bottom goes up once.

## Change it

- `server/src/gen.rs` digs the dungeon. `server/src/main.rs` runs the shared world.
- `server/src/bake.rs` builds and lights the rooms (once per dungeon, kept in `rooms-<seed>.v6`). `public/gfx.js` draws them, `public/physics.js` moves you, `public/menu.js` holds the few words of the start screen; `dream()` in `public/main.js` is the picture behind them: the camera drifting through real rooms, and everybody who joined standing in their level.
- Rooms: Vitruvian decides what stands in them (`core/src/insides.rs`, `venue.rs`, `form.rs` there); `server/src/gen/programme.rs` builds what it answers. A new kind of room is added in Vitruvian, not here.
- Sound: [room-sound](https://github.com/Leif-Rydenfalk/room-sound), taken out of Emberwild, sends rays from your head and makes echoes from the walls they hit. The building itself is `public/ambience.js`, physical sounds are `public/tones.js`, music in the arenas and the tower only is `public/music.js`. After cloning: `git submodule update --init`.
- `public/rooms-worker.js` works out how a changed room looks, away from the drawing. Weak graphics chips and phones draw with fewer lights and mirror steps; `#lite` or `#full` after the address forces either.
- `tools/creatures.mjs` sculpts the figures into `public/creatures.bin`.

Run `npm run setup:ui` at the repository root before starting the game. The wrist and start console share components from `public/instruments.js`. They import only the component, environment and surface entry points of the locked 3d-ui dependency. The game owns the renderer and frame loop. The setup command creates a local link at `public/3d-ui` that serves only its source modules. The release workflow resolves it for the standalone bundle.

For rollback after setup, first run `test "$(readlink public/3d-ui)" = ../node_modules/3d-ui/src && unlink public/3d-ui`. If the link differs, stop and preserve it. Reverse the integration patch to restore the previous files.

To upgrade, run `npm pack ../3d-ui --pack-destination deps` after bumping the library version, then `npm install --ignore-scripts ./deps/3d-ui-VERSION.tgz` using the new filename. Keep the matching archive and lockfile together. For live library development use `npm link ../3d-ui --no-save --ignore-scripts` and restore with `npm run setup:ui`.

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

The weapons are models from [Poly Haven](https://polyhaven.com) (service pistol, bolt action rifle, hatchet, stick grenade, vintage flashlight; CC0). The hands come from the [WebXR input profiles](https://github.com/immersive-web/webxr-input-profiles) (MIT, `public/arms/hand.LICENSE.txt`). `tools/arms.py` bends the fingers round each grip and packs it all into `public/arms/`.
