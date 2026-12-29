#!/usr/bin/env bash
# Build and run FLICKLONG Studio.
#
# Usage:
#   ./run.sh                       # build and run on http://127.0.0.1:8080
#   FLICK_PORT=8090 ./run.sh       # run on a custom port
#   FLICK_DB_PATH=data/test.db ./run.sh
#   SKIP_BUILD=1 ./run.sh          # skip rebuild (requires existing bin/flicklong-server)
#   RUN_TESTS=1 ./run.sh           # run blood test/check/lint before building
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

export PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"

PORT="${FLICK_PORT:-8080}"
DB_PATH="${FLICK_DB_PATH:-data/flicklong.db}"
BIN="./bin/flicklong-server"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
    sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
fi

if ! command -v blood >/dev/null 2>&1; then
    echo "Error: 'blood' compiler not found. Install Blood 0.0.25 or add it to PATH." >&2
    exit 1
fi

for tool in ffmpeg ffprobe pdftotext unzip; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        echo "Warning: '$tool' not found on PATH — some export/import/audio features will be unavailable." >&2
    fi
done

if [[ "${RUN_TESTS:-0}" == "1" ]]; then
    echo "==> blood test"
    blood test
    echo "==> blood check ."
    blood check .
    echo "==> blood lint ."
    blood lint .
fi

mkdir -p bin "$(dirname "$DB_PATH")"

if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
    echo "==> Building $BIN"
    blood build server.main -o "$BIN"
elif [[ ! -x "$BIN" ]]; then
    echo "Error: SKIP_BUILD=1 set but $BIN is missing or not executable." >&2
    exit 1
fi

if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
    echo "Error: port $PORT is already in use. Stop the existing server or set FLICK_PORT=<other port>." >&2
    exit 1
fi

echo "==> Starting FLICKLONG Studio on http://127.0.0.1:$PORT (DB: $DB_PATH)"
exec env FLICK_PORT="$PORT" FLICK_DB_PATH="$DB_PATH" "$BIN"
