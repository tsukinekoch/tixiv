#!/usr/bin/env bash
# All checks. The end-to-end run drives the real app against a stand-in pixiv and never contacts pixiv.
set -euo pipefail
cd "$(dirname "$0")/.."
node --test test/core.test.mjs
(cd src-tauri && cargo test --locked && cargo build --locked)
OUT="${OUT:-/tmp/e2e}" xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e.mjs
