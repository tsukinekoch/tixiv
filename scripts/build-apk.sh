#!/usr/bin/env bash
# Builds the signed release package. $1 is the processor (aarch64, x86_64), $2 where to put it.
# TIXIV_KEYSTORE and TIXIV_KEY_PASSWORD name the owner's key. Without them a throwaway key is made,
# good for trying out only: Android refuses to put a package with another key over it.
set -euo pipefail
out=$(realpath -m "$2"); cd "$(dirname "$0")/.."
if [ -z "${TIXIV_KEYSTORE:-}" ]; then
  export TIXIV_KEYSTORE="${RUNNER_TEMP:-/tmp}/throwaway.keystore" TIXIV_KEY_PASSWORD=throwaway
  [ -f "$TIXIV_KEYSTORE" ] || keytool -genkeypair -keystore "$TIXIV_KEYSTORE" -storetype PKCS12 -alias tixiv -keyalg RSA -keysize 2048 -validity 30 -storepass throwaway -dname CN=throwaway
fi
tauri android build --apk --target "$1"
apk=$(find src-tauri/gen/android/app/build/outputs/apk -path '*release*' -name '*.apk' | head -1)
case "$apk" in ''|*unsigned*) echo "No signed package: $apk"; exit 1;; esac
"$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)/apksigner" verify --print-certs "$apk" | grep -i 'SHA-256'
mkdir -p "$(dirname "$out")"; cp "$apk" "$out"; ls -l "$out"
