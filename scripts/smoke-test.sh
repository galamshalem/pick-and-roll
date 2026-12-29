#!/usr/bin/env bash
# Runs the whole app the way a new person would, on throwaway data, and checks it.
# It uses its own project name and port, so it can run next to a real copy.
#
#   scripts/smoke-test.sh        # needs Docker, git, curl and python3; takes a few minutes the first time
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT=pick-and-roll-smoke
export WEB_PORT="${SMOKE_PORT:-8218}" SAMPLE_DATA=true
URL="http://127.0.0.1:$WEB_PORT"

if [ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")" ] ||
  docker volume inspect "${PROJECT}_data" >/dev/null 2>&1; then
  echo "Something named $PROJECT already exists. If it is left over from this test, remove it with:"
  echo "  docker compose -p $PROJECT down -v"
  exit 1
fi

WORK="$(mktemp -d)"
COPY="$WORK/copy"
JAR="$WORK/cookies"
compose() { docker compose -p "$PROJECT" --project-directory "$COPY" "$@"; }
finish() {
  status=$?
  trap - EXIT
  if [ "$status" -ne 0 ]; then
    echo "FAILED. Last messages:"
    compose logs --tail 30 || true
  fi
  compose down -v --rmi local >/dev/null 2>&1 || echo "Could not remove the test containers"
  rm -rf "${WORK:?}"
  exit "$status"
}
trap finish EXIT

ok() { echo "ok: $1"; }
fail() {
  echo "PROBLEM: $1"
  exit 1
}
same() { [ "$2" = "$3" ] || fail "$1: expected '$2', got '$3'"; ok "$1"; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 15 -b "$JAR" "$URL$1"; }
get() { curl -sS --max-time 15 -b "$JAR" "$URL$1"; }
post() { curl -sS --max-time 15 -b "$JAR" -c "$JAR" -H 'Content-Type: application/json' -d "$2" "$URL$1"; }
json() { python3 -c "import json, sys; d = json.load(sys.stdin); print($1)"; }

# A fresh copy: what Git has, plus new files that are not ignored. No database, no .env, nothing installed.
mkdir "$COPY"
(cd "$ROOT" && git ls-files -co --exclude-standard -z | while IFS= read -r -d '' file; do
  [ ! -e "$file" ] || printf '%s\0' "$file"
done | tar --null -T - -cf -) | tar -xf - -C "$COPY"
[ ! -e "$COPY/.env" ] || fail "the copy holds an .env file"

echo "Building and starting (the first time takes a few minutes)"
compose up --build -d --wait --quiet-pull >"$WORK/build.log" 2>&1 || {
  tail -40 "$WORK/build.log"
  fail "the app did not start"
}
ok "one command starts the app"

same "the first page opens" 200 "$(code /)"
same "a page inside the app opens directly" 200 "$(code /stats)"
same "a missing file is not answered with a page" 404 "$(code /assets/missing.js)"
same "it runs on sample games" True "$(get /api/health | json 'd["sample_data"]')"
same "games need a login" 401 "$(code /api/games)"

files="$(compose exec -T backend find / -xdev \( -path /proc -o -path /sys \) -prune -o \
  \( -name '*.db' -o -name '*.db-*' -o -name '.env*' \) -print 2>/dev/null | grep -v '^/data/' || true)"
same "no database or settings file is inside the image" "" "$files"
[ "$(compose exec -T backend id -u)" != 0 ] || fail "the backend runs as root"
ok "the backend is not root"

post /api/auth/register '{"email":"smoke@example.com","username":"smoke_test","password":"only-for-this-test"}' >/dev/null
same "a new user can register" smoke_test "$(get /api/auth/me | json 'd["username"]')"
# Tomorrow's games: none of them can start during the test.
today="$(get /api/games | json 'd["date"]')"
tomorrow="$(python3 -c "import datetime as d; print(d.date.fromisoformat('$today') + d.timedelta(days=1))")"
game="$(get "/api/games?date=$tomorrow" | json 'next(g["id"] for g in d["games"] if g["picks_open"])')"
same "a pick is locked" home "$(post "/api/games/$game/pick" '{"side":"home"}' | json 'd["pick"]["side"]')"

compose restart >/dev/null 2>&1
compose up -d --wait >/dev/null 2>&1
same "the pick survives a restart" home "$(get "/api/games/$game" | json 'd["pick"]["side"]')"

compose stop backend >/dev/null 2>&1
same "the backend stops cleanly" 0 "$(docker inspect -f '{{.State.ExitCode}}' "$(compose ps -aq backend)")"
same "pages still open without the backend" 200 "$(code /)"
same "the API says it is away" 503 "$(code /api/health)"
get /api/health | json 'd["code"], d["message"]' >/dev/null || fail "the 503 is not in the API's error shape"
ok "and says so in the API's error shape"

compose down >/dev/null 2>&1
compose up -d --wait >/dev/null 2>&1
same "the login and the pick survive new containers" home "$(get "/api/games/$game" | json 'd["pick"]["side"]')"

# Lose everything, and bring it back from a copy outside Docker.
PROJECT="$PROJECT" "$COPY/scripts/copy-backup.sh" "$WORK/backups" >/dev/null
backup="$(ls "$WORK"/backups/*.db)"
if compose run --rm -T backend python -m app.restore - --yes <"$backup" >/dev/null 2>&1; then
  fail "a restore was allowed while the app runs"
fi
ok "no restore while the app runs"
compose down -v >/dev/null 2>&1
compose run --rm -T backend python -m app.restore - --yes <"$backup" >/dev/null 2>&1 || fail "the restore didn't work"
compose up -d --wait >/dev/null 2>&1
same "a restore ends all logins" 401 "$(code /api/auth/me)"
post /api/auth/login '{"email":"smoke@example.com","password":"only-for-this-test"}' >/dev/null
same "the account and the pick are back after losing everything" home "$(get "/api/games/$game" | json 'd["pick"]["side"]')"
password="$(compose exec -T backend python -m app.set_password smoke@example.com | sed -n 's/^The new password.*: //p')"
same "a new password ends all logins" 401 "$(code /api/auth/me)"
post /api/auth/login "{\"email\":\"smoke@example.com\",\"password\":\"$password\"}" >/dev/null
same "and works" 200 "$(code /api/auth/me)"

echo "All checks passed"
