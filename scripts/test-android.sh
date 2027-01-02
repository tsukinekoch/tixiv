#!/usr/bin/env bash
# Runs the Android app on an emulator. $1 is the test build (made with PC_BASE), $2 the release build.
set -euo pipefail
cd "$(dirname "$0")/.."
export OUT="${OUT:-/tmp/android}" PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
IMG="system-images;android-36;google_apis;x86_64" T=$(ls -d "$ANDROID_HOME"/cmdline-tools/*/bin | tail -1); mkdir -p "$OUT"
(yes || true) | "$T/sdkmanager" --install emulator "$IMG" > /dev/null
export ANDROID_AVD_HOME="$OUT/avd"; mkdir -p "$ANDROID_AVD_HOME"
echo no | "$T/avdmanager" create avd -f -n tixiv -k "$IMG" -d pixel_7 > /dev/null
emulator -avd tixiv -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -memory 4096 > "$OUT/emulator.log" 2>&1 &
E=$!
trap 'tail -25 "$OUT/emulator.log"; adb emu kill > /dev/null 2>&1 || true; rm -rf "$ANDROID_AVD_HOME"' EXIT
sleep 8; kill -0 $E || { echo "The emulator closed by itself"; exit 1; }
timeout 120 adb wait-for-device; timeout 600 bash -c 'until [ "$(adb shell getprop sys.boot_completed | tr -d "\r")" = 1 ]; do sleep 3; done'
# The slow machine makes Android complain about its own parts, in a window that would take every press.
adb shell settings put global hide_error_dialogs 1; adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null 2>&1 || true
adb shell settings put system screen_off_timeout 1800000; adb shell input keyevent 82; adb shell dumpsys package com.google.android.webview | grep -m1 versionName || true
# Nothing here may reach the real pixiv; the stand-in comes over the cable.
adb shell cmd connectivity airplane-mode enable; sleep 3
node test/android.mjs "$1"
# The release build is shrunk, which could drop the parts that are found by name only.
adb uninstall dev.tsukineko.tixiv; adb install "$2"; adb logcat -c
adb shell am start -W -n dev.tsukineko.tixiv/.MainActivity; sleep 15
adb exec-out screencap -p > "$OUT/7-release.png"
# A page tells what it says only some time after it is first asked.
seen() { for _ in 1 2 3 4 5 6; do adb shell uiautomator dump /sdcard/u.xml > /dev/null 2>&1 || true; if adb shell cat /sdcard/u.xml | grep 'pixivにログイン' > /dev/null; then return 0; fi; sleep 4; done; return 1; }
seen || { adb logcat -d | grep -iE 'AndroidRuntime|tixiv|rust' | tail -60; echo "The release build shows no sign-in button"; exit 1; }
echo "ok release build starts"
# Without a network the sign-in page is Android's error page, but it has to come up over the app.
b=$(adb shell cat /sdcard/u.xml | grep -o 'pixivにログイン"[^>]*bounds="[^"]*"' | head -1 | grep -o '[0-9]\+' | tail -4 | tr '\n' ' '); set -- $b
adb logcat -c; adb shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)); sleep 8
adb exec-out screencap -p > "$OUT/8-release-signin.png"
adb shell uiautomator dump /sdcard/u.xml > /dev/null 2>&1 || true
if adb shell cat /sdcard/u.xml | grep -E 'accounts.pixiv.net|ERR_' > /dev/null; then echo "ok release build opens the sign-in page"
else adb logcat -d | grep -iE 'AndroidRuntime|tauri|plugin|PixivPage|Exception|RustStd|Console' | tail -80; adb shell cat /sdcard/u.xml | head -c 3000; echo "The sign-in page did not come up"; exit 1; fi
