import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, AppState, Linking, Modal, Pressable, ScrollView, StatusBar, Switch, Text, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as Speech from 'expo-speech';
import {
  discover, locate, locationOptions, notificationPermission, pauseOuting, PLAY_ACTION, playHint, readProviderToken,
  removeProviderToken, restoreOuting, saveProviderToken, startOuting,
} from './discovery';
import { Area, Hint, parseInterests, Settings, validPoint } from './model';
import { narrationUrl, nearbyArticles } from './sources';
import {
  deleteArea, onDiscoveryChange, readAreas, readHint, readHints, readOutingMode, readSession, readSettings, readStatus,
  saveArea, saveSettings,
} from './storage';
import { Button, color, Field, Panel, Segment, styles } from './ui';
import { StatePackBrowser, StatePackSuggestion, useStatePackDownloads } from './StatePackDownloads';

const tabs = [
  { id: 'outing', label: 'Nerd Along', icon: '⌖' }, { id: 'areas', label: 'Areas', icon: '◇' },
  { id: 'downloads', label: 'Downloads', icon: '↓' },
  { id: 'history', label: 'History', icon: '◷' }, { id: 'settings', label: 'Settings', icon: '⚙' },
] as const;
type Tab = typeof tabs[number]['id'];
type AreaDraft = { id?: string; name: string; latitude: string; longitude: string; radius: string; interests: string };
const emptyArea: AreaDraft = { name: '', latitude: '', longitude: '', radius: '2000', interests: '' };
const demo: Hint = {
  id: 'demo', text: 'Berlin’s Gleisdreieck park occupies former railway grounds. The name means “railway triangle,” a nod to the tracks and junctions that once shaped this part of the city.',
  article: { id: 'demo', title: 'Park am Gleisdreieck', extract: '', point: { latitude: 52.494, longitude: 13.371 },
    url: 'https://en.wikipedia.org/wiki/Park_am_Gleisdreieck', language: 'en' },
  distance: 180, timestamp: 0, origin: 'demo', narrated: false,
};

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

function describeHint(hint: Hint) {
  const origin = hint.origin === 'demo' ? 'Sample hint' : hint.origin === 'offline' ? 'Downloaded' : 'Wikipedia';
  return `${origin} · ${Math.round(hint.distance)} m away${hint.narrated ? ' · AI narration' : ''}`;
}

function Toggle({ title, text, value, onChange }:
  { title: string; text: string; value: boolean; onChange: (enabled: boolean) => void }) {
  return <View style={styles.between}>
    <View style={[styles.stack, { flex: 1 }]}>
      <Text style={styles.fact}>{title}</Text>
      <Text style={styles.small}>{text}</Text>
    </View>
    <Switch accessibilityLabel={title} value={value} onValueChange={onChange}
      trackColor={{ false: color.line, true: '#7C945A' }} thumbColor={value ? color.accent : color.muted} />
  </View>;
}

function HintCard({ hint, onOpen, showDate = false }: { hint: Hint; onOpen: () => void; showDate?: boolean }) {
  return <Panel>
    <Text style={styles.label}>{describeHint(hint)}</Text>
    <Text style={styles.subtitle}>{hint.article.title}</Text>
    <Text style={styles.fact} numberOfLines={3}>{hint.text}</Text>
    {showDate && <Text style={styles.small}>{new Date(hint.timestamp).toLocaleString()}</Text>}
    <View style={styles.row}>
      <Button label="Read hint" onPress={onOpen} />
      <Button label="Play" variant="plain" onPress={() => { void playHint(hint, reportPlaybackError).catch(reportPlaybackError); }} />
    </View>
  </Panel>;
}

function reportPlaybackError(error: unknown) { Alert.alert('Could not play the hint', errorText(error)); }

