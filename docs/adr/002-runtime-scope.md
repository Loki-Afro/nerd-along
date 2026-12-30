# ADR 002 — Location and Wikipedia data scope

**Status:** Accepted

[ADR 004](004-wikipedia-state-packs.md) updates the original prototype’s offline download and interest scope.

## Context

The concept requires location-based Wikipedia discovery, background use, and offline discovery in areas downloaded in advance. The first prototype's runtime scope determines what can be demonstrated and which device permissions are needed.

## Options

- Live Wikipedia, downloadable offline areas, background location, and device speech.
- Live Wikipedia and downloadable offline areas with foreground location for the first prototype.
- Simulated walks with bundled offline data.

## Decision

The first prototype includes live Wikipedia lookup, downloadable offline areas, background location, and device speech. The prototype will need a device build for permission, background delivery, and speech checks.

## Consequences

- Downloaded areas must preserve article excerpts, coordinates, and source URLs so discovery and source attribution work without a network connection.
- Live lookup sends the search position to Wikipedia. The offline experience can use the downloaded area and device location locally.
- Downloads contain up to 50 nearby articles in a 2, 5, or 10 km area centered on typed coordinates or the current location. They store introductory text and geographic coordinates for discovery. The prototype follows movement during an outing.
- Discovery searches within 750 m. It uses area keywords when configured, filters or prioritizes matches, and admits an out-of-interest suggestion on every fourth discovery when available in mixed mode. The user can set a 3, 5, or 10 minute gap. Article and excerpt identifiers suppress repeats across outings.
- Wikimedia provides geographic article lookup and plain-text excerpts through its Action API. [Geosearch](https://www.mediawiki.org/wiki/API:Geosearch) · [TextExtracts](https://www.mediawiki.org/wiki/API:Extracts) · [Access policy](https://www.mediawiki.org/wiki/Wikimedia_APIs/Access_policy)
