#!/bin/bash
# Only ever initialize and remove the directory allocated by this invocation.
set -euo pipefail
cd "$(dirname "$0")/.."
unset PGSERVICE PGHOSTADDR PGOPTIONS PGPASSWORD
export PGUSER="$(id -un)"
root="$(mktemp -d /tmp/ndr-ledger.XXXXXX)"
[[ "$root" =~ ^/tmp/ndr-ledger\.[a-zA-Z0-9]{6}$ ]] || exit 1
export NDR_TEST_SOCKET="$root"
cleanup() {
  if [[ -f "$root/data/postmaster.pid" ]]; then
    pg_ctl -D "$root/data" stop -m fast -s || return 1
  fi
  [[ "$root" =~ ^/tmp/ndr-ledger\.[a-zA-Z0-9]{6}$ ]] && rm -rf -- "$root"
}
trap cleanup EXIT
initdb -D "$root/data" --auth-local=trust --auth-host=reject --no-locale -E UTF8 >/dev/null
pg_ctl -D "$root/data" -l "$root/log" -o "-k $root -p 55439 -c listen_addresses= -c unix_socket_permissions=0700" start -s
createdb -h "$root" -p 55439 ndr_ledger_test
files=()
for f in server/db/migrations/*.sql; do files+=(-f "$f"); done
psql -X -q -1 -h "$root" -p 55439 -d ndr_ledger_test -v ON_ERROR_STOP=1 "${files[@]}"
case "${1:-test}" in
  test) npm test ;;
  desk) node server/src/demo.ts ;;
  *) exit 2 ;;
esac
