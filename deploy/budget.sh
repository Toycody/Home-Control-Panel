#!/usr/bin/env bash
# Home Control Panel — connect the Budget tab to the household budget-summary service.
# Run as root on the panel LXC:   bash /opt/home-control-panel/deploy/budget.sh [http://192.168.68.227:8091]
#
# Asks for the SUMMARY_TOKEN (not shown as you type) and writes a small nginx snippet that
# proxies /budget/summary.json to the service and adds the token, so the tablet never holds it.
# Read-only: only that one file is passed through. Safe to re-run (e.g. after a new token).
set -euo pipefail

URL="${1:-http://192.168.68.227:8091}"
URL="${URL%/}"
SNIPPET=/etc/nginx/snippets/hcp-budget.conf
SITE=/etc/nginx/sites-available/home-control-panel

if [[ $EUID -ne 0 ]]; then echo "Run as root." >&2; exit 1; fi
if [[ ! "$URL" =~ ^https?://[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; then echo "Address should look like http://192.168.68.227:8091" >&2; exit 1; fi
if [[ ! -f "$SITE" ]]; then echo "No panel nginx site at $SITE: run install.sh first." >&2; exit 1; fi

read -r -s -p "Budget SUMMARY_TOKEN: " TOKEN; echo
if [[ ! "$TOKEN" =~ ^[A-Za-z0-9_-]{16,}$ ]]; then echo "That doesn't look like the token (letters and digits, from .summary.env)." >&2; exit 1; fi

mkdir -p /etc/nginx/snippets
umask 077
cat > "$SNIPPET" <<CONF
# Written by deploy/budget.sh. Holds the budget token: keep private (mode 600).
location = /budget/summary.json {
  proxy_pass $URL/summary.json;
  proxy_set_header Authorization "Bearer $TOKEN";
  proxy_set_header Host \$proxy_host;
  proxy_hide_header Set-Cookie;
  proxy_connect_timeout 5s;
  proxy_read_timeout 20s;
}
CONF
chmod 600 "$SNIPPET"
unset TOKEN

if ! grep -q 'hcp-budget' "$SITE"; then
  cp "$SITE" "$SITE.bak"
  # add the include just before the server block's closing brace (the last "}" in the file)
  tac "$SITE.bak" | awk '!done && /^}/ { print; print "  include /etc/nginx/snippets/hcp-budget*.conf;"; done = 1; next } 1' | tac > "$SITE"
  echo "==> Added the budget include to $SITE (backup: $SITE.bak)"
fi

if ! nginx -t 2>/dev/null; then
  nginx -t || true
  [[ -f "$SITE.bak" ]] && cp "$SITE.bak" "$SITE"
  echo "nginx config test failed; the site file was put back. Nothing was reloaded." >&2
  exit 1
fi
systemctl reload nginx
CODE=$(curl -s -o /dev/null -w '%{http_code}' http://localhost/budget/summary.json || true)
echo "Budget through the proxy: HTTP $CODE (200 = working, 401 = wrong token, 502 = service not reachable)"
