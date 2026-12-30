import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { Camera, GeoJSONSource, Layer, Map as NativeMap } from '@maplibre/maplibre-react-native';
import type { CameraRef, GeoJSONSourceRef, InitialViewState, MapProps, MapRef, ViewState } from '@maplibre/maplibre-react-native';
import { Article, distanceBetween, excerpt, Hint, Point, validPoint } from './model';
import { readPackText, visiblePackPins } from './statePacks';
import type { PackPin, StatePack } from './statePacks';
import { readHint, readSeenArticleIds } from './storage';
import { Button, color, Panel, styles } from './ui';

const onlineStyle = 'https://tiles.openfreemap.org/styles/liberty';
const offlineStyle: MapProps['mapStyle'] = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#23362e' } }],
};
const initialCamera: InitialViewState = { center: [10.45, 51.16], zoom: 5.2 };
const locationZoom = 15;
const minimumPinsZoom = 11;
// Explicit native props avoid unset numeric values hiding overlays or inserting them under the basemap.
// MapLibre clamps this index to the end of the current style's layer stack.
const overlayLayerIndex = 1_000_000;
const colors = { unseen: '#dbef92', seen: '#263e35', contrast: '#193322', location: '#3a88fb' };

type Permission = { granted: boolean; canAskAgain: boolean };

function coordinates(point: Point): [number, number] { return [point.longitude, point.latitude]; }

