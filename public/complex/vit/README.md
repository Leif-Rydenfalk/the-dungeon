Dungeon serves these three browser modules from the same Vitruvian revision that Cargo resolves for the game and room packer. The files come from `viewer/src` in [Vitruvian](https://github.com/Leif-Rydenfalk/vitruvian) under Apache-2.0.

Make rendering changes upstream. When updating the Cargo dependency, refresh the lockfile and copy the three modules and license from that commit. Record its full revision in `tools/vitruvian/at`. The build verifies those bytes against Cargo’s checkout before packaging the game.
