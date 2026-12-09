#!/bin/sh
# Container start for TubeDesk Cloud. A volume that was just attached belongs to root, so when the container starts as
# root this hands the data folder to the unprivileged "node" user and then runs the server as that user.
# Started as any other user (docker run --user ...), it runs the command as is.
set -e
DATA="${TUBEDESK_DATA_DIR:-/data}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA"
  # only the top folder and anything not yet owned by node: fast on a large volume
  chown node:node "$DATA"
  find "$DATA" -mindepth 1 ! -user node -exec chown -h node:node {} + 2>/dev/null || true
  exec setpriv --reuid=node --regid=node --init-groups env HOME=/home/node "$@"
fi
exec "$@"
