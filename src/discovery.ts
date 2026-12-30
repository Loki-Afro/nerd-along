import { AppState, Platform } from 'react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as Speech from 'expo-speech';
import * as TaskManager from 'expo-task-manager';
import { Article, DISCOVERY_RADIUS, distanceBetween, excerpt, factKey, Hint, Point, selectArticle, validPoint } from './model';
import { nearbyArticles, narrate } from './sources';
import { nearbyPackArticles } from './statePacks';
import {
  readAreas, readMemory, readScan, readSeen, readSeenFacts, readSession, readSettings, recordHint, saveScan,
  saveOutingMode, saveSession, saveStatus,
} from './storage';

const TASK = 'place-companion-location';
const CHANNEL = 'place-discoveries';
const CATEGORY = 'place-audio';
export const PLAY_ACTION = 'play-place-hint';
const TOKEN_KEY = 'place-companion-narration-token';
const MINUTE = 60_000;
let scanInProgress = false;

export async function readProviderToken(endpoint: string) {
  const raw = await SecureStore.getItemAsync(TOKEN_KEY);
  const stored = raw ? JSON.parse(raw) as { endpoint: string; token: string } : null;
  return stored?.endpoint === endpoint ? stored.token : null;
}

export function saveProviderToken(endpoint: string, token: string) {
  return SecureStore.setItemAsync(TOKEN_KEY, JSON.stringify({ endpoint, token }), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
}

export function removeProviderToken() { return SecureStore.deleteItemAsync(TOKEN_KEY); }

export async function playHint(hint: Hint, onError?: (error: Error) => void) {
  await Speech.stop();
  Speech.speak(hint.text, {
    language: hint.article.language === 'de' ? 'de-DE' : 'en-US', rate: 0.94, useApplicationAudioSession: false, onError,
  });
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false,
  }),
});

export async function notificationPermission(request: boolean) {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Nearby discoveries', importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  await Notifications.setNotificationCategoryAsync(CATEGORY, [
    { identifier: PLAY_ACTION, buttonTitle: 'Play hint', options: { opensAppToForeground: true } },
  ]);
  let permission = await Notifications.getPermissionsAsync();
  if (request && !permission.granted && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync();
  }
  return permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

async function notifyHint(hint: Hint, audio: boolean) {
  if (!await notificationPermission(false)) return;
  await Notifications.scheduleNotificationAsync({
    content: {
      title: hint.article.title,
      body: excerpt(hint.text, 150),
      data: { hintId: hint.id },
      categoryIdentifier: audio ? CATEGORY : undefined,
    },
    trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
  });
}

async function deliver(hint: Hint, alerts: ReturnType<typeof readSettings>['alerts']) {
  if (alerts === 'quiet') return;
  const foreground = AppState.currentState === 'active';
  if (alerts === 'audio' && (foreground || Platform.OS === 'android')) {
    try {
      await playHint(hint, foreground ? () => { void notifyHint(hint, true).catch(() => undefined); } : undefined);
      if (foreground) return;
    } catch { /* Fall back to the notification. */ }
  }
  await notifyHint(hint, alerts === 'audio');
}

function updateStatus(sessionId: string, message: string) {
  if (readSession()?.id === sessionId) saveStatus(message);
}

