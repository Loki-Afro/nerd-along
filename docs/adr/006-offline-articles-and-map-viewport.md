# ADR 006 — Downloaded articles, map viewport, and AI interests

**Status:** Accepted

This decision updates the Wikipedia lookup, narration input, download format, and map scope in ADRs 002 through 005.

## Decision

- Discovery selects the closest eligible article within the configured radius from installed Wikipedia state packs. The default is 500 m, with settings from 100 m through 2 km. Keep the existing cooldown, history, and duplicate handling.
- Center the map on the device when the Map tab opens and location is available. Query installed packs by the viewport at every zoom level and draw individual pins at wider views. Derive seen status from persisted discovery history. Map browsing can work with location permission off.
- Publish a second SQLite pack format with Wikimedia plain-text article bodies and existing introductions, page IDs, and coordinates. Store bodies separately so map and discovery queries can load their small rows independently. Keep introduction-only packs compatible and offer full-text updates in Downloads.
- Collect interests only in optional AI narration settings. Pass the selected article and interests to the configured endpoint after consent. Use a bounded set of passages across long articles and favor passages mentioning the interests. Fall back to the stored introduction when AI or full text is unavailable.

## Consequences

- State packs are larger and update independently of the app. Offline reading uses the downloaded article text. [Wikimedia CirrusSearch text field](https://www.mediawiki.org/wiki/Extension:CirrusSearch/Schema#text)
- The OpenStreetMap basemap still uses OpenFreeMap when connected. Downloaded pins can render when the basemap is unavailable.
- Existing AI users must enable narration again to consent to sending article text and interests. The provider configuration and saved keywords are preserved.