function Companion() {
  const [tab, setTab] = useState<Tab>('outing');
  const [settings, setSettings] = useState(readSettings);
  const statePacks = useStatePackDownloads(settings.language, !settings.offline || tab === 'downloads');
  const [areas, setAreas] = useState(readAreas);
  const [hints, setHints] = useState(readHints);
  const [session, setSession] = useState(readSession);
  const [status, setStatus] = useState(readStatus);
  const [activeHint, setActiveHint] = useState<Hint | null>(null);
  const [busy, setBusy] = useState('');
  const [outingBusy, setOutingBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [draft, setDraft] = useState<AreaDraft | null>(null);
  const [keywords, setKeywords] = useState(settings.interests.join(', '));
  const [endpoint, setEndpoint] = useState(settings.narration.endpoint);
  const [model, setModel] = useState(settings.narration.model);
  const [token, setToken] = useState('');
  const [hasToken, setHasToken] = useState(false);
  const [providerMessage, setProviderMessage] = useState('');
  const busyRef = useRef(false);
  const outingBusyRef = useRef(false);

  const refresh = useCallback(() => {
    const next = readHints();
    setHints(previous => previous[0]?.id === next[0]?.id && previous.length === next.length ? previous : next);
    const currentSession = readSession();
    setSession(previous => previous?.id === currentSession?.id ? previous : currentSession);
    setStatus(readStatus());
  }, []);

  useEffect(() => {
    void restoreOuting().then(refresh).catch(error => setProblem(errorText(error)));
    void readProviderToken(readSettings().narration.endpoint).then(value => setHasToken(Boolean(value))).catch(() => undefined);
    const app = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    const database = onDiscoveryChange(() => { if (AppState.currentState === 'active') refresh(); });
    const openFromNotification = (response: Notifications.NotificationResponse) => {
      const hintId = response.notification.request.content.data?.hintId;
      const hint = typeof hintId === 'string' ? readHint(hintId) : null;
      if (!hint) return;
      setTab('history');
      setActiveHint(hint);
      if (response.actionIdentifier === PLAY_ACTION) void playHint(hint, reportPlaybackError).catch(reportPlaybackError);
      void Notifications.clearLastNotificationResponseAsync();
    };
    const notifications = Notifications.addNotificationResponseReceivedListener(openFromNotification);
    const last = Notifications.getLastNotificationResponse();
    if (last) openFromNotification(last);
    return () => { app.remove(); database.remove(); notifications.remove(); };
  }, [refresh]);

  useEffect(() => {
    if (!session || session.background) return;
    let subscription: Location.LocationSubscription | undefined;
    let cancelled = false;
    let desired = AppState.currentState === 'active' || AppState.currentState === null;
    let starting = false;
    const sync = async () => {
      if (!desired) {
        subscription?.remove();
        subscription = undefined;
        return;
      }
      if (subscription || starting || cancelled) return;
      starting = true;
      try {
        const watcher = await Location.watchPositionAsync(locationOptions, location => {
          if (desired && !cancelled) void discover(location.coords).then(refresh);
        }, message => { if (!cancelled) setProblem(message); });
        if (cancelled || !desired) watcher.remove();
        else subscription = watcher;
      } catch (error) {
        if (!cancelled) setProblem(errorText(error));
      } finally {
        starting = false;
      }
    };
    const app = AppState.addEventListener('change', state => {
      desired = state === 'active';
      void sync();
    });
    void sync();
    return () => { cancelled = true; subscription?.remove(); app.remove(); };
  }, [session, refresh]);

  function update(patch: Partial<Settings>) {
    const next = { ...readSettings(), ...patch };
    saveSettings(next);
    setSettings(next);
  }

  async function run(label: string, operation: () => Promise<void>, outing = false) {
    const lock = outing ? outingBusyRef : busyRef;
    const setProgress = outing ? setOutingBusy : setBusy;
    if (lock.current) return;
    lock.current = true;
    setProgress(label);
    setProblem('');
    try {
      await operation();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      lock.current = false;
      setProgress('');
      refresh();
    }
  }

  function begin() {
    Alert.alert(readOutingMode() === null ? 'Let’s nerd along' : 'Location mode',
      'Allow background location to keep finding nearby stories with your screen locked. You can pause at any time.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'App open only', onPress: () => { void start(false); } },
        { text: 'Background', onPress: () => { void start(true); } },
      ]);
  }

  function start(background: boolean) {
    return run(readOutingMode() === null ? 'Starting…' : 'Resuming…', async () => {
      const allowed = await startOuting(background);
      if (background && !allowed) setProblem('Background permission was unavailable. Discovery will run while the app is open.');
      refresh();
      if (allowed) {
        const id = readSession()?.id;
        void locate().then(point => readSession()?.id === id ? discover(point) : undefined)
          .then(refresh).catch(() => undefined);
      }
    }, true);
  }

  function useLocation() {
    return run('Getting coordinates…', async () => {
      if (!(await Location.requestForegroundPermissionsAsync()).granted) throw new Error('Allow location access or enter coordinates.');
      const point = await locate();
      setDraft(previous => previous ? { ...previous, latitude: point.latitude.toFixed(5), longitude: point.longitude.toFixed(5) } : null);
    });
  }

  function editArea(area: Area) {
    setDraft({ id: area.id, name: area.name, latitude: String(area.center.latitude), longitude: String(area.center.longitude),
      radius: String(area.radius), interests: area.interests.join(', ') });
  }

  function persistArea(download: boolean) {
    if (!draft) return;
    const form = draft;
    return run(download ? 'Downloading articles…' : 'Saving area…', async () => {
      if (!form.name.trim()) throw new Error('Enter a name for the area.');
      const center = { latitude: Number(form.latitude), longitude: Number(form.longitude) };
      if (!form.latitude.trim() || !form.longitude.trim() || !validPoint(center)) throw new Error('Enter valid coordinates or use your location.');
      const radius = Number(form.radius);
      const old = areas.find(item => item.id === form.id);
      const sameArea = old?.center.latitude === center.latitude && old.center.longitude === center.longitude && old.radius === radius;
      const area: Area = {
        id: old?.id ?? String(Date.now()), name: form.name.trim(), center, radius, interests: parseInterests(form.interests),
        articles: sameArea ? old.articles : [], downloadedAt: sameArea ? old.downloadedAt : undefined,
        downloadedLanguage: sameArea ? old.downloadedLanguage : undefined,
      };
      if (download) {
        const language = readSettings().language;
        area.articles = await nearbyArticles(center, radius, language, 50);
        area.downloadedAt = Date.now();
        area.downloadedLanguage = language;
      }
      saveArea(area);
      setAreas(readAreas());
      setDraft(null);
    });
  }

  function removeArea(area: Area) {
    Alert.alert('Remove area?', `The download and interest profile for ${area.name} will be removed.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => { deleteArea(area.id); setAreas(readAreas()); } },
    ]);
  }

  function saveProvider() {
    return run('Saving provider…', async () => {
      if (endpoint.trim() || model.trim() || token.trim()) {
        if (!endpoint.trim() || !model.trim()) throw new Error('Enter both the HTTPS endpoint and the model name.');
        const url = narrationUrl(endpoint);
        const previousEndpoint = readSettings().narration.endpoint;
        if (token.trim()) {
          await saveProviderToken(url, token.trim());
          setHasToken(true);
        } else if (previousEndpoint !== url) {
          await removeProviderToken();
          setHasToken(false);
        }
        update({ narration: { ...readSettings().narration, endpoint: url, model: model.trim() } });
        setEndpoint(url);
        setToken('');
        setProviderMessage('Provider saved.');
      } else {
        await removeProviderToken();
        update({ narration: { enabled: false, endpoint: '', model: '' } });
        setHasToken(false);
        setProviderMessage('Provider cleared.');
      }
    });
  }

  function enableNarration(enabled: boolean) {
    if (!enabled) {
      update({ narration: { ...readSettings().narration, enabled: false } });
      return;
    }
    const saved = readSettings().narration;
    if (!saved.endpoint || !saved.model) {
      setProblem('Save a provider before enabling AI narration.');
      return;
    }
    Alert.alert('Enable AI narration?', 'The selected provider receives the article title and excerpt. GPS coordinates and discovery history are kept on your device for this request.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Enable', onPress: () => update({ narration: { ...saved, enabled: true } }) },
    ]);
  }

  function selectTab(next: Tab) {
    setProblem('');
    setTab(next);
    refresh();
  }

  const latest = hints[0];
  const disabled = Boolean(busy);
  const progress = outingBusy || busy;
  const outingMode = readOutingMode();

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.wordmark}>Nerd Along</Text>
        {settings.offline && <Text style={styles.label}>Offline mode</Text>}
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        {progress !== '' && <View style={styles.row}><ActivityIndicator color={color.accent} /><Text style={styles.copy}>{progress}</Text></View>}
        {problem !== '' && <Text accessibilityLiveRegion="polite" style={styles.error}>{problem}</Text>}

        {tab === 'outing' && <>
          <StatePackSuggestion data={statePacks} language={settings.language} browse={() => selectTab('downloads')} />
          <View style={styles.hero}>
            <View accessible={false} pointerEvents="none" style={styles.heroArt}>
              {[62, 96, 130, 165].map(size => <View key={size} style={[styles.ring, { width: size, height: size }]} />)}
              <Text style={styles.heroNeedle}>✦</Text>
            </View>
            {session && <Text style={styles.label}>{session.background ? 'Background active' : 'App open only'}</Text>}
            <Text accessibilityRole="header" style={styles.title}>{session ? 'Nerding along' : outingMode === null ? 'Ready to go?' : 'Paused'}</Text>
            <Text style={styles.copy}>{session ? status ?? 'Looking for stories nearby'
              : outingMode === null ? 'Hear stories about the places you pass.' : 'Resume to keep finding stories nearby.'}</Text>
            <View style={styles.row}>
              {session ? <>
                <Button label="Pause" variant="primary" disabled={Boolean(outingBusy)} onPress={() => {
                  void run('Pausing…', pauseOuting, true);
                }} />
                <Button label="Check nearby" disabled={disabled || Boolean(outingBusy)} onPress={() => {
                  void run('Checking nearby…', async () => {
                    const point = await locate();
                    if (readSession()?.id === session.id) await discover(point, true);
                  });
                }} />
              </> : <>
                <Button label={outingMode === null ? 'Let’s nerd along' : 'Resume'} variant="primary" disabled={Boolean(outingBusy)}
                  onPress={() => { if (outingMode === null) begin(); else void start(outingMode); }} />
                {outingMode !== null && <Button label="Location mode" disabled={Boolean(outingBusy)} onPress={begin} />}
              </>}
            </View>
          </View>
          {latest ? <HintCard hint={latest} onOpen={() => setActiveHint(latest)} />
            : <Panel>
              <Text style={styles.subtitle}>Your first discovery</Text>
              <Text style={styles.copy}>New hints will appear here and stay in your history.</Text>
              <View style={styles.row}><Button label="Try a sample hint" onPress={() => setActiveHint(demo)} /></View>
            </Panel>}
          {settings.offline && <Button label="Manage downloads" onPress={() => selectTab('downloads')} />}
        </>}

        {tab === 'areas' && <>
          <Text accessibilityRole="header" style={styles.title}>Areas</Text>
          <Text style={styles.copy}>Set local interests and save Wikipedia excerpts for discovery without a connection.</Text>
          {draft ? <Panel>
            <Text style={styles.subtitle}>{draft.id ? 'Edit area' : 'New area'}</Text>
            <Field label="Area name" placeholder="e.g. Kreuzberg" value={draft.name} maxLength={70}
              onChangeText={name => setDraft({ ...draft, name })} />
            <View style={styles.row}><Button label="Use my location" disabled={disabled} onPress={() => { void useLocation(); }} /></View>
            <Field label="Latitude" value={draft.latitude} onChangeText={latitude => setDraft({ ...draft, latitude })}
              keyboardType="numbers-and-punctuation" placeholder="52.494" />
            <Field label="Longitude" value={draft.longitude} onChangeText={longitude => setDraft({ ...draft, longitude })}
              keyboardType="numbers-and-punctuation" placeholder="13.371" />
            <Text style={styles.label}>Radius</Text>
            <Segment options={[{ id: '2000', label: '2 km' }, { id: '5000', label: '5 km' }, { id: '10000', label: '10 km' }]}
              value={draft.radius} onChange={radius => setDraft({ ...draft, radius })} />
            <Field label="Local interests" value={draft.interests} onChangeText={interests => setDraft({ ...draft, interests })}
              placeholder="railways, architecture" maxLength={400} />
            <View style={styles.row}>
              <Button label="Save & download" variant="primary" disabled={disabled} onPress={() => { void persistArea(true); }} />
              <Button label="Save area" disabled={disabled} onPress={() => { void persistArea(false); }} />
              <Button label="Cancel" variant="plain" disabled={disabled} onPress={() => setDraft(null)} />
            </View>
          </Panel> : <View style={styles.row}><Button label="Add area" variant="primary" disabled={disabled} onPress={() => setDraft(emptyArea)} /></View>}
          {areas.length === 0 && !draft && <Text style={styles.small}>No saved areas yet.</Text>}
          {areas.map(area => <Panel key={area.id}>
            <Text style={styles.subtitle}>{area.name}</Text>
            <Text style={styles.copy}>{area.radius / 1000} km radius · {area.downloadedAt
              ? `${area.articles.length} downloaded articles (${area.downloadedLanguage?.toUpperCase() ?? 'EN'})`
              : 'No download'}</Text>
            <Text style={styles.small}>{area.interests.length ? area.interests.join(', ') : 'Uses your general interests'}</Text>
            <View style={styles.row}>
              <Button label="Edit / download" disabled={disabled} onPress={() => editArea(area)} />
              <Button label="Remove" variant="plain" disabled={disabled} onPress={() => removeArea(area)} />
            </View>
          </Panel>)}
        </>}

        {tab === 'downloads' && <StatePackBrowser data={statePacks} discoveryLanguage={settings.language} />}

        {tab === 'history' && <>
          <Text accessibilityRole="header" style={styles.title}>History</Text>
          {hints.length === 0 && <Text style={styles.copy}>The stories you discover will appear here.</Text>}
          {hints.map(hint => <HintCard key={hint.id} hint={hint} showDate onOpen={() => setActiveHint(hint)} />)}
        </>}

        {tab === 'settings' && <>
          <Text accessibilityRole="header" style={styles.title}>Settings</Text>
          <Panel>
            <Text style={styles.subtitle}>Interests</Text>
            <Field label="Keywords, separated by commas" value={keywords} onChangeText={setKeywords}
              placeholder="geology, railways" maxLength={400} />
            <View style={styles.row}>
              <Button label="Save interests" onPress={() => { const interests = parseInterests(keywords); update({ interests }); setKeywords(interests.join(', ')); }} />
            </View>
            <Toggle title="Only my interests" text="When off, an occasional hint can fall outside your interests."
              value={settings.strict} onChange={strict => update({ strict })} />
            <Text style={styles.small}>Local interests take priority inside their area.</Text>
          </Panel>
          <Panel>
            <Text style={styles.subtitle}>Delivery</Text>
            <Segment options={[{ id: 'text', label: 'Text alerts' }, { id: 'audio', label: 'Audio' }, { id: 'quiet', label: 'History only' }]}
              value={settings.alerts} onChange={alerts => {
                update({ alerts });
                if (alerts !== 'quiet') void notificationPermission(true).then(granted => {
                  if (!granted) setProblem('Notifications are off. Hints still appear in the app.');
                }).catch(error => setProblem(errorText(error)));
              }} />
            {settings.alerts === 'audio' && <Text style={styles.small}>Use the Play action on background alerts if audio hasn’t played.</Text>}
            <Text style={styles.label}>Minimum time between hints</Text>
            <Segment options={[{ id: '3', label: '3 min' }, { id: '5', label: '5 min' }, { id: '10', label: '10 min' }]}
              value={String(settings.cooldownMinutes)} onChange={value => update({ cooldownMinutes: Number(value) })} />
            <Text style={styles.label}>Wikipedia language</Text>
            <Segment options={[{ id: 'en', label: 'English' }, { id: 'de', label: 'German' }]}
              value={settings.language} onChange={language => update({ language })} />
            <Toggle title="Offline mode" text="Use downloads only. Live discovery sends your search location to Wikipedia."
              value={settings.offline} onChange={offline => update({ offline })} />
          </Panel>
          <Panel>
            <Text style={styles.subtitle}>AI narration</Text>
            <Toggle title="Rewrite live hints" text="Send the article title and excerpt to your configured provider when online."
              value={settings.narration.enabled} onChange={enableNarration} />
            <Field label="HTTPS chat completions endpoint" value={endpoint} onChangeText={setEndpoint} autoCapitalize="none"
              autoCorrect={false} keyboardType="url" placeholder="https://provider.example/v1/chat/completions" />
            <Field label="Model" value={model} onChangeText={setModel} autoCapitalize="none" autoCorrect={false}
              placeholder="Provider model ID" />
            <Field label="Bearer token (optional)" value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false}
              secureTextEntry placeholder={hasToken ? 'Token stored on this device' : 'Token for your provider'} />
            <View style={styles.row}>
              <Button label="Save provider" disabled={disabled} onPress={() => { void saveProvider(); }} />
              {hasToken && <Button label="Remove token" variant="plain" disabled={disabled} onPress={() => {
                void run('Removing token…', async () => {
                  await removeProviderToken();
                  setHasToken(false);
                  setToken('');
                  setProviderMessage('Token removed.');
                });
              }} />}
            </View>
            {providerMessage !== '' && <Text accessibilityLiveRegion="polite" style={styles.small}>{providerMessage}</Text>}
          </Panel>
        </>}
      </ScrollView>

      <View style={styles.nav}>
        {tabs.map(item => <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: tab === item.id }}
          accessibilityLabel={item.label} style={styles.tab} onPress={() => selectTab(item.id)}>
          <Text importantForAccessibility="no" style={[styles.tabIcon, tab === item.id && styles.active]}>{item.icon}</Text>
          <Text style={[styles.tabText, tab === item.id && styles.active]}>{item.label}</Text>
        </Pressable>)}
      </View>

      <Modal visible={Boolean(activeHint)} animationType="slide" onRequestClose={() => setActiveHint(null)}>
        {activeHint && <SafeAreaView style={styles.screen}>
          <ScrollView contentContainerStyle={styles.body}>
            <View style={styles.row}><Button label="Back" onPress={() => setActiveHint(null)} /></View>
            <Text style={styles.label}>{describeHint(activeHint)}</Text>
            <Text accessibilityRole="header" style={styles.title}>{activeHint.article.title}</Text>
            <Text style={styles.fact}>{activeHint.text}</Text>
            <View style={styles.row}>
              <Button label="Play hint" variant="primary" onPress={() => {
                void playHint(activeHint, reportPlaybackError).catch(reportPlaybackError);
              }} />
              <Button label="Stop audio" onPress={() => { void Speech.stop().catch(reportPlaybackError); }} />
            </View>
            <Panel>
              <Text style={styles.subtitle}>Source</Text>
              <Text style={styles.copy}>{activeHint.article.title} · Wikipedia contributors</Text>
              {activeHint.origin !== 'demo' && <Text style={styles.small}>
                {activeHint.narrated ? 'Adapted from the Wikipedia introduction.' : 'Wikipedia introduction, shortened for this hint.'}
              </Text>}
              <View style={styles.row}>
                <Button label="Open Wikipedia article" onPress={() => { void Linking.openURL(activeHint.article.url).catch(error => Alert.alert('Could not open Wikipedia', errorText(error))); }} />
                <Button label="CC BY-SA 4.0" variant="plain" onPress={() => { void Linking.openURL('https://creativecommons.org/licenses/by-sa/4.0/').catch(error => Alert.alert('Could not open license', errorText(error))); }} />
              </View>
            </Panel>
          </ScrollView>
        </SafeAreaView>}
      </Modal>
    </SafeAreaView>
  );
}

export default function App() {
  return <SafeAreaProvider><Companion /></SafeAreaProvider>;
}
