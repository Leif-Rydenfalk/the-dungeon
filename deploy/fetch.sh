#!/bin/sh
# Run by deploy.ship in a fresh copy of the commit: puts the server and page that passed every check for this very commit in place of a build.
set -eu
# it clears the folder it stands in, so never in a working copy
[ ! -e .git ] || { echo "this is a working copy, not an export"; exit 1; }
c=$(basename "$PWD"); c=${c##*-}
u=https://github.com/Leif-Rydenfalk/the-dungeon/releases/download/build-$c
curl -fsSL --retry 3 -o bundle.tgz "$u/bundle.tgz"
curl -fsSL --retry 3 -o bundle.sha256 "$u/bundle.sha256"
test "$(wc -l < bundle.sha256)" -eq 1
test "$(cat bundle.sha256)" = "$(sha256sum bundle.tgz)"
rm -rf public dream-dungeon dream-dungeon.aarch64
tar -xzf bundle.tgz
[ -x dream-dungeon.aarch64 ] || echo 'made before there was a file for ARM: it can only go where that is not needed'
test -x dream-dungeon
test -s public/index.html
test ! -L public/3d-ui
test -s public/3d-ui/index.js
test -s public/3d-ui/finish.js
test ! -L public/harmony-audio
test -s public/harmony-audio/pbr-acoustics.js
test -s public/harmony-audio/game-sfx.js
test -s public/harmony-audio/game-ambience.js
test -s public/harmony-audio/game-music.js
test -s public/harmony-audio/emberwild-acoustics.js
test -s public/room-sound/index.js
grep -Eq '^[0-9a-f]{40}$' public/release.txt
test "$(cut -c1-12 public/release.txt)" = "$c"
test -s public/complex/designs/list.json
for n in cave2 garden2 star2 cave1 brass1; do
  test -s "public/complex/designs/$n.vit.gz"
done
rm bundle.tgz bundle.sha256
# does it start on a system like this one? Every library it asks for has to be here
if ldd ./dream-dungeon 2>&1 | grep 'not found'; then echo 'it cannot start here'; exit 1; fi
# only what runs is sent on
rm -rf server tools docs .github
