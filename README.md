# Nerd Along

An Android-first Expo app for Android and iOS that surfaces nearby Wikipedia articles while someone walks or rides. The interface and project documentation are in English. Wikipedia discovery supports English and German.

See the [architecture decision records](docs/adr/README.md).

## Tests and checks

Use Node.js 22.13 or newer and Python 3. Run all checks before pushing any changes.

```sh
npm ci
npm run check
```

`npm run check` runs TypeScript checking, the app tests (`npm run test:app`), and the offline pack builder tests (`npm run test:packs`). `npm test` runs both test suites without type checking. Tests use Node's built-in test runner and Python's `unittest`; no emulator, API token, network connection, or downloaded Wikipedia pack is needed after dependencies are installed.

The app suite covers activity permission timing and preferences, discovery cancellation and delivery, SQLite migrations and read history, snooze, device speech completion and interruption, configurable radius and map queries, article formatting, narration requests, and offline pack selection. Storage and pack query tests use real in-memory SQLite databases. Native Android APIs and external services use test doubles. Real sensor classification and Android rendering still need device or emulator checks.

The **Tests** workflow runs on branch pushes and pull requests. After the fast checks pass, it builds the release APK and runs Kotlin/AndroidX integration tests on a Google APIs Android 15 emulator. These cover permission opt-in and denial, native activity transitions, Back navigation, notification actions and unread status, and a notification surviving screen-off/forced Doze. Fixtures are synthetic and live in a separate test APK. The production APK contains no test controls. CI saves the instrumentation output, logcat and a screenshot as `android-test-results`.

Both release workflows depend on the complete **Tests** workflow, including the emulator job, on their own commit before publishing APKs or Wikipedia packs. Failed or cancelled checks block publication. There is no Git hook; run `npm run check` before each push.

To run the Android tests locally, start a disposable Google APIs API 35 emulator and build the two APKs. The test command resets Nerd Along's data on that emulator.

```sh
npx expo prebuild --platform android --no-install
android/gradlew -p android :app:assembleRelease -PreactNativeArchitectures=x86_64
android/gradlew -p tests/android assembleDebug
npm run test:android
```

These emulator tests verify app behavior under synthetic events and Android power-state changes. They do not measure physical battery consumption or the accuracy of real movement classification.

## Run locally

