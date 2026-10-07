#!/bin/sh
set -eu
CORA_ENTRY_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ -x "$CORA_ENTRY_DIR/../../apps/trend-hub/scripts/start-cora-local.sh" ]; then
 exec "$CORA_ENTRY_DIR/../../apps/trend-hub/scripts/start-cora-local.sh"
fi
exec "$CORA_ENTRY_DIR/../../work/cora-source/Cora/apps/trend-hub/scripts/start-cora-local.sh"
