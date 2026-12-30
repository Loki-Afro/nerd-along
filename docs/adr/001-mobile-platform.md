# ADR 001 — Mobile framework and build strategy

**Status:** Accepted

## Context

The concept calls for Android as the first test platform and iOS support from the start. The experience depends on location permissions, notifications, and speech, which must be checked on devices.

## Options

- Expo with React Native and TypeScript, using development builds for native capabilities.
- Flutter with Dart.
- Native Android first, followed by a separate iOS client.

## Decision

Use Expo SDK 56, React Native, and TypeScript with device builds. The user delegated the framework choice and prioritized battery use and background capability. Use Expo Location with a top-level TaskManager handler, an Android location foreground service, and iOS background location configuration.

## Consequences

- Location updates run during an explicit outing. The app uses balanced accuracy, movement thresholds and deferred updates where supported. Discovery also imposes its own time and distance thresholds before sending a query.
- Pause stops tracking. The operating system or manufacturer may suspend background updates. On iOS, the prototype delivers background audio hints as notifications with a Play action.
- SQLite stores downloaded areas, preferences, and discovery history on the device. App UI, source lookup, and ranking share the same TypeScript implementation across platforms.
- Expo Go is unsuitable for background location testing. Verify the app on Android first and use a signed device build for iOS checks. [Expo Location](https://docs.expo.dev/versions/v56.0.0/sdk/location/) · [Expo SDK 56](https://expo.dev/changelog/sdk-56)
