#!/usr/bin/env bash
# What a GitHub Ubuntu machine still lacks for building the Android app. It brings Java, the SDK and an NDK itself.
# Give the Rust targets wanted, e.g. aarch64-linux-android.
set -euo pipefail
rustup target add "$@"
npm install -g @tauri-apps/cli@2.13.1
NDK=${ANDROID_NDK_LATEST_HOME:-${ANDROID_NDK_HOME:?No NDK on this machine}}
echo "NDK_HOME=$NDK" >> "$GITHUB_ENV"
echo "JAVA_HOME=$JAVA_HOME_21_X64" >> "$GITHUB_ENV"
"$NDK/ndk-build" --version | head -1
