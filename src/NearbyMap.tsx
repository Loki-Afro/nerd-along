import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { Camera, GeoJSONSource, Layer, Map as NativeMap } from '@maplibre/maplibre-react-native';
import type { CameraRef, InitialViewState, MapProps, MapRef, ViewState } from '@maplibre/maplibre-react-native';
import { Article, discoveryCircle, distanceBetween, excerpt, Hint, Point, validPoint } from './model';
import { readPackText, visiblePackPins } from './statePacks';
import type { PackPin, StatePack } from './statePacks';
import { readHint, readSeenArticleIds } from './storage';
import { suggestPackDownload } from './discovery';
import { Button, color, Panel, styles } from './ui';

const onlineStyle = 'https://tiles.openfreemap.org/styles/liberty';
const offlineStyle: MapProps['mapStyle'] = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#23362e' } }],
};
const fallbackCamera: InitialViewState = { center: [10.45, 51.16], zoom: 5.2 };
const locationZoom = 15;
// Explicit native props avoid unset numeric values hiding overlays or inserting them under the basemap.
// MapLibre clamps this index to the end of the current style's layer stack.
const overlayLayerIndex = 1_000_000;
const colors = { unseen: '#dbef92', seen: '#263e35', contrast: '#193322', location: '#3a88fb' };

type Permission = { granted: boolean; canAskAgain: boolean };

function coordinates(point: Point): [number, number] { return [point.longitude, point.latitude]; }

