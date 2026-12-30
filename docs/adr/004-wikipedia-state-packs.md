# ADR 004 — Downloadable Wikipedia state packs

**Status:** Accepted

## Decision

Offer all 16 German states in Downloads, with separately selectable German and English Wikipedia introductions. Suggest the current state on the outing screen when the user provides location access. Determine the state on the device using generalized Natural Earth boundaries.

Build indexed SQLite packs from Wikimedia CirrusSearch snapshots and publish versioned files to a dedicated GitHub release. The release asset size is shown before download. Offline discovery queries the nearby rows in installed packs and retains existing history and interest filters.

Manage offline content in Downloads. The app applies the keywords in Settings throughout discovery.

## Consequences

- Updates can be downloaded independently of the app. A failed transfer preserves an older installed version.
- Pack generation reads large upstream snapshots. Regional downloads contain only article introductions and coordinates.
- Text packs carry separate CC BY-SA 4.0 attribution and link to individual source articles. [Wikimedia reuse terms](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use/en#7._Licensing_of_Content)
