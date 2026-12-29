#!/usr/bin/env bash
# Makes a backup in the running app and copies it to this computer. Not for every day: a backup made by hand also
# counts among the 14 that the app keeps.
#
#   scripts/copy-backup.sh                                      # the app on this computer
#   DOCKER_HOST=ssh://name@server scripts/copy-backup.sh        # the app on a server
#
# The files go to ~/pick-and-roll-backups, or to the folder given after the command. They hold email addresses and
# scrambled passwords, so keep them private. How to restore one is in backend/README.md, under "Backups".
set -euo pipefail
umask 077

FOLDER="${1:-$HOME/pick-and-roll-backups}"
PROJECT="${PROJECT:-pick-and-roll}"

backend="$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=backend")"
[ -n "$backend" ] || {
  echo "The app isn't running in Docker, so there is nothing to copy." >&2
  exit 1
}
path="$(docker exec "$backend" python -m app.backup)"
sum="$(docker exec "$backend" python -c 'import hashlib, sys; print(hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest())' "$path")"

mkdir -p "$FOLDER"
file="$FOLDER/$(basename "$path")"
trap 'rm -f "$file.unfinished"' EXIT
docker exec "$backend" cat "$path" >"$file.unfinished"
[ "$(shasum -a 256 "$file.unfinished" | cut -d' ' -f1)" = "$sum" ] || {
  echo "The copy is not the same as the backup. Try again." >&2
  exit 1
}
mv "$file.unfinished" "$file"
echo "Copied to $file"
