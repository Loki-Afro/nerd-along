import { AppState, Platform } from 'react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { distanceBetween, excerpt, factKey, Hint, Point, selectArticle, Settings, validPoint } from './model';
import { playHint, stopHint } from './playback';
import { activityAllowsDiscovery } from './activity';
import { narrate } from './sources';
import { installedStatePacks, nearbyPackArticles, readPackText } from './statePacks';
import { stateFor } from './regions';
import {
  lastHintTime, readDownloadPrompt, readHint, readScan, readSeen, readSeenFacts, readSession, readSettings, readSnoozeUntil, recordHint, saveScan,
  saveDownloadPrompt, saveOutingMode, saveSession, saveStatus, snoozeNotifications,
} from './storage';

const TASK = 'place-companion-location';
const CHANNEL = 'place-discoveries';
const CATEGORY = 'place-audio';
export const PLAY_ACTION = 'play-place-hint';
export const SNOOZE_ACTION = 'snooze-place-hints';
export const SETTINGS_ACTION = 'place-settings';
const NOTIFICATION_TASK = 'place-notification-actions';
const TOKEN_KEY = 'place-companion-narration-token';
const MINUTE = 60_000;
let scanInProgress = false;
let downloadCheckInProgress = false;
let requestedDownloadPermission = false;

export async function suggestPackDownload(point: Point) {
  if (!validPoint(point) || downloadCheckInProgress || !activityAllowsDiscovery()) return;
  downloadCheckInProgress = true;
  try {
    const state = stateFor(point);
    const language = readSettings().language;
    const previousPrompt = readDownloadPrompt();
    if (!state || installedStatePacks().some(pack => pack.state === state.code && pack.language === language)) {
      if (previousPrompt) {
        await Notifications.dismissNotificationAsync(`download-${previousPrompt.replace(':', '-')}`).catch(() => undefined);
        saveDownloadPrompt(null);
      }
      return;
    }
    const key = `${state.code}:${language}`;
    if (readDownloadPrompt() === key || Date.now() < readSnoozeUntil()) return;
    const request = AppState.currentState === 'active' && !requestedDownloadPermission;
    if (request) requestedDownloadPermission = true;
    if (!await notificationPermission(request)) return;
    if (readSettings().language !== language || Date.now() < readSnoozeUntil()
      || installedStatePacks().some(pack => pack.state === state.code && pack.language === language)) return;
    await Notifications.scheduleNotificationAsync({
      identifier: `download-${state.code}-${language}`,
      content: {
        title: `Download Wikipedia for ${state.name}`,
        body: `${language === 'de' ? 'German' : 'English'} articles for this state are missing. Tap to open Downloads.`,
        data: { kind: 'download-state', state: state.code, language },
      },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
    });
    saveDownloadPrompt(key);
    if (previousPrompt && previousPrompt !== key) {
      await Notifications.dismissNotificationAsync(`download-${previousPrompt.replace(':', '-')}`).catch(() => undefined);
    }
  } finally { downloadCheckInProgress = false; }
}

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

Notifications.setNotificationHandler({
  handleNotification: async () => {
    const visible = Date.now() >= readSnoozeUntil() && activityAllowsDiscovery();
    return { shouldShowBanner: visible, shouldShowList: visible, shouldPlaySound: visible, shouldSetBadge: false };
  },
});

export async function handleSnooze(response: Notifications.NotificationResponse) {
  snoozeNotifications(`${response.notification.request.identifier}:${response.notification.date}`);
  await stopHint().catch(() => undefined);
  const presented = await Notifications.getPresentedNotificationsAsync();
  await Promise.all(presented.filter(item => typeof item.request.content.data?.hintId === 'string')
    .map(item => Notifications.dismissNotificationAsync(item.request.identifier)));
}

TaskManager.defineTask<Notifications.NotificationTaskPayload>(NOTIFICATION_TASK, async ({ data, error }) => {
  if (!error && data && 'actionIdentifier' in data && data.actionIdentifier === SNOOZE_ACTION) await handleSnooze(data);
});
if (Platform.OS === 'android') {
  void Notifications.registerTaskAsync(NOTIFICATION_TASK).catch(() => undefined);
}

export async function notificationPermission(request: boolean) {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Nearby discoveries', importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  await Notifications.setNotificationCategoryAsync(CATEGORY, [
    { identifier: PLAY_ACTION, buttonTitle: 'Play hint', options: { opensAppToForeground: true } },
    { identifier: SNOOZE_ACTION, buttonTitle: 'Snooze', options: { opensAppToForeground: Platform.OS !== 'android' } },
    { identifier: SETTINGS_ACTION, buttonTitle: 'Sensitivity', options: { opensAppToForeground: true } },
  ]);
  let permission = await Notifications.getPermissionsAsync();
  if (request && !permission.granted && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync();
  }
  return permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

