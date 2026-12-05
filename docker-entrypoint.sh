#!/bin/sh
# Startet als root nur, um die Datenordner dem Benutzer "node" zu geben,
# und läuft danach ohne Root-Rechte weiter.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR" "$BACKUP_DIR"
  chown -R node:node "$DATA_DIR" "$BACKUP_DIR"
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
