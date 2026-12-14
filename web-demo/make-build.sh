#!/bin/sh
# Builds web-demo/build: a clean folder with only what the cloud demo needs.
# Only the made-up demo company goes in. No TTK pack, no TTK data, no .env, no keys.
set -e
cd "$(dirname "$0")/.."
B=web-demo/build
rm -rf "$B"; mkdir -p "$B/web-demo" "$B/companies" "$B/data/companies/northwind-demo"
cp -R src brain "$B/"
rm -f "$B/src/speaker.js" "$B/src/vad.js"
cp -R companies/northwind-demo "$B/companies/"
# data/ is not in git: make the made-up sales copy if it isn't here (the demo's "today" is 30 November 2026)
[ -f data/companies/northwind-demo/local.sqlite ] || VAANI_COMPANY=northwind-demo DEMO_TODAY=2026-11-30 node scripts/make-demo-copy.js
cp data/companies/northwind-demo/local.sqlite "$B/data/companies/northwind-demo/"
if [ -d web-demo/data ]; then cp -R web-demo/data "$B/web-demo/"; else echo "Note: web-demo/data is missing, so the HR, Supply and Service roles will say they are not set up"; fi
cp -R web-demo/public web-demo/server.mjs web-demo/accounts.mjs web-demo/calc.js web-demo/codes.mjs "$B/web-demo/"
cp web-demo/deploy/Dockerfile web-demo/deploy/package.json "$B/"
printf 'node_modules\n.DS_Store\n' > "$B/.dockerignore"
# Safety check: nothing from TTK or any secret may be in the build.
if grep -rIl --exclude-dir=node_modules -i "ttk-prestige/\|MSSQL_PASSWORD=\|ELEVEN.*KEY=" "$B" | grep -v "\.md$" | head -1 | grep -q .; then echo "Stopped: possible TTK or secret content found"; exit 1; fi
test ! -e "$B/companies/ttk-prestige" && test ! -e "$B/.env"
echo "Build ready in $B"