async function notifyHint(hint: Hint) {
  if (Date.now() < readSnoozeUntil() || readHint(hint.id)?.readAt || !activityAllowsDiscovery()) return;
  if (!await notificationPermission(false)) return;
  await Notifications.scheduleNotificationAsync({
    identifier: `hint-${hint.id}`,
    content: {
      title: hint.article.title,
      body: excerpt(hint.text, 150),
      data: { hintId: hint.id },
      categoryIdentifier: CATEGORY,
    },
    trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
  });
}

async function deliver(hint: Hint, alerts: ReturnType<typeof readSettings>['alerts']) {
  if (alerts === 'quiet') return;
  if (Date.now() < readSnoozeUntil() || !activityAllowsDiscovery()) return;
  const foreground = AppState.currentState === 'active';
  if (alerts === 'audio' && (foreground || Platform.OS === 'android')) {
    await playHint(hint, foreground ? () => { void notifyHint(hint).catch(() => undefined); } : undefined);
    if (foreground) return;
  }
  await notifyHint(hint);
}

function updateStatus(sessionId: string, message: string) {
  if (readSession()?.id === sessionId) saveStatus(message);
}

function sameNarration(a: Settings['narration'], b: Settings['narration']) {
  return b.enabled && a.endpoint === b.endpoint && a.model === b.model
    && JSON.stringify(a.interests) === JSON.stringify(b.interests);
}

export async function discover(point: Point, force = false) {
  await suggestPackDownload(point).catch(() => undefined);
  const session = readSession();
  if (!session || scanInProgress || !validPoint(point)) return;
  if (!activityAllowsDiscovery()) {
    updateStatus(session.id, 'Waiting for an allowed activity');
    return;
  }
  scanInProgress = true;
  try {
    const settings = readSettings();
    const now = Date.now();
    if (now < readSnoozeUntil()) {
      updateStatus(session.id, 'Notifications snoozed');
      return;
    }
    const cooldown = settings.cooldownMinutes * MINUTE;
    if (now - lastHintTime() < cooldown) return;
    const previous = readScan();
    if (!force && previous) {
      const elapsed = now - previous.at;
      if (elapsed < 2 * MINUTE || (elapsed < 6 * MINUTE && distanceBetween(point, previous.point) < 120)) return;
    }
    saveScan({ at: now, point });

    const candidates = nearbyPackArticles(point, settings.language, settings.discoveryRadius);
    const ids = candidates.map(article => article.id);
    const facts = [...new Set(candidates.map(factKey))];
    const seenIds = new Set(readSeen(ids).map(item => item.article_id));
    const presented = await Notifications.getPresentedNotificationsAsync();
    for (const notification of presented) {
      const id = notification.request.content.data?.hintId;
      if (typeof id === 'string') seenIds.add(id);
    }
    const seenFacts = new Set(readSeenFacts(facts));
    const selection = selectArticle(candidates, point, settings.language, seenIds, seenFacts, settings.discoveryRadius);
    if (!selection) {
      updateStatus(session.id, candidates.length ? 'No new places in your downloads nearby.' : 'No downloaded articles nearby.');
      return;
    }

    const { article, distance } = selection;
    const saved = readHint(article.id);
    const fallback = excerpt(article.extract);
    let text = saved?.text ?? fallback;
    let narrated = saved?.narrated ?? false;
    if (!saved && settings.narration.enabled) {
      try {
        const body = await readPackText(article, true);
        if (body) {
          const token = await readProviderToken(settings.narration.endpoint);
          const current = readSettings();
          if (readSession()?.id !== session.id || current.language !== article.language) return;
          if (sameNarration(settings.narration, current.narration)) {
            text = await narrate(article, body, settings.narration, token);
            narrated = true;
          }
        }
      } catch { /* Keep the source excerpt when the optional service is unavailable. */ }
    }

    const latest = readSettings();
    if (readSession()?.id !== session.id || latest.language !== article.language || distance > latest.discoveryRadius
      || Date.now() < readSnoozeUntil() || !activityAllowsDiscovery()) return;
    if (!saved && narrated && !sameNarration(settings.narration, latest.narration)) {
      text = fallback;
      narrated = false;
    }
    const hint: Hint = { id: article.id, article, text, distance, origin: 'offline', narrated, timestamp: Date.now() };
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
    stopHint().catch(() => undefined),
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
