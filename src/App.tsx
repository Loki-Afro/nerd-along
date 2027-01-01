import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator, Alert, AppState, BackHandler, Linking, Modal, Platform, Pressable, ScrollView, StatusBar, Switch, Text, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import {
  discover, handleSnooze, locate, locationOptions, notificationPermission, pauseOuting, PLAY_ACTION, SETTINGS_ACTION, SNOOZE_ACTION, readProviderToken,
  removeProviderToken, restoreOuting, saveProviderToken, startOuting,
} from './discovery';
import { Hint, parseInterests, Settings } from './model';
import { getPlayback, playHint, stopHint, subscribeToPlayback } from './playback';
import { narrationUrl } from './sources';
import {
  endSnooze, markHintRead, onDiscoveryChange, readHint, readHints, readOutingMode, readSession, readSettings, readSnoozeUntil, readStatus, saveScan, saveSettings,
} from './storage';
import { Button, color, Field, Panel, Segment, styles } from './ui';
import { StatePackBrowser, StatePackSuggestion, useStatePackDownloads } from './StatePackDownloads';
import { NearbyMap } from './NearbyMap';
import { OfflineArticle } from './OfflineArticle';
import { ActivitySettings } from './ActivitySettings';
import { syncActivityDetection } from './activity';

const tabs = [
  { id: 'outing', label: 'Nerd Along', icon: '⌖' },
  { id: 'map', label: 'Map', icon: '▧' },
  { id: 'downloads', label: 'Downloads', icon: '↓' },
  { id: 'history', label: 'History', icon: '◷' }, { id: 'settings', label: 'Settings', icon: '⚙' },
] as const;
type Tab = typeof tabs[number]['id'];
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
  const status = hint.origin === 'demo' ? 'Sample hint' : hint.readAt ? 'Read' : 'Unread';
  const distance = hint.distance === null ? '' : ` · ${Math.round(hint.distance)} m away`;
  return `${status}${distance}${hint.narrated ? ' · AI narration' : ''}`;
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
      <HintAudioButton hint={hint} />
    </View>
  </Panel>;
}

function reportPlaybackError(error: unknown) { Alert.alert('Could not play the hint', errorText(error)); }

function HintAudioButton({ hint, detail = false }: { hint: Hint; detail?: boolean }) {
  const playback = useSyncExternalStore(subscribeToPlayback, getPlayback);
  const active = playback?.hintId === hint.id;
  return <>
    <Button label={active ? 'Stop audio' : detail ? 'Play hint' : 'Play'} variant={detail ? 'primary' : 'plain'}
      onPress={() => {
        if (getPlayback()?.hintId === hint.id) {
          void stopHint().catch(error => Alert.alert('Could not stop audio', errorText(error)));
        } else {
          void playHint(hint, reportPlaybackError);
        }
      }} />
    {active && <Text accessibilityLiveRegion="polite" style={styles.small}>
      {playback.phase === 'starting' ? 'Preparing audio…' : 'Playing'}
    </Text>}
  </>;
}