export function NearbyMap({ language, radius, installed, historyKey, openHint, openDownloads }:
  { language: Article['language']; radius: number; installed: StatePack[]; historyKey?: string; openHint: (hint: Hint) => void; openDownloads: () => void }) {
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const requestedLocation = useRef(false);
  const openingPin = useRef<symbol | null>(null);
  const [permission, setPermission] = useState<Permission>();
  const [point, setPoint] = useState<Point>();
  const [initialCamera, setInitialCamera] = useState<InitialViewState>();
  const [locationError, setLocationError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [tilesUnavailable, setTilesUnavailable] = useState(false);
  const [view, setView] = useState<Pick<ViewState, 'bounds' | 'zoom'>>();
  const [pins, setPins] = useState<PackPin[]>([]);
  const [loadingArticles, setLoadingArticles] = useState(false);
  const [articlesUnavailable, setArticlesUnavailable] = useState(false);
  const [pinMessage, setPinMessage] = useState('');
  const seen = useMemo(() => readSeenArticleIds(language), [language, historyKey]);
  const hasDownloads = installed.some(pack => pack.language === language);
  const radiusShape = useMemo(() => point ? discoveryCircle(point, radius) : undefined, [point, radius]);
  useEffect(() => {
    if (point) void suggestPackDownload(point).catch(() => undefined);
  }, [point, language, installed]);

  useEffect(() => {
    let mounted = true;
    const check = () => {
      void Location.getForegroundPermissionsAsync().then(async result => {
        if (mounted && result.status === 'undetermined' && !requestedLocation.current) {
          requestedLocation.current = true;
          result = await Location.requestForegroundPermissionsAsync();
        }
        if (mounted) setPermission(result);
      }).catch(() => {
        if (mounted) {
          setLocationError('Location access is unavailable.');
          setInitialCamera(previous => previous ?? fallbackCamera);
        }
      });
    };
    check();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { mounted = false; openingPin.current = null; listener.remove(); };
  }, []);

  useEffect(() => {
    if (!permission?.granted) {
      setPoint(undefined);
      if (permission) setInitialCamera(previous => previous ?? fallbackCamera);
      return;
    }
    let mounted = true;
    let watcher: Location.LocationSubscription | undefined;
    let gotFix = false;
    const update = (next: Point) => {
      if (!mounted || !validPoint(next)) return;
      gotFix = true;
      setLocationError('');
      setPoint(previous => previous && distanceBetween(previous, next) < 70 ? previous : next);
      setInitialCamera(previous => previous ?? { center: coordinates(next), zoom: locationZoom });
    };
    const timer = setTimeout(() => {
      if (mounted && !gotFix) {
        setLocationError('Location is taking a while. Check your device location settings.');
        setInitialCamera(previous => previous ?? fallbackCamera);
      }
    }, 15_000);
    void Location.getLastKnownPositionAsync({ maxAge: 120_000, requiredAccuracy: 200 })
      .then(last => { if (last && !gotFix) update(last.coords); }).catch(() => undefined);
    void Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, distanceInterval: 70, timeInterval: 30_000 },
      location => update(location.coords),
      message => {
        if (mounted) {
          setLocationError(message);
        }
      },
    ).then(result => { if (mounted) watcher = result; else result.remove(); })
      .catch(() => {
        if (mounted) {
          setLocationError('Could not get your location.');
        }
      });
    return () => { mounted = false; clearTimeout(timer); watcher?.remove(); };
  }, [permission?.granted]);

  useEffect(() => {
    if (!view || !hasDownloads) {
      setPins([]);
      setLoadingArticles(false);
      setArticlesUnavailable(false);
      return;
    }
    let active = true;
    setLoadingArticles(true);
    setArticlesUnavailable(false);
    const timer = setTimeout(() => {
      void visiblePackPins(view.bounds, language, installed)
        .then(found => { if (active) setPins([...new Map(found.map(pin => [pin.id, pin])).values()]); })
        .catch(() => { if (active) { setPins([]); setArticlesUnavailable(true); } })
        .finally(() => { if (active) setLoadingArticles(false); });
    }, 140);
    return () => { active = false; clearTimeout(timer); };
  }, [view, language, installed, hasDownloads]);

  const markers = useMemo(() => {
    const fresh: GeoJSON.Feature<GeoJSON.Point>[] = [];
    const visited: GeoJSON.Feature<GeoJSON.Point>[] = [];
    for (const pin of pins) {
      const feature: GeoJSON.Feature<GeoJSON.Point> = {
        type: 'Feature', id: pin.id,
        geometry: { type: 'Point', coordinates: coordinates(pin.point) },
        properties: { id: pin.id },
      };
      (seen.has(pin.id) ? visited : fresh).push(feature);
    }
    return {
      fresh: { type: 'FeatureCollection', features: fresh } as GeoJSON.FeatureCollection<GeoJSON.Point>,
      visited: { type: 'FeatureCollection', features: visited } as GeoJSON.FeatureCollection<GeoJSON.Point>,
    };
  }, [pins, seen]);
  const selected = pins.find(pin => pin.id === selectedId);

  function selectPin(id: string) {
    openingPin.current = null;
    setPinMessage('');
    setSelectedId(id);
  }

  async function readPin(pin: PackPin) {
    const saved = readHint(pin.id);
    if (saved) {
      openHint(saved);
      return;
    }
    const request = Symbol();
    openingPin.current = request;
    try {
      const extract = await readPackText(pin, false);
      if (!extract) throw new Error('Article is no longer downloaded.');
      if (openingPin.current !== request) return;
      openHint({
        id: pin.id, article: { ...pin, extract }, origin: 'offline',
        text: excerpt(extract), timestamp: Date.now(), narrated: false,
        distance: point ? distanceBetween(point, pin.point) : null,
      });
    } catch {
      if (openingPin.current === request) setPinMessage('Could not open this downloaded article.');
    } finally {
      if (openingPin.current === request) openingPin.current = null;
    }
  }

  function findMe() {
    if (!permission?.granted) {
      if (permission && !permission.canAskAgain) {
        void Linking.openSettings().catch(() => undefined);
        return;
      }
      void Location.requestForegroundPermissionsAsync().then(setPermission)
        .catch(() => setLocationError('Location access is unavailable.'));
      return;
    }
    if (point) {
      camera.current?.easeTo({ center: coordinates(point), zoom: locationZoom, duration: 300 });
    }
  }

  return <View style={mapStyles.screen}>
    {initialCamera ? <NativeMap
      ref={map}
      style={StyleSheet.absoluteFill}
      androidView="texture"
      mapStyle={tilesUnavailable ? offlineStyle : onlineStyle}
      onDidFailLoadingMap={() => setTilesUnavailable(true)}
      onDidFinishLoadingMap={() => {
        void map.current?.getViewState().then(setView).catch(() => undefined);
      }}
      onRegionDidChange={({ nativeEvent }) => {
        setView({ bounds: nativeEvent.bounds, zoom: nativeEvent.zoom });
      }}
      onPress={() => selectPin('')}
      logo={false}
    >
      <Camera ref={camera} initialViewState={initialCamera} />
      <GeoJSONSource id="discovery-radius" data={radiusShape ?? { type: 'FeatureCollection', features: [] }}>
        <Layer id="discovery-radius-fill" type="fill" layerIndex={overlayLayerIndex} minzoom={0} maxzoom={24}
          paint={{ 'fill-color': colors.location, 'fill-opacity': 0.1 }} />
        <Layer id="discovery-radius-outline" type="line" afterId="discovery-radius-fill" minzoom={0} maxzoom={24}
          paint={{ 'line-color': colors.location, 'line-opacity': 0.8, 'line-width': 2 }} />
      </GeoJSONSource>
      {pins.length > 0 && <>
        <GeoJSONSource id="wiki-new-source" data={markers.fresh} cluster={false} maxzoom={18}
          onPress={event => {
            const id = event.nativeEvent.features[0]?.properties?.id;
            if (typeof id === 'string') { event.stopPropagation(); selectPin(id); }
          }}>
          <Layer id="wiki-new-pins" type="circle" layerIndex={overlayLayerIndex}
            afterId="discovery-radius-outline" minzoom={0} maxzoom={24}
            paint={{
              'circle-radius': 7, 'circle-color': colors.unseen,
              'circle-stroke-width': 2, 'circle-stroke-color': colors.contrast,
            }} />
        </GeoJSONSource>
        <GeoJSONSource id="wiki-seen-source" data={markers.visited} cluster={false} maxzoom={18}
          onPress={event => {
            const id = event.nativeEvent.features[0]?.properties?.id;
            if (typeof id === 'string') { event.stopPropagation(); selectPin(id); }
          }}>
          <Layer id="wiki-seen-pins" type="circle" afterId="wiki-new-pins" minzoom={0} maxzoom={24}
            paint={{
              'circle-radius': 7, 'circle-color': colors.seen,
              'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff',
            }} />
        </GeoJSONSource>
      </>}
      {point && <GeoJSONSource id="current-location" data={{
        type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: coordinates(point) },
      }}>
        <Layer id="location-dot" type="circle" layerIndex={overlayLayerIndex} minzoom={0} maxzoom={24} paint={{
          'circle-radius': 5, 'circle-color': colors.location, 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff',
        }} />
      </GeoJSONSource>}
    </NativeMap> : <View style={mapStyles.loading}>
      <ActivityIndicator color={color.accent} />
      <Text accessibilityLiveRegion="polite" style={styles.copy}>Finding your location…</Text>
    </View>}
    <View pointerEvents="box-none" style={mapStyles.recenter}>
      <Button label={permission?.granted ? 'Center on me' : 'Find me'} disabled={permission?.granted && !point} onPress={findMe} />
    </View>
    <View pointerEvents="box-none" style={mapStyles.details}>
      {selected ? <Panel>
        <Text style={styles.label}>{seen.has(selected.id) ? 'Seen' : 'New'} · Wikipedia</Text>
        <Text accessibilityRole="header" style={styles.subtitle} numberOfLines={2}>{selected.title}</Text>
        {pinMessage !== '' && <Text style={styles.small}>{pinMessage}</Text>}
        <View style={styles.row}>
          <Button label="Read hint" variant="primary" onPress={() => { void readPin(selected); }} />
          <Button label="Close" variant="plain" onPress={() => selectPin('')} />
        </View>
      </Panel> : <View style={mapStyles.legend}>
        <View style={styles.row}>
          <Text style={[styles.small, { color: colors.unseen }]}>● New</Text>
          <Text style={styles.small}>◦ Seen</Text>
          <Text style={[styles.small, { color: '#91bbff' }]}>● You</Text>
        </View>
        {radiusShape && <Text style={styles.small}>Discovery radius · {radius < 1000 ? `${radius} m` : `${radius / 1000} km`}</Text>}
        <Text accessibilityLiveRegion="polite" style={styles.small}>
          {!hasDownloads ? 'Download Wikipedia to see article pins.'
            : articlesUnavailable ? 'Could not load downloaded pins.'
              : loadingArticles ? 'Loading Wikipedia pins…'
                : pins.length === 0 ? 'No downloaded Wikipedia pins here.'
                  : `${pins.length} ${pins.length === 1 ? 'article' : 'articles'} in view`}
        </Text>
        {locationError !== '' && <Text style={styles.small}>{locationError}</Text>}
        {permission?.granted && !point && !locationError && <Text style={styles.small}>Finding your location…</Text>}
        {!hasDownloads && <Button label="Downloads" variant="plain" onPress={openDownloads} />}
        {tilesUnavailable && <Button label="Retry basemap" variant="plain" onPress={() => setTilesUnavailable(false)} />}
      </View>}
    </View>
  </View>;
}

const mapStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.background },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  recenter: { position: 'absolute', top: 12, right: 12 },
  details: { position: 'absolute', bottom: 40, left: 12, right: 12 },
  legend: { alignSelf: 'flex-start', borderRadius: 12, backgroundColor: color.panel, padding: 10, gap: 4 },
});
