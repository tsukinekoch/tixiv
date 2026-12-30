#!/usr/bin/env bash
# Everything needed to build and test on a fresh Ubuntu machine (cloud session, Codespaces, CI).
# Pass --windows to also cross-build the Windows exe from here.
set -euo pipefail
S=$([ "$(id -u)" = 0 ] || echo sudo)
P="libwebkit2gtk-4.1-dev librsvg2-dev libssl-dev webkit2gtk-driver xvfb fonts-noto-cjk"
[ "${1:-}" = --windows ] && P="$P mingw-w64"
$S apt-get update -qq
$S env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends build-essential pkg-config $P
if [ "${1:-}" = --windows ]; then rustup target add x86_64-pc-windows-gnu; fi