export function NearbyMap({ language, installed, historyKey, openHint, openDownloads }:
  { language: Article['language']; installed: StatePack[]; historyKey?: string; openHint: (hint: Hint) => void; openDownloads: () => void }) {
  const map = useRef<MapRef>(null);
  const camera = useRef<CameraRef>(null);
  const markerSource = useRef<GeoJSONSourceRef>(null);
  const mapReady = useRef(false);
  const centered = useRef(false);
  const requestedLocation = useRef(false);
  const openingPin = useRef<symbol | null>(null);
  const [permission, setPermission] = useState<Permission>();
  const [point, setPoint] = useState<Point>();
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
  const showPins = Boolean(view && view.zoom >= minimumPinsZoom);

  useEffect(() => {
    let mounted = true;
    const check = () => {
      void Location.getForegroundPermissionsAsync().then(async result => {
        if (mounted && result.status === 'undetermined' && !requestedLocation.current) {
          requestedLocation.current = true;
          result = await Location.requestForegroundPermissionsAsync();
        }
        if (mounted) setPermission(result);
      }).catch(() => undefined);
    };
    check();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { mounted = false; openingPin.current = null; listener.remove(); };
  }, []);

  useEffect(() => {
    if (!permission?.granted) {
      setPoint(undefined);
      centered.current = false;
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
    };
    const timer = setTimeout(() => {
      if (mounted && !gotFix) setLocationError('Location is taking a while. Check your device location settings.');
    }, 15_000);
    void Location.getLastKnownPositionAsync({ maxAge: 120_000, requiredAccuracy: 200 })
      .then(last => { if (last && !gotFix) update(last.coords); }).catch(() => undefined);
    void Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, distanceInterval: 70, timeInterval: 30_000 },
      location => update(location.coords),
      message => { if (mounted) setLocationError(message); },
    ).then(result => { if (mounted) watcher = result; else result.remove(); })
      .catch(() => { if (mounted) setLocationError('Could not get your location.'); });
    return () => { mounted = false; clearTimeout(timer); watcher?.remove(); };
  }, [permission?.granted]);

  useEffect(() => {
    if (!view || view.zoom < minimumPinsZoom || !hasDownloads) {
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

  useEffect(() => {
    if (point && !centered.current && mapReady.current) {
      centered.current = true;
      camera.current?.jumpTo({ center: coordinates(point), zoom: locationZoom });
    }
  }, [point]);

  const features = useMemo<GeoJSON.FeatureCollection<GeoJSON.Point>>(() => ({
    type: 'FeatureCollection',
    features: (showPins ? pins : []).map(pin => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: coordinates(pin.point) },
      properties: { id: pin.id, seen: seen.has(pin.id) },
    })),
  }), [pins, seen, showPins]);
  const selected = showPins ? pins.find(pin => pin.id === selectedId) : undefined;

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
      centered.current = true;
      camera.current?.easeTo({ center: coordinates(point), zoom: locationZoom, duration: 300 });
    }
  }

  return <View style={mapStyles.screen}>
    <NativeMap
      ref={map}
      style={StyleSheet.absoluteFill}
      androidView="texture"
      mapStyle={tilesUnavailable ? offlineStyle : onlineStyle}
      onDidFailLoadingMap={() => setTilesUnavailable(true)}
      onDidFinishLoadingMap={() => {
        mapReady.current = true;
        void map.current?.getViewState().then(setView).catch(() => undefined);
        if (point && !centered.current) {
          centered.current = true;
          camera.current?.jumpTo({ center: coordinates(point), zoom: locationZoom });
        }
      }}
      onRegionDidChange={({ nativeEvent }) => {
        if (nativeEvent.userInteraction) centered.current = true;
        setView({ bounds: nativeEvent.bounds, zoom: nativeEvent.zoom });
      }}
      onPress={() => selectPin('')}
      logo={false}
    >
      <Camera ref={camera} initialViewState={initialCamera} />
      <GeoJSONSource ref={markerSource} id="nearby-wikipedia" data={features} cluster clusterRadius={32} clusterMaxZoom={14}
        onPress={event => {
          const feature = event.nativeEvent.features[0];
          if (!feature) return;
          event.stopPropagation();
          const cluster = feature.properties?.cluster_id;
          if (typeof cluster === 'number' && feature.geometry.type === 'Point') {
            const [longitude, latitude] = feature.geometry.coordinates;
            void markerSource.current?.getClusterExpansionZoom(cluster)
              .then(zoom => camera.current?.easeTo({ center: [longitude, latitude], zoom })).catch(() => undefined);
          } else if (typeof feature.properties?.id === 'string') {
            selectPin(feature.properties.id);
          }
        }}>
        <Layer id="wiki-clusters" type="circle" layerIndex={overlayLayerIndex} minzoom={0} maxzoom={24}
          filter={['has', 'point_count']} paint={{
          'circle-radius': 14, 'circle-color': colors.contrast, 'circle-stroke-width': 2, 'circle-stroke-color': colors.unseen,
        }} />
        {!tilesUnavailable && <Layer id="wiki-cluster-counts" type="symbol" afterId="wiki-clusters" minzoom={0} maxzoom={24}
          filter={['has', 'point_count']} layout={{
          'text-field': ['to-string', ['get', 'point_count']], 'text-size': 11,
        }} paint={{ 'text-color': color.text }} />}
        <Layer id="wiki-pins" type="circle" afterId="wiki-clusters" minzoom={0} maxzoom={24}
          filter={['!', ['has', 'point_count']]} paint={{
          'circle-radius': ['case', ['==', ['get', 'seen'], true], 5, 8],
          'circle-color': ['case', ['==', ['get', 'seen'], true], colors.seen, colors.unseen],
          'circle-stroke-color': ['case', ['==', ['get', 'seen'], true], '#ffffff', colors.contrast],
          'circle-stroke-width': 2,
        }} />
      </GeoJSONSource>
      {point && <GeoJSONSource id="current-location" data={{
        type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: coordinates(point) },
      }}>
        <Layer id="location-dot" type="circle" afterId="wiki-pins" minzoom={0} maxzoom={24} paint={{
          'circle-radius': 5, 'circle-color': colors.location, 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff',
        }} />
      </GeoJSONSource>}
    </NativeMap>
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
        <Text accessibilityLiveRegion="polite" style={styles.small}>
          {!hasDownloads ? 'Download Wikipedia to see article pins.'
            : articlesUnavailable ? 'Could not load downloaded pins.'
              : !showPins ? 'Zoom in to see downloaded Wikipedia pins.'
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
  recenter: { position: 'absolute', top: 12, right: 12 },
  details: { position: 'absolute', bottom: 40, left: 12, right: 12 },
  legend: { alignSelf: 'flex-start', borderRadius: 12, backgroundColor: color.panel, padding: 10, gap: 4 },
});
