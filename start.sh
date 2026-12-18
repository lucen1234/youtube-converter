#!/bin/sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js ist nicht installiert."
  echo "Lade es von https://nodejs.org herunter, installiere es und starte dieses Skript erneut."
  exit 1
fi
exec node server.js
