#!/bin/sh
# Run by deploy.ship on the machine that serves the game, in the folder with `current`. Puts `current` in the game's own folder and starts it.
# What was there is kept first. If the new one does not answer, the old one is put back here and this fails, so nobody has to be awake.
set -eu
new=$(cd current && pwd -P); app=$HOME/apps/dream-dungeon-public; old=$HOME/apps/dream-dungeon-backups/$(date +%Y%m%d-%H%M%S)
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
test -x "$new/dream-dungeon" && test -s "$new/public/index.html" && test -d "$app"
# a dungeon being lit needs room: three whole ones, and some to spare
free=$(df -Pk "$app" | awk 'NR==2{print int($4/1048576)}'); [ "$free" -ge 20 ] || { echo "only $free GB free, 20 needed"; exit 1; }
mkdir -p "$old/games"; cp -a "$app/dream-dungeon" "$app/public" "$old/"
# the saved games, without the lit rooms: those are worked out again
(cd "$app" && for f in save*.json games/*.json; do [ -f "$f" ] && cp -a "$f" "$old/games/"; done) || true
put() { cp "$1/dream-dungeon" "$app/.new" && chmod 755 "$app/.new" && mv "$app/.new" "$app/dream-dungeon" && rm -rf "$app/.public" && cp -a "$1/public" "$app/.public" && rm -rf "$app/.public.old" && mv "$app/public" "$app/.public.old" && mv "$app/.public" "$app/public" && rm -rf "$app/.public.old"; systemctl --user restart dream-dungeon; }
up() { n=0; while [ $n -lt 20 ]; do sleep 1; curl -fs -m 4 http://127.0.0.1:8667/dungeon/ 2>/dev/null | grep -q "The Dungeon" && return 0; n=$((n+1)); done; return 1; }
put "$new"
if up; then echo "serving $(basename "$new"); the one before is in $old"; else
  echo "the new one does not answer: the old one goes back"; systemctl --user status dream-dungeon --no-pager 2>&1 | tail -5
  put "$old"; for f in "$old"/games/*.json; do [ -f "$f" ] || continue; b=$(basename "$f"); case "$b" in save*) cp -a "$f" "$app/$b";; *) cp -a "$f" "$app/games/$b";; esac; done; up || true; exit 1
fi
# five of the old ones are enough
ls -1dt "$HOME"/apps/dream-dungeon-backups/20* 2>/dev/null | tail -n +6 | while read -r d; do rm -rf "$d"; done
