import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { locate, suggestPackDownload } from './discovery';
import { Article } from './model';
import { germanStates, stateFor } from './regions';
import { downloadStatePack, fetchStatePacks, formatSize, installedStatePacks, isPackUpdate, packKey, removeStatePack, StatePack } from './statePacks';
import { dismissStatePackPrompt, readStatePackPromptDismissed } from './storage';
import { Button, color, Panel, Segment, styles } from './ui';

const languageName = { en: 'English', de: 'German' };

async function locateState() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const point = await Promise.race([
      locate(),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 12_000); }),
    ]);
    if (!point) return undefined;
    await suggestPackDownload(point).catch(() => undefined);
    return stateFor(point);
  } finally { clearTimeout(timer); }
}

export function useStatePackDownloads(defaultLanguage: Article['language']) {
  const [dismissed, setDismissed] = useState(readStatePackPromptDismissed);
  const [state, setState] = useState<ReturnType<typeof stateFor>>();
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const [language, setLanguage] = useState(defaultLanguage);
  const [catalog, setCatalog] = useState(() => new Map<string, StatePack>());
  const [installed, setInstalled] = useState(installedStatePacks);
  const [downloading, setDownloading] = useState<StatePack | null>(null);
  const transfer = useRef(false);
  const [loading, setLoading] = useState(false);
  const [catalogError, setCatalogError] = useState(false);
  const [downloadMessage, setDownloadMessage] = useState('');
  const suggestState = useCallback((code: string, language: Article['language']) => {
    setState(germanStates.find(state => state.code === code));
    setLanguage(language);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setCatalogError(false);
    try { setCatalog(await fetchStatePacks()); }
    catch { setCatalogError(true); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { setLanguage(defaultLanguage); }, [defaultLanguage]);
  useEffect(() => {
    let active = true;
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (!permission.granted || !active) return;
        const match = await locateState();
        if (active && match) setState(match);
      } catch { /* The state list remains available without a location fix. */ }
      finally { checking = false; }
    };
    void check();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    return () => { active = false; listener.remove(); };
  }, []);

  async function findState() {
    setLocating(true);
    setLocationMessage('');
    try {
      if (!(await Location.requestForegroundPermissionsAsync()).granted) {
        setLocationMessage('Location access is off. You can pick any German state.');
        return;
      }
      const match = await locateState();
      setState(match);
      if (!match) setLocationMessage('No German state was detected. You can choose one manually.');
    } catch { setLocationMessage('Could not get your location. You can choose a state manually.'); }
    finally { setLocating(false); }
  }

  function dismiss() {
    dismissStatePackPrompt();
    setDismissed(true);
  }

  async function download(pack: StatePack) {
    if (transfer.current) return;
    transfer.current = true;
    setDownloading(pack);
    setDownloadMessage('');
    try {
      await downloadStatePack(pack);
      setInstalled(installedStatePacks());
      setDownloadMessage(`${languageName[pack.language]} Wikipedia is ready for offline discovery.`);
    } catch (error) {
      setDownloadMessage(error instanceof Error ? error.message : 'Could not download the state pack.');
    } finally {
      transfer.current = false;
      setDownloading(null);
    }
  }

  function remove(pack: StatePack) {
    Alert.alert('Remove state pack?', 'You can download it again later.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => {
        if (transfer.current) return;
        try {
          removeStatePack(pack);
          setInstalled(installedStatePacks());
          setDownloadMessage('');
        } catch { setDownloadMessage('Could not remove the download.'); }
      } },
    ]);
  }

  return { dismissed, dismiss, state, suggestState, locating, locationMessage, findState, language, setLanguage,
    catalog, installed, downloading, loading, catalogError, refresh, downloadMessage, download, remove };
}

type Downloads = ReturnType<typeof useStatePackDownloads>;