function Companion() {
  const [tab, setTab] = useState<Tab>('outing');
  const [activityPage, setActivityPage] = useState(false);
  const tabHistory = useRef<Tab[]>(['outing']);
  const [settings, setSettings] = useState(readSettings);
  const statePacks = useStatePackDownloads(settings.language);
  const suggestState = statePacks.suggestState;
  const [hints, setHints] = useState(readHints);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [session, setSession] = useState(readSession);
  const [status, setStatus] = useState(readStatus);
  const [activeHint, setActiveHint] = useState<Hint | null>(null);
  const [readingArticle, setReadingArticle] = useState(false);
  const [busy, setBusy] = useState('');
  const [outingBusy, setOutingBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [keywords, setKeywords] = useState(settings.narration.interests.join(', '));
  const [endpoint, setEndpoint] = useState(settings.narration.endpoint);
  const [model, setModel] = useState(settings.narration.model);
  const [token, setToken] = useState('');
  const [hasToken, setHasToken] = useState(false);
  const [providerMessage, setProviderMessage] = useState('');
  const busyRef = useRef(false);
  const outingBusyRef = useRef(false);

  const navigateToTab = useCallback((next: Tab) => {
    setActivityPage(false);
    const history = tabHistory.current;
    if (history[history.length - 1] === next) return;
    history.push(next);
    setTab(next);
  }, []);

  const refresh = useCallback(() => {
    const next = readHints();
    setHints(next);
    setHistoryRevision(previous => previous + 1);
    const currentSession = readSession();
    setSession(previous => previous?.id === currentSession?.id ? previous : currentSession);
    setStatus(readStatus());
  }, []);

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (activityPage) {
        setActivityPage(false);
        return true;
      }
      const history = tabHistory.current;
      if (history.length === 1) return false;
      history.pop();
      setProblem('');
      setTab(history[history.length - 1]);
      refresh();
      return true;
    });
    return () => back.remove();
  }, [refresh, activityPage]);

  useEffect(() => {
    void restoreOuting().then(refresh).catch(error => setProblem(errorText(error)));
    void readProviderToken(readSettings().narration.endpoint).then(value => setHasToken(Boolean(value))).catch(() => undefined);
    const syncActivity = () => {
      void syncActivityDetection().then(() => { setSettings(readSettings()); refresh(); })
        .catch(error => setProblem(errorText(error)));
    };
    syncActivity();
    const app = AppState.addEventListener('change', state => { if (state === 'active') syncActivity(); });
    const database = onDiscoveryChange(() => { if (AppState.currentState === 'active') refresh(); });
    const openFromNotification = (response: Notifications.NotificationResponse) => {
      void Notifications.clearLastNotificationResponseAsync();
      const data = response.notification.request.content.data;
      if (data?.kind === 'download-state' && typeof data.state === 'string'
        && (data.language === 'en' || data.language === 'de')) {
        suggestState(data.state, data.language);
        setActiveHint(null);
        navigateToTab('downloads');
        return;
      }
      if (response.actionIdentifier === SETTINGS_ACTION) {
        setActiveHint(null);
        navigateToTab('settings');
        refresh();
        return;
      }
      if (response.actionIdentifier === SNOOZE_ACTION) {
        void handleSnooze(response).then(refresh).catch(error => setProblem(errorText(error)));
        return;
      }
      const hintId = response.notification.request.content.data?.hintId;
      const hint = typeof hintId === 'string' ? readHint(hintId) : null;
      if (!hint) return;
      navigateToTab('history');
      setReadingArticle(false);
      setActiveHint(hint);
      if (response.actionIdentifier === PLAY_ACTION) {
        void playHint(hint, reportPlaybackError);
      } else {
        markHintRead(hint);
        refresh();
      }
    };
    const notifications = Notifications.addNotificationResponseReceivedListener(openFromNotification);
    const last = Notifications.getLastNotificationResponse();
    if (last) openFromNotification(last);
    return () => { app.remove(); database.remove(); notifications.remove(); };
  }, [refresh, suggestState, navigateToTab]);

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
    if (patch.discoveryRadius !== undefined) saveScan(null);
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
        const narration = readSettings().narration;
        const permission = previousEndpoint === url ? {} : { enabled: false, articleTextConsent: false };
        update({ narration: { ...narration, ...permission, endpoint: url, model: model.trim() } });
        setEndpoint(url);
        setToken('');
        setProviderMessage('Provider saved.');
      } else {
        await removeProviderToken();
        update({ narration: { ...readSettings().narration, enabled: false, endpoint: '', model: '' } });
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
    Alert.alert('Enable AI narration?', 'Your provider receives the downloaded article title and text, plus your interests. Your phone’s location and discovery history stay on your device.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Enable', onPress: () => update({ narration: { ...saved, enabled: true, articleTextConsent: true } }) },
    ]);
  }

  function selectTab(next: Tab) {
    setProblem('');
    navigateToTab(next);
    refresh();
  }

  function closeHint() {
    setActiveHint(null);
    setReadingArticle(false);
  }

  function openHint(hint: Hint) {
    markHintRead(hint);
    setActiveHint(hint);
    void Notifications.dismissNotificationAsync(`hint-${hint.id}`).catch(() => undefined);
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
      </View>
      {tab === 'map' ? <NearbyMap language={settings.language} radius={settings.discoveryRadius} installed={statePacks.installed}
        historyKey={String(historyRevision)} openHint={openHint}
        openDownloads={() => selectTab('downloads')} />
        : <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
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
          {latest ? <HintCard hint={latest} onOpen={() => openHint(latest)} />
            : <Panel>
              <Text style={styles.subtitle}>Your first discovery</Text>
              <Text style={styles.copy}>New hints will appear here and stay in your history.</Text>
              <View style={styles.row}><Button label="Try a sample hint" onPress={() => setActiveHint(demo)} /></View>
            </Panel>}
        </>}

        {tab === 'downloads' && <StatePackBrowser data={statePacks} discoveryLanguage={settings.language} />}

        {tab === 'history' && <>
          <Text accessibilityRole="header" style={styles.title}>History</Text>
          {hints.length === 0 && <Text style={styles.copy}>The stories you discover will appear here.</Text>}
          {hints.map(hint => <HintCard key={hint.id} hint={hint} showDate onOpen={() => openHint(hint)} />)}
        </>}

        {tab === 'settings' && (activityPage ? <ActivitySettings preferences={settings.activity}
          onChange={activity => update({ activity })} back={() => setActivityPage(false)} /> : <>
          <Text accessibilityRole="header" style={styles.title}>Settings</Text>
          {Platform.OS === 'android' && <Button label="Activity detection" onPress={() => setActivityPage(true)} />}
          <Panel>
            <Text style={styles.subtitle}>Delivery</Text>
            <Text style={styles.label}>Snooze</Text>
            <Text style={styles.small}>Silence discovery notifications and automatic audio for this long.</Text>
            <Segment options={[{ id: '15', label: '15 min' }, { id: '30', label: '30 min' }, { id: '60', label: '1 hour' }]}
              value={String(settings.snoozeMinutes)} onChange={value => update({ snoozeMinutes: Number(value) })} />
            {readSnoozeUntil() > Date.now() && <View style={styles.stack}>
              <Text style={styles.small}>Snoozed until {new Date(readSnoozeUntil()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
              <Button label="End snooze" onPress={() => { endSnooze(); refresh(); }} />
            </View>}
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
            <Text style={styles.label}>Discovery radius</Text>
            <Segment options={[
              { id: '100', label: '100 m' }, { id: '250', label: '250 m' }, { id: '500', label: '500 m' },
            ]} value={String(settings.discoveryRadius)} onChange={value => update({ discoveryRadius: Number(value) })} />
            <Segment options={[
              { id: '750', label: '750 m' }, { id: '1000', label: '1 km' }, { id: '2000', label: '2 km' },
            ]} value={String(settings.discoveryRadius)} onChange={value => update({ discoveryRadius: Number(value) })} />
            <Text style={styles.label}>Wikipedia language</Text>
            <Segment options={[{ id: 'en', label: 'English' }, { id: 'de', label: 'German' }]}
              value={settings.language} onChange={language => update({ language })} />
          </Panel>
          <Panel>
            <Text style={styles.subtitle}>AI narration</Text>
            <Toggle title="Personalize hints with AI" text="Find facts in downloaded articles using your configured provider. Requires a connection and full-text packs."
              value={settings.narration.enabled} onChange={enableNarration} />
            {settings.narration.enabled && <>
              <Field label="Interests, separated by commas" value={keywords} onChangeText={setKeywords}
                placeholder="geology, railways" maxLength={400} />
              <View style={styles.row}><Button label="Save interests" onPress={() => {
                const interests = parseInterests(keywords);
                update({ narration: { ...readSettings().narration, interests } });
                setKeywords(interests.join(', '));
              }} /></View>
            </>}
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
        </>)}
      </ScrollView>}

      <View style={styles.nav}>
        {tabs.map(item => <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: tab === item.id }}
          accessibilityLabel={item.label} style={styles.tab} onPress={() => selectTab(item.id)}>
          <Text importantForAccessibility="no" style={[styles.tabIcon, tab === item.id && styles.active]}>{item.icon}</Text>
          <Text style={[styles.tabText, tab === item.id && styles.active]}>{item.label}</Text>
        </Pressable>)}
      </View>

      <Modal visible={Boolean(activeHint)} animationType="slide"
        onRequestClose={() => { if (readingArticle) setReadingArticle(false); else closeHint(); }}>
        {activeHint && <SafeAreaView style={styles.screen}>
          {readingArticle ? <OfflineArticle article={activeHint.article} back={() => setReadingArticle(false)}
            openDownloads={() => { closeHint(); selectTab('downloads'); }} /> : <ScrollView contentContainerStyle={styles.body}>
            <View style={styles.row}><Button label="Back" onPress={closeHint} /></View>
            <Text style={styles.label}>{describeHint(hints.find(hint => hint.id === activeHint.id) ?? activeHint)}</Text>
            <Text accessibilityRole="header" style={styles.title}>{activeHint.article.title}</Text>
            <Text style={styles.fact}>{activeHint.text}</Text>
            <View style={styles.row}>
              <HintAudioButton hint={activeHint} detail />
            </View>
            <Panel>
              <Text style={styles.subtitle}>Source</Text>
              <Text style={styles.copy}>{activeHint.article.title} · Wikipedia contributors</Text>
              {activeHint.origin !== 'demo' && <Text style={styles.small}>
                {activeHint.narrated ? 'AI-written from Wikipedia article text.' : 'Wikipedia introduction, shortened for this hint.'}
              </Text>}
              <View style={styles.row}>
                {activeHint.origin !== 'demo' && <Button label="Read full article offline" onPress={() => setReadingArticle(true)} />}
                <Button label="Source on Wikipedia" variant="plain" onPress={() => { void Linking.openURL(activeHint.article.url).catch(error => Alert.alert('Could not open Wikipedia', errorText(error))); }} />
                <Button label="CC BY-SA 4.0" variant="plain" onPress={() => { void Linking.openURL('https://creativecommons.org/licenses/by-sa/4.0/').catch(error => Alert.alert('Could not open license', errorText(error))); }} />
              </View>
            </Panel>
          </ScrollView>}
        </SafeAreaView>}
      </Modal>
    </SafeAreaView>
  );
}

export default function App() {
  return <SafeAreaProvider><Companion /></SafeAreaProvider>;
}
