# Nerd Along

An Android-first Expo app for Android and iOS that surfaces nearby Wikipedia articles while someone walks or rides. The interface and project documentation are in English. Wikipedia discovery supports English and German.

See the [architecture decision records](docs/adr/README.md).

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
2. Set optional keywords in **Settings**. The app searches within 750 m. Hints can appear as text notifications, device speech, or in history only.
3. Use **Find my state** on the first screen or open **Downloads** to choose any German state. The app shows the published download size before you download a German or English pack. In **Settings → Delivery → Wikipedia language**, choose the language you want Nerd Along to use for hints. Match it to the downloaded pack and turn on **Offline mode** to use downloads exclusively. Opening the full article requires a connection.
4. Tap **Pause** to stop location updates and **Resume** to look for stories nearby again. **History** shows the 100 most recent hints. Nerd Along remembers previously shown articles and matching excerpts.

In audio mode, Android attempts to speak while you’re nerding along. Background notifications include a **Play hint** action. On iOS that action opens the app and plays the hint. Install a system speech voice for the desired language before testing offline playback. Force-stopping the app can stop background tracking. [Expo background location behavior](https://docs.expo.dev/versions/v56.0.0/sdk/location/#background-location)

## Map nearby articles

Open **Map** and tap **Find me** if location permission is needed. Pins show Wikipedia articles within 750 m of your location, with separate markers for new articles and articles in your history. Tap a pin to read its hint and open the source. Use **Center on me** after panning.

The OpenStreetMap basemap is served online by OpenFreeMap. In Offline mode, downloaded pins and history remain visible on a plain map background. The map uses the Wikipedia language selected in Settings. [OpenFreeMap](https://openfreemap.org/quick_start/)

## Configure optional AI narration

In **Settings → AI narration**, enter a complete HTTPS Chat Completions-compatible endpoint, a model ID, and an optional bearer token. Select **Save provider** and enable **Rewrite live hints**. The endpoint must accept `POST` with `model` and `messages` and return `choices[0].message.content`. The app stores the token in the system credential store and sends it only with requests for its associated endpoint.

The provider receives the source title, excerpt, and language. The original article remains linked in each hint. Disabled, failed, and offline narration use the Wikipedia excerpt.

## Publish Wikipedia state packs

Run the **Build Wikipedia state packs** workflow with an available `YYYYMMDD` CirrusSearch snapshot date. It filters the German and English content snapshots by primary article coordinates, generates 32 SQLite files, and publishes them to the dedicated `wiki-packs` release. The app reads available filenames and byte sizes from that release. Each snapshot uses new asset names, so existing downloads can be updated independently of the APK. [Available CirrusSearch snapshots](https://dumps.wikimedia.org/other/cirrus_search_index/)

State boundaries are generalized Natural Earth data from [PiSpace Maps](https://maps.pispace.eu/data/germany/). Packs include Wikipedia introductions, coordinates, and article IDs. Pack attribution is available in the SQLite metadata and the release’s `ATTRIBUTION.txt`.

## Prototype acceptance criteria

- Start a walk and discover a nearby Wikipedia article. Open its original source from the hint or from history.
- Enter interests as keywords. Switch between strict matching and occasional discoveries outside those interests.
- Download article excerpts and coordinates for a state. Disconnect and discover a nearby article from the download without an AI model.
- Pause and resume discovery. Check that hints are spaced out and that previously shown places or facts are suppressed.
- Select how hints are delivered. Check background discovery, notifications, and audio on a device with the required permissions, subject to the agreed prototype scope.

## License

Nerd Along’s original code and documentation are available under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). Third-party dependencies and Wikipedia content are available under their respective licenses.
