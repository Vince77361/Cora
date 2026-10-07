#!/bin/sh
# Own Cora data directory; never silently opens or imports a legacy Rita DB.
set -eu
CORA_APP_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$CORA_APP_ROOT"
CORA_NODE_BIN=${CORA_NODE_BIN:-/Users/boramlim/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node}
if [ ! -x "$CORA_NODE_BIN" ]; then CORA_NODE_BIN=$(command -v node); fi
PATH="$(dirname "$CORA_NODE_BIN"):$PATH"
export PATH
export CORA_PRODUCT_MODE=${CORA_PRODUCT_MODE:-focused}
export CORA_SCHEDULER=${CORA_SCHEDULER:-0} CORA_SCHEDULER_AI=${CORA_SCHEDULER_AI:-0}
export CORA_LLM_TIER=test
export CORA_PORT=${CORA_PORT:-3210}
export CORA_LOCAL_MODE=${CORA_LOCAL_MODE:-production}
export CORA_DATA_DIR=${CORA_DATA_DIR:-"$CORA_APP_ROOT/data/cora"}
printf 'Cora 데이터 위치: %s\n' "$CORA_DATA_DIR"
exec "$CORA_NODE_BIN" scripts/run-local.mjs
