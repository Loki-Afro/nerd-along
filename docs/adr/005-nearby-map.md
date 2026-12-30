# ADR 005 — OpenStreetMap basemap and nearby Wikipedia pins

**Status:** Accepted

## Decision

Use MapLibre Native with the OpenFreeMap basemap and a separate Wikipedia pin layer. Query Wikipedia and downloaded packs around the device’s location, within the same 750 m radius used for hints. Match pins against discovery history and keep the query centered on the device while the user moves the map.

## Consequences

- The Map tab uses foreground location while open. Looking at pins does not start a discovery session or change discovery history.
- The basemap uses OpenFreeMap’s online service. In Offline mode, the map draws downloaded article pins and discovery history over a plain background.
- OpenStreetMap attribution appears on the online map. The article view credits Wikipedia contributors and links each source. [OpenFreeMap setup](https://openfreemap.org/quick_start/) · [MapLibre for Expo](https://maplibre.org/maplibre-react-native/docs/setup/expo/)
