#!/usr/bin/env bash
# Runs on a booted emulator: installs the debug APK, lets it join the test server and saves screenshots.
#   scripts/android-check.sh <apk> <output folder>
set -uo pipefail
apk=$1
out=$2
pkg=com.just900.mineflayer
mkdir -p "$out"

fail() {
  echo "FAILED: $1"
  adb logcat -d -s M900:* AndroidRuntime:E chromium:* > "$out/logcat.txt" || true
  adb exec-out screencap -p > "$out/failed.png" || true
  tail -80 "$out/logcat.txt"
  exit 1
}
wait_log() {
  for _ in $(seq 1 "$2"); do
    adb logcat -d -s M900:* | grep -q "$1" && return 0
    sleep 2
  done
  return 1
}

adb install -r "$apk" || fail install
adb shell pm grant $pkg android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || true
# an emulator's own launcher sometimes stops responding, and its dialog would cover the app
adb shell settings put global hide_error_dialogs 1
adb logcat -c
# 10.0.2.2 is the host machine, where the test server runs
adb shell am start -n $pkg/.MainActivity --es connect 10.0.2.2:25565 || fail launch
wait_log "engine ready" 90 || fail "engine did not start"
wait_log "status online" 90 || fail "bot did not join"
sleep 8
adb exec-out screencap -p > "$out/dashboard.png"

# the connection has to survive the app being in the background
adb shell input keyevent KEYCODE_HOME
sleep 20
adb shell dumpsys activity services $pkg | grep -q isForeground=true || fail "no foreground service"
adb shell am start -n $pkg/.MainActivity
sleep 5
adb logcat -d -s M900:* | grep "status " | tail -1 | grep -q "status online" || fail "connection dropped in the background"
adb exec-out screencap -p > "$out/resumed.png"

# bottom bar: Console, Control, More
size=$(adb shell wm size | grep -o '[0-9]*x[0-9]*' | tail -1)
w=${size%x*}
h=${size#*x}
density=$(adb shell wm density | grep -o '[0-9]*' | tail -1)
y=$((h - 48 * density / 160 - 28 * density / 160))
tap_tab() { adb shell input tap $((w * $1 / 10 + w / 10)) "$2"; sleep 3; }
tap_tab 2 $y
adb exec-out screencap -p > "$out/console.png"
tap_tab 6 $y
adb exec-out screencap -p > "$out/control.png"
adb logcat -d -s M900:* AndroidRuntime:E chromium:* > "$out/logcat.txt"
grep -q "FATAL EXCEPTION" "$out/logcat.txt" && fail "the app crashed"
grep -qi "Uncaught" "$out/logcat.txt" && fail "interface script error"
echo "android check passed"
