#!/bin/bash
# Saves a new database password into Vaani's private settings file (.env) without showing it on screen.
# Run it in Terminal and type the password when asked; nobody else sees it, and it is not printed or logged.
cd "$(dirname "$0")/.." || exit 1
read -r -s -p "New database password (it will not be shown): " PW; echo
[ -z "$PW" ] && { echo "Nothing typed. Nothing changed."; exit 1; }
PW="$PW" python3 - <<'PY'
import os, re
p = ".env"; pw = os.environ["PW"]
lines = open(p).read().splitlines()
out = [l for l in lines if not l.startswith("MSSQL_PASSWORD=")] + ["MSSQL_PASSWORD=" + pw]
open(p, "w").write("\n".join(out) + "\n"); os.chmod(p, 0o600)
PY
echo "Saved. Close and reopen Vaani to use it."