Use Node.js 22, an Android SDK setup with API 36 and NDK `27.1.12297006`, and JDK 17 or 21 for Android. Use macOS with Xcode 26.4 or newer for iOS. [Expo SDK 56 platform requirements](https://docs.expo.dev/versions/v56.0.0/)

```sh
npm ci
npm run android
```

On macOS, use `npm run ios` instead. For subsequent development sessions start Metro with `npm start` and open the installed development client. Use a device build for location and background notification testing.

To assemble an Android prototype APK without a Metro connection, generate the native project and run Gradle.

```sh
npx expo prebuild --platform android --no-install
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

The APK is at `android/app/build/outputs/apk/release/app-release.apk` relative to the project root. Use `-PreactNativeArchitectures=x86_64` to build for an x86-64 emulator. The generated release build uses the Android debug key for local installation.

## Build an APK on GitHub

Push a tag for a commit that includes the workflow. For example, after connecting the `nerd-along` repository as `origin` and pushing the project, run:

```sh
git tag v0.1.0
git push origin v0.1.0
```

Once the **Build Android APK** workflow succeeds, open the matching entry under **Releases**. Download `nerd-along-arm64-v8a.apk` for ARM64 phones and emulators or `nerd-along-x86_64.apk` for x86-64 emulators. The release includes the license, and each APK is also available as a separate Actions artifact. Install the debug-signed phone build with `adb install -r nerd-along-arm64-v8a.apk`.

## Nerd along

1. Open **Nerd Along** and tap **Let’s nerd along**. Choose **Background** and grant location and notification permissions for screen-locked use. Choose **App open only** for foreground testing. **Try a sample hint** works without location access.
2. The app searches your downloads for the closest eligible article within your discovery radius, which defaults to 500 m. Choose 100 m, 250 m, 500 m, 750 m, 1 km, or 2 km in **Settings → Delivery → Discovery radius**. Hints can appear as text notifications, device speech, or in history only.
3. Use **Find my state** on the first screen or open **Downloads** to choose any German state. The app shows the published download size before you download a German or English pack. Match the pack language in **Settings → Delivery → Wikipedia language**. Choose **Read full article offline** from a hint to read the downloaded text. Update older introduction-only packs to get full articles.
4. Tap **Pause** to stop location updates and **Resume** to look for stories nearby again. **History** shows the 100 most recent hints with their read status. Opening a hint or completing its audio marks it read. Swiping a notification away leaves it unread and eligible for normal nearby discovery with the same saved text.

When your location is in a state without a pack for your selected Wikipedia language, Nerd Along offers a download notification. Tap it to open Downloads with that state first. Repeated location updates in the same missing area reuse the prompt state, and installing the pack clears the notification.

Article notifications offer **Play hint**, **Snooze**, and **Sensitivity**. Sensitivity opens Settings. Snooze silences discovery notifications and automatic audio for the duration selected in **Settings → Delivery → Snooze**, with a 15-minute default and 30-minute and one-hour choices. The app preserves snooze across restarts. Discovery can continue on its next normal location update after snooze expires. Older history entries retain their existing seen status when upgrading.

On Android, **Settings → Activity detection** optionally limits discoveries by estimated activity. It starts off. Enabling it requests physical activity permission and registers Google Play services activity transitions. Choose independently whether stationary, walking, running, cycling, vehicle travel, and Unknown allow discoveries. Stationary, walking, and Unknown initially allow them. Unknown also applies before the first estimate or when recognition is unavailable. Detection delays and real-world accuracy vary by device.

In audio mode, Android attempts to speak while you’re nerding along. Background notifications include a **Play hint** action. On iOS that action opens the app and plays the hint. Install a system speech voice for the desired language before testing offline playback. Force-stopping the app can stop background tracking. [Expo background location behavior](https://docs.expo.dev/versions/v56.0.0/sdk/location/#background-location)

## Map downloaded articles

**Map** opens centered on your current location when permission is granted. Pan to browse your downloaded articles anywhere on the map. All downloaded articles in the viewport remain represented at every zoom level, with individual markers as you zoom out. Seen markers identify articles you have opened or finished listening to. Unread hints keep their new markers.

The map waits for a location before choosing its initial view. A translucent circle around your location shows the discovery radius configured in Settings.

The OpenStreetMap basemap is served online by OpenFreeMap. Downloaded pins remain visible on a plain background if the basemap fails to load. The map uses the Wikipedia language selected in Settings. [OpenFreeMap](https://openfreemap.org/quick_start/)

## Configure optional AI narration

In **Settings → AI narration**, enter a complete HTTPS Chat Completions-compatible endpoint, a model ID, and an optional bearer token. Select **Save provider**, enable **Personalize hints with AI**, and enter any interests. The endpoint must accept `POST` with `model` and `messages` and return `choices[0].message.content`. The app stores the token in the system credential store and sends it only with requests for its associated endpoint.

The provider receives the article title, language, interests, and text from the installed pack. For long articles, the app selects passages from across the body and prioritizes keyword matches. The provider looks for supported facts related to the interests. The hint uses the Wikipedia introduction when AI is off, the pack has introductions only, or the provider is unavailable.

## Publish Wikipedia state packs

Run the **Build Wikipedia state packs** workflow with an available `YYYYMMDD` CirrusSearch snapshot date. It filters the German and English content snapshots by primary article coordinates, generates 32 SQLite files, and publishes them to the dedicated `wiki-packs` release. The app reads available filenames and byte sizes from that release. Each snapshot uses new asset names, so existing downloads can be updated independently of the APK. [Available CirrusSearch snapshots](https://dumps.wikimedia.org/other/cirrus_search_index/)

Packs store the plain-text article body in a separate SQLite table from introductions, coordinates, and page identifiers. Pack attribution is available in the SQLite metadata and the release’s `ATTRIBUTION-full.txt`. State boundaries use generalized Natural Earth data. [PiSpace Maps](https://maps.pispace.eu/data/germany/) · [Wikimedia text field](https://www.mediawiki.org/wiki/Extension:CirrusSearch/Schema#text)

## Prototype acceptance criteria

- Start a walk and discover a nearby Wikipedia article. Open its original source from the hint or from history.
- Enable optional AI narration and add interests. Verify that the provider uses downloaded article passages to choose facts.
- Download a state pack. Disconnect, discover a nearby article, and read its full text offline.
- Pan the map and zoom out to the whole country. Verify that downloaded pins appear across the viewport and that articles in History remain seen after reopening the app.
- Pause and resume discovery. Check that hints are spaced out and that previously shown places or facts are suppressed.
- Select how hints are delivered. Check background discovery, notifications, and audio on a device with the required permissions, subject to the agreed prototype scope.

## License

Nerd Along’s original code and documentation are available under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). Third-party dependencies and Wikipedia content are available under their respective licenses.
