#!/usr/bin/env bash
# ---------------------------------------------------------------------
# Teste les migrations PNDA-Cultura sur un PostgreSQL + PostGIS + pgTAP
# jetable (sans Docker, sans projet Supabase).
#
# Prérequis (Ubuntu/Debian) :
#   sudo apt-get install postgresql-16 postgresql-16-postgis-3 postgresql-16-pgtap
# Usage :
#   bash scripts/test-db/run.sh
# ---------------------------------------------------------------------
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PORT="${PGPORT_TEST:-54329}"
DATA="$(mktemp -d)"
LOG="$DATA/server.log"
export PGHOST=127.0.0.1 PGPORT="$PORT" PGUSER=postgres

cleanup() { "$PGBIN/pg_ctl" -D "$DATA" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DATA"; }
trap cleanup EXIT

"$PGBIN/initdb" -D "$DATA" -U postgres -A trust >/dev/null
"$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -k $DATA -c listen_addresses=127.0.0.1" -l "$LOG" -w start >/dev/null

PSQL=(psql -X -q -v ON_ERROR_STOP=1 -d postgres)

echo "→ Shim Supabase"
"${PSQL[@]}" -f "$ROOT/scripts/test-db/supabase_shim.sql"

for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "→ Migration $(basename "$f")"
  "${PSQL[@]}" -f "$f"
done

"${PSQL[@]}" -c "create extension if not exists pgtap with schema extensions;"

status=0
for t in "$ROOT"/supabase/tests/*.test.sql; do
  echo "→ Tests $(basename "$t")"
  out="$(psql -X -v ON_ERROR_STOP=1 -d postgres -At -f "$t" 2>&1)" || status=1
  echo "$out" | grep -E '^(not ok|ok|#|1\.\.)' || true
  if echo "$out" | grep -qE '^not ok|ERROR|Looks like'; then
    echo "$out" | grep -E 'ERROR|Looks like|#' || true
    status=1
  fi
done

if [ "$status" -eq 0 ]; then echo "✔ Tous les tests passent"; else echo "✘ Des tests échouent"; fi
exit "$status"
