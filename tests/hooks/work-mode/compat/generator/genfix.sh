#!/bin/bash
# (c) 2026 Danaco Official. All rights reserved.
# Danaco Code
# Version: 1.1.0
#
# Nagrywa wyniki pierwowzoru: genfix.sh evidence reports supervisor debugger team
set -u
cd "$(dirname "$0")" || exit 1
FIX="$(cd ../fixtures && pwd)"
SCRIPTS_DIRECTORY="${SCRIPTS_DIRECTORY:-/danaco-nexus/danaco-config/danaco-server-config/hooks/work-mode/scripts}"
export SCRIPTS_DIRECTORY
PORT=18934
WORK="$(mktemp -d)"
mkdir -p "$WORK/gw"
/usr/bin/python3 -B fakegw.py $PORT "$WORK/gw" &
GW=$!
trap 'kill $GW 2>/dev/null; rm -rf "$WORK" /tmp/cmpfix' EXIT
for M in "$@"; do
  (cd "$WORK" && /usr/bin/python3 -B "$OLDPWD/gen_$M.py" >/dev/null)
  rm -rf /tmp/cmpfix; mkdir /tmp/cmpfix
  export FAKEGW_PORT=$PORT
  CMP_CODE="$FIX/code" PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -B pydrive.py "$M" "$WORK/cases-$M.json" "$FIX/expected-$M.json" /tmp/cmpfix || echo "PYFAIL $M"
  cp "$WORK/cases-$M.json" "$FIX/cases-$M.json"
  echo "$M ok"
done
