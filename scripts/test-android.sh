#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

app_apk=${1:-android/app/build/outputs/apk/release/app-release.apk}
test_apk=${2:-tests/android/build/outputs/apk/debug/nerd-along-android-tests-debug.apk}
adb_command="${ANDROID_HOME:+${ANDROID_HOME}/platform-tools/}adb"
reports=test-results/android
mkdir -p "$reports"

test -f "$app_apk"
test -f "$test_apk"
"$adb_command" wait-for-device
if [[ $("$adb_command" shell getprop ro.kernel.qemu | tr -d '\r') != 1 ]]; then
  echo 'Use a disposable Android emulator; these tests reset the installed app data.' >&2
  exit 1
fi

collect_reports() {
  "$adb_command" shell cmd deviceidle unforce >/dev/null 2>&1 || true
  "$adb_command" shell dumpsys battery reset >/dev/null 2>&1 || true
  "$adb_command" logcat -d > "$reports/logcat.txt" 2>&1 || true
  "$adb_command" exec-out screencap -p > "$reports/final-screen.png" || true
}
trap collect_reports EXIT

"$adb_command" shell wm size 540x960
"$adb_command" shell wm density 160
"$adb_command" shell settings put system screen_off_timeout 1800000
"$adb_command" shell settings put global window_animation_scale 0
"$adb_command" shell settings put global transition_animation_scale 0
"$adb_command" shell settings put global animator_duration_scale 0
# Some Google APIs images show an unrelated Wellbeing startup ANR over the app.
"$adb_command" shell pm disable-user --user 0 com.google.android.apps.wellbeing >/dev/null 2>&1 || true
"$adb_command" install -r "$app_apk"
"$adb_command" install -r "$test_apk"
"$adb_command" shell pm clear app.placecompanion.prototype
"$adb_command" logcat -c
"$adb_command" shell am instrument -w -r \
  -e class app.nerdalong.tests.NerdAlongAndroidTest \
  app.nerdalong.tests/androidx.test.runner.AndroidJUnitRunner | tee "$reports/instrumentation.txt"

# Android's instrument command can exit zero even when JUnit reports a failure.
grep -Eq '^OK \([1-9][0-9]* tests?\)' "$reports/instrumentation.txt"
! grep -Eq 'FAILURES!!!|INSTRUMENTATION_FAILED|INSTRUMENTATION_ABORTED' "$reports/instrumentation.txt"
