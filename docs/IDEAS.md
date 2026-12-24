# Ten next steps for The Dungeon

Written 24 December 2026, after the speed work. Number 1 is built, the rest are not. The order is a guess until the family has played; what they say comes first.

1. **Sharp surfaces wait for a calm moment.** Built. Pictures over 50 ms in the first 12 seconds, before and after, four runs each on a busy machine: 12, 13, 28, 8 and 9, 8, 17, 7. The sharp ones arrive 3 to 6 seconds later. Some long pictures remain and have another cause, not found yet.
2. **The browser keeps files that never change.** The server sends `no-cache` on everything, so a second visit asks about every file again. Surfaces, three.js and creatures could carry a version in their name and be kept. Needs a server rebuild.
3. **Creatures after the start.** `creatures.bin` is 1 MB on the way in, and the start waits for it. The first room needs none of it.
4. **The game tells how it runs.** When a round ends, each screen sends its middle and longest picture time and its graphics chip, with no names. Then a slow device shows up without anybody describing it.
5. **Four on one weak computer.** Slowed four times, four controllers get about 23 pictures a second. With three or more views, drop the mirror steps and draw far rooms every other picture.
6. **Find each other.** After the first slide a family is spread out. A faint sound or light from the nearest friend, with no arrows and no numbers.
7. **Come back to a friend.** Death ends the round, which is hard on small children. A choice when the game is made: a friend can wake you where you fell.
8. **An easy first ten minutes.** Nothing hunts you before the second slide, so everybody learns to walk and look first.
9. **The big chambers on Intel, one at a time.** They are off there because of a crash. Try the plainest one first, on a spare Intel machine, with a limit on memory.
10. **One command to publish and go back.** Back up, copy, check from outside with `tools/codes.mjs`, and restore by itself if the check fails.