export async function discover(point: Point, force = false) {
  const session = readSession();
  if (!session || scanInProgress || !validPoint(point)) return;
  scanInProgress = true;
  try {
    const settings = readSettings();
    const now = Date.now();
    const cooldown = settings.cooldownMinutes * MINUTE;
    const memory = readMemory();
    if (now - memory.last < cooldown) return;
    const previous = readScan();
    if (!force && previous) {
      const elapsed = now - previous.at;
      if (elapsed < 2 * MINUTE || (elapsed < 6 * MINUTE && distanceBetween(point, previous.point) < 120)) return;
    }
    saveScan({ at: now, point });

    const areas = readAreas();
    const candidates = new Map<string, { article: Article; origin: Hint['origin'] }>();
    for (const article of nearbyPackArticles(point, settings.language)) {
      candidates.set(article.id, { article, origin: 'offline' });
    }
    for (const area of areas) {
      if (distanceBetween(point, area.center) > area.radius) continue;
      for (const article of area.articles) {
        if (article.language === settings.language && distanceBetween(point, article.point) <= DISCOVERY_RADIUS) {
          candidates.set(article.id, { article, origin: 'offline' });
        }
      }
    }

    let liveUnavailable = false;
    if (!settings.offline) {
      try {
        for (const article of await nearbyArticles(point, DISCOVERY_RADIUS, settings.language, 20)) {
          candidates.set(article.id, { article, origin: 'live' });
        }
      } catch {
        liveUnavailable = true;
      }
    }
    if (readSession()?.id !== session.id) return;
    const current = readSettings();
    if (current.language !== settings.language || current.offline !== settings.offline) return;

    const ids = [...candidates.keys()];
    const facts = [...new Set([...candidates.values()].map(({ article }) => factKey(article)))];
    const seenIds = new Set(readSeen(ids).map(item => item.article_id));
    const seenFacts = new Set(readSeenFacts(facts));
    const selection = selectArticle([...candidates.values()], point, current, areas, seenIds, seenFacts, (memory.total + 1) % 4 === 0);
    if (!selection) {
      updateStatus(session.id, liveUnavailable
        ? 'Wikipedia is unavailable. No new matching hint in your downloads.'
        : 'No new matching places here yet.');
      return;
    }

    const { article, distance, origin } = selection;
    let text = excerpt(article.extract);
    let narrated = false;
    if (origin === 'live' && current.narration.enabled) {
      try {
        const token = await readProviderToken(current.narration.endpoint);
        if (readSession()?.id !== session.id || readSettings().offline) return;
        text = await narrate(article, current.narration, token);
        narrated = true;
      } catch { /* Keep the source excerpt when the optional service is unavailable. */ }
    }

    const latest = readSettings();
    if (latest.language !== article.language || (latest.offline && origin !== 'offline')) return;
    if (narrated && (!latest.narration.enabled || current.narration.endpoint !== latest.narration.endpoint
      || current.narration.model !== latest.narration.model)) {
      text = excerpt(article.extract);
      narrated = false;
    }
    const hint: Hint = { id: article.id, article, text, distance, origin, narrated, timestamp: Date.now() };
    if (recordHint(hint, session.id, latest.cooldownMinutes * MINUTE)) {
      updateStatus(session.id, 'Looking for stories nearby');
      if (readSession()?.id === session.id) await deliver(hint, latest.alerts);
    }
  } catch {
    updateStatus(session.id, 'Discovery had a problem. The next location update will retry.');
  } finally {
    scanInProgress = false;
  }
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
  if (error) {
    const session = readSession();
    if (session?.background) updateStatus(session.id, error.message);
    return;
  }
  const last = data?.locations.at(-1);
  if (last && readSession()?.background && Date.now() - last.timestamp < 3 * MINUTE) {
    await discover(last.coords);
  }
});

export const locationOptions: Location.LocationOptions = {
  accuracy: Location.Accuracy.Balanced, distanceInterval: 80, timeInterval: 45_000,
};

export async function locate() {
  const cached = await Location.getLastKnownPositionAsync({ maxAge: 2 * MINUTE, requiredAccuracy: 200 });
  return (cached ?? await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })).coords;
}

export async function startOuting(allowBackground: boolean) {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (!foreground.granted) throw new Error('Allow location access so Nerd Along can find stories nearby.');
  const background = allowBackground && (await Location.requestBackgroundPermissionsAsync()).granted;
  if (readSettings().alerts !== 'quiet') await notificationPermission(true).catch(() => false);
  if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
  saveScan(null);
  saveSession({ id: String(Date.now()), background });
  saveStatus('Waiting for a location fix…');
  if (background) {
    try {
      await Location.startLocationUpdatesAsync(TASK, {
        ...locationOptions,
        activityType: Location.ActivityType.Fitness,
        pausesUpdatesAutomatically: true,
        deferredUpdatesDistance: 120,
        deferredUpdatesInterval: 60_000,
        showsBackgroundLocationIndicator: true,
        foregroundService: {
          notificationTitle: 'Nerding along',
          notificationBody: 'Looking for stories nearby. Open Nerd Along to pause.',
          killServiceOnDestroy: true,
        },
      });
    } catch (error) {
      saveSession(null);
      throw error;
    }
  }
  saveOutingMode(allowBackground);
  return background;
}

export async function pauseOuting() {
  saveSession(null);
  saveScan(null);
  await Promise.all([
    Speech.stop().catch(() => undefined),
    Location.hasStartedLocationUpdatesAsync(TASK).then(running => running ? Location.stopLocationUpdatesAsync(TASK) : undefined),
  ]);
  saveStatus('Paused');
}

export async function restoreOuting() {
  const session = readSession();
  if (session?.background && !await Location.hasStartedLocationUpdatesAsync(TASK)) {
    saveSession(null);
    saveScan(null);
    saveStatus('Tap Resume to look for stories nearby.');
  }
}
