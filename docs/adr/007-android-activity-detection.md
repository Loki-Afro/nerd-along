# ADR 007 — Optional Android activity detection

**Status:** Accepted

## Decision

Use Google Play services activity transitions through a local Expo Android module. Automatic detection is off by default. Request physical activity permission only when the user explicitly enables detection. Keep detection off after denial and turn it off when permission is revoked.

Expose independent discovery preferences for stationary, walking, running, cycling, vehicle travel, and Unknown. Initially allow stationary, walking, and Unknown. The Unknown preference covers the period before the first recognized activity, transition gaps, and unavailable recognition. Use transitions for the five concrete activities and keep the latest estimate in private local preferences so background discovery can read it.

Check the activity before selecting a hint and again before recording or delivering it. Keep existing manual pause, snooze, radius, and cooldown checks. Manual reading and playback remain available.

## Consequences

- Activity detection requires available Google Play services and an Android device. The setting is exposed on Android.
- Detection can lag or be uncertain. Real walking, cycling, and vehicle transitions require physical-device checks.
- Turning detection off unregisters its transition callback. Restarting the app restores opted-in monitoring without requesting permission again.
- The new native module requires a rebuilt APK.

[Activity recognition transitions](https://developer.android.com/develop/sensors-and-location/location/transitions) · [Android activity permission](https://developer.android.com/about/versions/10/privacy/changes#physical-activity-recognition)
