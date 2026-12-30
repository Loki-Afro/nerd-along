import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { Camera, GeoJSONSource, Layer, Map as NativeMap } from '@maplibre/maplibre-react-native';
import type { CameraRef, GeoJSONSourceRef, InitialViewState, MapProps } from '@maplibre/maplibre-react-native';
import { Article, DISCOVERY_RADIUS, distanceBetween, excerpt, Hint, Point, validPoint } from './model';
import { mergeMapPins } from './mapPins';
import { nearbyArticles } from './sources';
import { nearbyPackArticles } from './statePacks';
import { readNearbyHints } from './storage';
import { Button, color, Panel, styles } from './ui';

const onlineStyle = 'https://tiles.openfreemap.org/styles/liberty';
const offlineStyle: MapProps['mapStyle'] = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#23362e' } }],
};
const initialCamera: InitialViewState = { center: [10.45, 51.16], zoom: 5.2 };
const colors = { unseen: '#dbef92', seen: '#263e35', contrast: '#193322', location: '#3a88fb' };

type Permission = { granted: boolean; canAskAgain: boolean };

function coordinates(point: Point): [number, number] { return [point.longitude, point.latitude]; }

export function NearbyMap({ language, offline, historyKey, openHint }:
  { language: Article['language']; offline: boolean; historyKey?: string; openHint: (hint: Hint) => void }) {
  const camera = useRef<CameraRef>(null);
  const markerSource = useRef<GeoJSONSourceRef>(null);
  const mapReady = useRef(false);
  const centered = useRef(false);
  const [permission, setPermission] = useState<Permission>();
  const [point, setPoint] = useState<Point>();
  const [locationError, setLocationError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [tilesUnavailable, setTilesUnavailable] = useState(false);
  const [articles, setArticles] = useState<Article[]>([]);
  const [loadingArticles, setLoadingArticles] = useState(false);
  const [articlesUnavailable, setArticlesUnavailable] = useState(false);
  const [requestNumber, setRequestNumber] = useState(0);

  useEffect(() => {
    let mounted = true;
    const check = () => {
      void Location.getForegroundPermissionsAsync().then(result => {
        if (mounted) setPermission(result);
      }).catch(() => undefined);
    };
    check();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { mounted = false; listener.remove(); };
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
    if (!point || offline) {
      setArticles([]);
      setLoadingArticles(false);
      setArticlesUnavailable(false);
      return;
    }
    let active = true;
    setArticles([]);
    setLoadingArticles(true);
    setArticlesUnavailable(false);
    void nearbyArticles(point, DISCOVERY_RADIUS, language, 50)
      .then(found => { if (active) setArticles(found); })
      .catch(() => { if (active) setArticlesUnavailable(true); })
      .finally(() => { if (active) setLoadingArticles(false); });
    return () => { active = false; };
  }, [point, offline, language, requestNumber]);

  useEffect(() => {
    if (point && !centered.current && mapReady.current) {
      camera.current?.jumpTo({ center: coordinates(point), zoom: 15 });
      centered.current = true;
    }
  }, [point]);

  const downloaded = useMemo(() => point ? nearbyPackArticles(point, language) : [], [point, language]);
  const seen = useMemo(() => point ? readNearbyHints(point, language) : [], [point, language, historyKey]);
  const pins = useMemo(() => point ? mergeMapPins(point, downloaded, offline ? [] : articles, seen) : [],
    [point, downloaded, offline, articles, seen]);

  const features: GeoJSON.FeatureCollection<GeoJSON.Point> = {
    type: 'FeatureCollection',
    features: pins.map(pin => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: coordinates(pin.article.point) },
      properties: { id: pin.article.id, seen: Boolean(pin.seen) },
    })),
  };
  const selected = pins.find(pin => pin.article.id === selectedId);
  const blankMap = offline || tilesUnavailable;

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
    if (point) camera.current?.easeTo({ center: coordinates(point), zoom: 15, duration: 300 });
    if (tilesUnavailable) setTilesUnavailable(false);
    if (articlesUnavailable) setRequestNumber(current => current + 1);
  }

  return <View style={mapStyles.screen}>
    <NativeMap
      style={StyleSheet.absoluteFill}
      androidView="texture"
      mapStyle={blankMap ? offlineStyle : onlineStyle}
      onDidFailLoadingMap={() => { if (!offline) setTilesUnavailable(true); }}
      onDidFinishLoadingMap={() => {
        mapReady.current = true;
        if (point && !centered.current) {
          camera.current?.jumpTo({ center: coordinates(point), zoom: 15 });
          centered.current = true;
        }
      }}
      onPress={() => setSelectedId('')}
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
            setSelectedId(feature.properties.id);
          }
        }}>
        <Layer id="wiki-clusters" type="circle" filter={['has', 'point_count']} paint={{
          'circle-radius': 14, 'circle-color': colors.contrast, 'circle-stroke-width': 2, 'circle-stroke-color': colors.unseen,
        }} />
        {!blankMap && <Layer id="wiki-cluster-counts" type="symbol" filter={['has', 'point_count']} layout={{
          'text-field': ['to-string', ['get', 'point_count']], 'text-size': 11,
        }} paint={{ 'text-color': color.text }} />}
        <Layer id="wiki-pins" type="circle" filter={['!', ['has', 'point_count']]} paint={{
          'circle-radius': ['case', ['==', ['get', 'seen'], true], 5, 8],
          'circle-color': ['case', ['==', ['get', 'seen'], true], colors.seen, colors.unseen],
          'circle-stroke-color': ['case', ['==', ['get', 'seen'], true], '#ffffff', colors.contrast],
          'circle-stroke-width': 2,
        }} />
      </GeoJSONSource>
      {point && <GeoJSONSource id="current-location" data={{
        type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: coordinates(point) },
      }}>
        <Layer id="location-dot" type="circle" paint={{
          'circle-radius': 5, 'circle-color': colors.location, 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff',
        }} />
      </GeoJSONSource>}
    </NativeMap>
    <View pointerEvents="box-none" style={mapStyles.recenter}>
      <Button label={permission?.granted ? 'Center on me' : 'Find me'} disabled={permission?.granted && !point} onPress={findMe} />
    </View>
    <View pointerEvents="box-none" style={mapStyles.details}>
      {selected && point ? <Panel>
        <Text style={styles.label}>{selected.seen ? 'Seen' : 'New'} · Wikipedia</Text>
        <Text accessibilityRole="header" style={styles.subtitle} numberOfLines={2}>{selected.article.title}</Text>
        <View style={styles.row}>
          <Button label="Read hint" variant="primary" onPress={() => openHint(selected.seen ?? {
            id: selected.article.id, article: selected.article, origin: selected.origin,
            text: excerpt(selected.article.extract), timestamp: Date.now(), narrated: false,
            distance: distanceBetween(point, selected.article.point),
          })} />
          <Button label="Close" variant="plain" onPress={() => setSelectedId('')} />
        </View>
      </Panel> : <View style={mapStyles.legend}>
        <View style={styles.row}>
          <Text style={[styles.small, { color: colors.unseen }]}>● New</Text>
          <Text style={styles.small}>◦ Seen</Text>
          <Text style={[styles.small, { color: '#91bbff' }]}>● You</Text>
        </View>
        <Text accessibilityLiveRegion="polite" style={styles.small}>
          {locationError || (!permission?.granted ? 'Allow location access to see Wikipedia pins near you.'
            : !point ? 'Finding your location…'
              : loadingArticles ? 'Loading nearby Wikipedia pins…'
                : pins.length > 0 ? `${pins.length} nearby ${pins.length === 1 ? 'article' : 'articles'} · within 750 m`
                  : 'No Wikipedia pins nearby.')}
        </Text>
        {blankMap && <Text style={styles.small}>Offline map view · downloaded and seen pins</Text>}
        {articlesUnavailable && !blankMap && <Text style={styles.small}>Live Wikipedia pins are unavailable.</Text>}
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
