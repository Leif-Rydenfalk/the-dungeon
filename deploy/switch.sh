#!/bin/sh
# The way back: puts the game that was there before the last release in its place again, with its saved games.
# What is there now is set aside first, so nothing is lost either way.
set -eu
app=$HOME/apps/dream-dungeon-public; all=$HOME/apps/dream-dungeon-backups
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
old=
for d in $(ls -1d "$all"/20* | sort -r); do if [ -x "$d/dream-dungeon" ] && [ -s "$d/public/index.html" ] && [ -d "$d/games" ]; then old=$d; break; fi; done
[ -n "$old" ] || { echo "nothing to go back to"; exit 1; }
rm -rf "$app/.public" "$app/.public.old"; cp -a "$old/public" "$app/.public"; cp "$old/dream-dungeon" "$app/.new"; chmod 755 "$app/.new"
trap 'systemctl --user start dream-dungeon' EXIT
systemctl --user stop dream-dungeon
now=$all/set-aside-$(date +%Y%m%d-%H%M%S); mkdir -p "$now/games"; cp -a "$app/dream-dungeon" "$now/"; mv "$app/public" "$now/public"
(cd "$app" && for f in save*.json games/*.json; do [ -f "$f" ] && cp -a "$f" "$now/games/"; done) || true
mv "$app/.public" "$app/public"; mv "$app/.new" "$app/dream-dungeon"
for f in "$old"/games/*.json; do [ -f "$f" ] || continue; b=$(basename "$f"); case "$b" in save*) cp -a "$f" "$app/$b";; *) cp -a "$f" "$app/games/$b";; esac; done
trap - EXIT; systemctl --user start dream-dungeon
n=0; while [ $n -lt 15 ]; do sleep 1; curl -fs -m 2 http://127.0.0.1:8667/dungeon/ 2>/dev/null | grep -q "The Dungeon" && { echo "back to $old; what was there is in $now"; exit 0; }; n=$((n+1)); done
echo "the old one does not answer"; exit 1
