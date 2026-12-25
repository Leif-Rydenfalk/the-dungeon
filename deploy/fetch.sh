#!/bin/sh
# Run by deploy.ship in a fresh copy of the commit: puts the server and page that passed every check for this very commit in place of a build.
set -eu
# it clears the folder it stands in, so never in a working copy
[ ! -e .git ] || { echo "this is a working copy, not an export"; exit 1; }
c=$(basename "$PWD"); c=${c##*-}
u=https://github.com/Leif-Rydenfalk/the-dungeon/releases/download/build-$c
curl -fsSL --retry 3 -o bundle.tgz "$u/bundle.tgz"
curl -fsSL --retry 3 -o bundle.sha256 "$u/bundle.sha256"
sha256sum -c bundle.sha256
rm -rf public dream-dungeon dream-dungeon.aarch64
tar -xzf bundle.tgz
[ -x dream-dungeon.aarch64 ] || echo 'made before there was a file for ARM: it can only go where that is not needed'
test -x dream-dungeon && test -s public/index.html && test -s public/room-sound/README.md -o -d public/room-sound
rm bundle.tgz bundle.sha256
# does it start on a system like this one? Every library it asks for has to be here
if ldd ./dream-dungeon 2>&1 | grep 'not found'; then echo 'it cannot start here'; exit 1; fi
# only what runs is sent on
rm -rf server tools docs .github
