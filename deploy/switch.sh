#!/bin/sh
# Run by deploy.ship on the machine that serves the game, in the folder with `current`. Puts `current` in the game's own folder and starts it.
# What was there is kept first. If the new one does not answer, the old one is put back here and this fails, so nobody has to be awake.
set -eu
new=$(cd current && pwd -P); app=$HOME/apps/dream-dungeon-public; old=$HOME/apps/dream-dungeon-backups/$(date +%Y%m%d-%H%M%S)
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
[ "${1:-}" = stop ] && { systemctl --user stop dream-dungeon; exit 0; }
# one file for each kind of processor; what was kept from before has only the one that ran here
bin() { [ -f "$1/dream-dungeon.$(uname -m)" ] && echo "$1/dream-dungeon.$(uname -m)" || echo "$1/dream-dungeon"; }
test -x "$(bin "$new")"
test -s "$new/public/index.html"
test -d "$app"
# the lit rooms of three dungeons are about 1 GB, less than the game before kept; 8 leaves the machine room for everybody else
free=$(df -Pk "$app" | awk 'NR==2{print int($4/1048576)}'); [ "$free" -ge 8 ] || { echo "only $free GB free, 8 needed"; exit 1; }
umask 077
mkdir -p "$(dirname "$old")"; mkdir "$old"; mkdir "$old/saves" "$old/saves/games"; cp -a "$app/dream-dungeon" "$app/public" "$old/"
# Stop the writer for the final save snapshot. If it fails, restart the untouched game.
trap 'trap - EXIT HUP INT TERM; systemctl --user start dream-dungeon; exit 1' EXIT
trap 'exit 1' HUP INT TERM
systemctl --user stop dream-dungeon
# A completed stop job alone does not confirm the room writer exited cleanly.
# Leave the restart trap armed until the previous process and saves are verified.
result=$(systemctl --user show dream-dungeon --property=Result --value)
state=$(systemctl --user show dream-dungeon --property=ActiveState --value)
if [ "$result" != success ] || [ "$state" != inactive ]; then
  echo "unconfirmed Dungeon shutdown, refusing to replace the game" >&2
  exit 1
fi
(cd "$app" && for f in save*.json games/*.json; do
  [ -f "$f" ] || continue
  cp -a "$f" "$old/saves/$f" && cmp "$f" "$old/saves/$f" || exit 1
done)
# the page and the server change together or not at all
put() {
  rm -rf "$app/.public" "$app/.public.old" && cp -a "$1/public" "$app/.public" && cp "$(bin "$1")" "$app/.new" && chmod 755 "$app/.new" &&
  mv "$app/public" "$app/.public.old" && mv "$app/.public" "$app/public" && mv "$app/.new" "$app/dream-dungeon" && rm -rf "$app/.public.old"
}
up() { n=0; while [ $n -lt 10 ]; do sleep 1; curl -fs -m 2 "${DUNGEON_AT:-http://127.0.0.1:8667/dungeon/}" 2>/dev/null | grep -q "The Dungeon" && return 0; n=$((n+1)); done; return 1; }
back() {
  echo "$1: the old one goes back"; trap - EXIT HUP INT TERM; set -e
  systemctl --user stop dream-dungeon
  # Never overwrite saves while a candidate may still be writing them.
  state=$(systemctl --user show dream-dungeon --property=ActiveState --value)
  [ "$state" = inactive ] || { echo "rollback stopped before save restore: shutdown unconfirmed" >&2; exit 1; }
  # Retain progress written during the health probe before any save is replaced.
  mkdir "$old/candidate" "$old/candidate/games"
  (cd "$app" && for f in save*.json games/*.json; do
    [ -f "$f" ] || continue
    cp -a "$f" "$old/candidate/$f" && cmp "$f" "$old/candidate/$f" || exit 1
  done)
  # A room created by a newer generator cannot be loaded by the old binary.
  # Retain both the verified copy and the original outside the live namespace.
  mkdir "$old/new-rooms" "$old/new-rooms/games"
  (cd "$app" && for f in save*.json games/*.json; do
    [ -f "$f" ] || continue
    [ ! -f "$old/saves/$f" ] || continue
    cmp "$f" "$old/candidate/$f" && mv "$f" "$old/new-rooms/$f" || exit 1
  done)
  for f in "$old"/saves/save*.json "$old"/saves/games/*.json; do
    [ -f "$f" ] || continue
    dest=$app/${f#"$old/saves/"}
    cp -a "$f" "$dest.restore"
    cmp "$f" "$dest.restore"
    mv "$dest.restore" "$dest"
  done
  [ -d "$app/public" ] || mv "$app/.public.old" "$app/public"
  put "$old"
  systemctl --user start dream-dungeon
  up || { echo "rollback failed its health check" >&2; exit 1; }
  echo "the old one answers"; exit 1
}
trap 'back "stopped half way"' EXIT; trap 'exit 1' HUP INT TERM
put "$new" || back "could not copy the new one"
systemctl --user restart dream-dungeon || back "it does not start"
up || { why=$(journalctl --user -u dream-dungeon -n 3 --no-pager -o cat 2>/dev/null | cut -c1-200 | tr '\n' ' '); back "the new one does not answer on $(uname -m) ($why)"; }
if [ -f "$new/public/release.txt" ]; then
  url=${DUNGEON_AT:-http://127.0.0.1:8667/dungeon/}
  served=$(curl -fsS -m 5 "${url%/}/release.txt") || back "release check failed"
  [ "$served" = "$(cat "$new/public/release.txt")" ] || back "wrong release served"
fi
trap - EXIT
echo "serving $(basename "$new"); the one before is in $old"
# Retain rollback snapshots until the owner verifies a separate backup.