export function StatePackSuggestion({ data, browse, language }: { data: Downloads; browse: () => void; language: Article['language'] }) {
  if (data.dismissed) return null;
  const pack = data.catalog.get(packKey(data.state?.code ?? '', language));
  const saved = data.installed.find(item => item.state === data.state?.code && item.language === language);
  const update = Boolean(pack && saved && isPackUpdate(pack, saved));
  return <Panel>
    <Text style={styles.subtitle}>{data.state ? `Explore ${data.state.name} offline` : 'Download Wikipedia for your state'}</Text>
    <Text style={styles.copy}>{update && pack ? `${languageName[language]} Wikipedia update · ${formatSize(pack.bytes)}`
      : saved ? `${languageName[language]} Wikipedia is downloaded.`
      : pack ? `${languageName[language]} Wikipedia · ${formatSize(pack.bytes)}`
      : data.state ? 'Check Downloads for availability.' : 'Find your state or choose one from the list.'}</Text>
    {data.locationMessage !== '' && <Text style={styles.small}>{data.locationMessage}</Text>}
    {data.downloadMessage !== '' && <Text accessibilityLiveRegion="polite" style={styles.small}>{data.downloadMessage}</Text>}
    <View style={styles.row}>
      {!data.state && <Button label={data.locating ? 'Finding your state…' : 'Find my state'} disabled={data.locating}
        onPress={() => { void data.findState(); }} />}
      {pack && (!saved || update) && <Button label={data.downloading?.file === pack.file ? 'Downloading…'
        : update ? 'Update Wikipedia' : 'Download Wikipedia'}
        disabled={Boolean(data.downloading)} variant="primary" onPress={() => { void data.download(pack); }} />}
      <Button label="Browse states" onPress={browse} />
      <Button label="Dismiss" variant="plain" onPress={data.dismiss} />
    </View>
  </Panel>;
}

export function StatePackBrowser({ data, discoveryLanguage }: { data: Downloads; discoveryLanguage: Article['language'] }) {
  return <>
    <Text accessibilityRole="header" style={styles.title}>Downloads</Text>
    <Text style={styles.copy}>Download Wikipedia articles for offline reading, map pins, and hints. Packs contain text and no images.</Text>
    <Segment options={[{ id: 'en', label: 'English' }, { id: 'de', label: 'German' }]}
      value={data.language} onChange={data.setLanguage} />
    {data.language !== discoveryLanguage && <Text style={styles.small}>
      Discovery is set to {languageName[discoveryLanguage]}. Change the Wikipedia language in Settings to use this pack language.
    </Text>}
    {data.loading && <ActivityIndicator color={color.accent} />}
    {data.catalogError && <Text style={styles.error}>Could not load pack sizes.</Text>}
    <View style={styles.row}><Button label="Refresh downloads" disabled={data.loading}
      onPress={() => { void data.refresh(); }} /></View>
    {data.downloadMessage !== '' && <Text accessibilityLiveRegion="polite" style={styles.copy}>{data.downloadMessage}</Text>}
    {[...germanStates].sort((a, b) => Number(b.code === data.state?.code) - Number(a.code === data.state?.code)).map(state => {
      const current = data.catalog.get(packKey(state.code, data.language));
      const saved = data.installed.find(item => item.state === state.code && item.language === data.language);
      const isDownloading = Boolean(current && current.file === data.downloading?.file);
      const update = Boolean(saved && current && isPackUpdate(current, saved));
      return <Panel key={state.code}>
        {state.code === data.state?.code && <Text style={styles.label}>Suggested for your location</Text>}
        <Text style={styles.subtitle}>{state.name}</Text>
        <Text style={styles.small}>{isDownloading ? 'Downloading…' : saved
          ? `${saved.format === 2 ? 'Full text' : 'Introductions'} downloaded · ${formatSize(saved.bytes)}` : current
            ? `${current.format === 2 ? 'Full text' : 'Introductions'} · ${formatSize(current.bytes)}`
            : data.loading ? 'Checking availability…' : 'Unavailable'}</Text>
        <View style={styles.row}>
          {current && (!saved || update) && <Button label={update ? `Update · ${formatSize(current.bytes)}` : 'Download'}
            disabled={Boolean(data.downloading)} onPress={() => { void data.download(current); }} />}
          {saved && <Button label="Remove" variant="plain" disabled={Boolean(data.downloading)} onPress={() => data.remove(saved)} />}
        </View>
      </Panel>;
    })}
  </>;
}
