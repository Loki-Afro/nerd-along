import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceLoader } from './helpers/load-source.mjs';
import { article, hint, storageFixture } from './helpers/fixtures.mjs';

function fixture(t) {
  const { storage, clock } = storageFixture(t);
  storage.saveSettings({ ...storage.readSettings(), cooldownMinutes: 0 });
  const f = {
    storage, clock, allowed: true, scans: 0, notifications: [], presented: [], permission: true,
    permissionRequests: 0, state: null, installed: [], candidates: [article()], played: [],
    narrationCalls: 0, fullText: 'A complete downloaded article.',
    narrate: async () => 'An interesting supported fact.',
    afterPresented: () => {},
  };
  const notifications = {
    AndroidImportance: { DEFAULT: 3 },
    setNotificationHandler: handler => { f.handler = handler; },
    registerTaskAsync: async () => {},
    setNotificationChannelAsync: async () => {}, setNotificationCategoryAsync: async () => {},
    getPermissionsAsync: async () => ({ granted: f.permission, canAskAgain: true }),
    requestPermissionsAsync: async () => { f.permissionRequests++; return { granted: f.permission }; },
    getPresentedNotificationsAsync: async () => { f.afterPresented(); return f.presented; },
    scheduleNotificationAsync: async value => { f.notifications.push(value); },
    dismissNotificationAsync: async () => {},
  };
  f.api = sourceLoader({
    'react-native': { AppState: { currentState: 'active' }, Platform: { OS: 'android' } },
    'expo-location': { Accuracy: { Balanced: 3 } },
    'expo-notifications': notifications,
    'expo-secure-store': { getItemAsync: async () => null },
    'expo-task-manager': { defineTask() {} },
    './storage': storage,
    './activity': { activityAllowsDiscovery: () => f.allowed },
    './regions': { stateFor: () => f.state },
    './statePacks': {
      installedStatePacks: () => f.installed,
      nearbyPackArticles: () => { f.scans++; return f.candidates; },
      readPackText: async () => f.fullText,
    },
    './sources': { narrate: async (...args) => { f.narrationCalls++; return f.narrate(...args); } },
    './playback': { playHint: async item => { f.played.push(item); }, stopHint: async () => {} },
  }, { Date: { now: () => clock.now } })('src/discovery.ts');
  f.discover = () => f.api.discover(article().point, true);
  return f;
}

test('a blocked activity prevents selection, history changes and notification delivery', async t => {
  const f = fixture(t);
  f.allowed = false;
  await f.discover();
  assert.equal(f.scans, 0);
  assert.deepEqual(f.storage.readHints(), []);
  assert.deepEqual(f.notifications, []);
  assert.equal(f.storage.readStatus(), 'Waiting for an allowed activity');
});

test('an activity change while discovery is awaiting results prevents recording', async t => {
  const f = fixture(t);
  f.afterPresented = () => { f.allowed = false; };
  await f.discover();
  assert.equal(f.scans, 1);
  assert.deepEqual(f.storage.readHints(), []);
  assert.deepEqual(f.notifications, []);
});

test('an allowed activity delivers the downloaded article and leaves it unread', async t => {
  const f = fixture(t);
  await f.discover();
  assert.equal(f.notifications.length, 1);
  assert.equal(f.notifications[0].identifier, 'hint-en:1');
  assert.equal(f.storage.readHint('en:1').readAt, null);
  assert.equal(f.storage.readHint('en:1').origin, 'offline');
});

test('snooze prevents selection and delivery until its configured expiry', async t => {
  const f = fixture(t);
  f.storage.snoozeNotifications('tap');
  await f.discover();
  assert.equal(f.scans, 0);
  assert.equal(f.notifications.length, 0);
  f.clock.now = f.storage.readSnoozeUntil() + 1;
  await f.discover();
  assert.equal(f.notifications.length, 1);
});

test('a notification still on screen suppresses duplicate delivery', async t => {
  const f = fixture(t);
  f.presented = [{ request: { content: { data: { hintId: 'en:1' } } } }];
  await f.discover();
  assert.equal(f.notifications.length, 0);
  assert.deepEqual(f.storage.readHints(), []);
});

test('a swiped unread notification is eligible again with exactly the saved narration', async t => {
  const f = fixture(t);
  const saved = hint('en:1', { timestamp: f.clock.now - 1_000 });
  f.storage.recordHint(saved, 'walk', 0);
  await f.discover();
  assert.equal(f.notifications[0].content.body, saved.text);
  assert.equal(f.storage.readHints().length, 1);
  assert.equal(f.storage.readHint(saved.id).readAt, null);
  assert.equal(f.narrationCalls, 0);
});

test('AI is not contacted when narration is disabled, regardless of saved interests', async t => {
  const f = fixture(t);
  const settings = f.storage.readSettings();
  settings.narration.interests = ['railways'];
  f.storage.saveSettings(settings);
  await f.discover();
  assert.equal(f.narrationCalls, 0);
  assert.equal(f.storage.readHint('en:1').text, article().extract);
});

test('a failing AI provider falls back to the downloaded introduction', async t => {
  const f = fixture(t);
  const settings = f.storage.readSettings();
  settings.narration = { ...settings.narration, enabled: true, articleTextConsent: true, endpoint: 'https://example.org/chat', model: 'test' };
  f.storage.saveSettings(settings);
  f.narrate = async () => { throw new Error('offline'); };
  await f.discover();
  assert.equal(f.narrationCalls, 1);
  assert.equal(f.storage.readHint('en:1').narrated, false);
  assert.equal(f.notifications[0].content.body, article().extract);
});

test('pausing or switching to a blocked activity during AI narration discards the result', async t => {
  for (const change of ['pause', 'activity']) {
    const f = fixture(t);
    const settings = f.storage.readSettings();
    settings.narration = { ...settings.narration, enabled: true, articleTextConsent: true,
      endpoint: 'https://example.org/chat', model: 'test' };
    f.storage.saveSettings(settings);
    f.narrate = async () => {
      if (change === 'pause') f.storage.saveSession(null);
      else f.allowed = false;
      return 'A late result.';
    };
    await f.discover();
    assert.equal(f.narrationCalls, 1);
    assert.deepEqual(f.storage.readHints(), []);
    assert.deepEqual(f.notifications, []);
  }
});

test('history-only mode saves an unread hint without speech or notifications', async t => {
  const f = fixture(t);
  f.storage.saveSettings({ ...f.storage.readSettings(), alerts: 'quiet' });
  await f.discover();
  assert.equal(f.storage.readHints().length, 1);
  assert.deepEqual(f.notifications, []);
  assert.deepEqual(f.played, []);
});

test('missing state packs produce one download notification until the pack is installed', async t => {
  const f = fixture(t);
  f.state = { code: 'DE-ST', name: 'Saxony-Anhalt' };
  await f.api.suggestPackDownload(article().point);
  await f.api.suggestPackDownload(article().point);
  assert.equal(f.notifications.length, 1);
  assert.equal(f.notifications[0].content.data.kind, 'download-state');
  f.installed = [{ state: 'DE-ST', language: 'en' }];
  await f.api.suggestPackDownload(article().point);
  assert.equal(f.storage.readDownloadPrompt(), null);
});

test('activity and snooze also suppress missing-pack notifications', async t => {
  const f = fixture(t);
  f.state = { code: 'DE-ST', name: 'Saxony-Anhalt' };
  f.allowed = false;
  await f.api.suggestPackDownload(article().point);
  f.allowed = true;
  f.storage.snoozeNotifications('tap');
  await f.api.suggestPackDownload(article().point);
  assert.deepEqual(f.notifications, []);
});

test('foreground notification visibility rechecks the activity at delivery time', async t => {
  const f = fixture(t);
  f.allowed = false;
  assert.equal((await f.handler.handleNotification()).shouldShowBanner, false);
  f.allowed = true;
  assert.equal((await f.handler.handleNotification()).shouldShowBanner, true);
  f.storage.snoozeNotifications('tap');
  assert.equal((await f.handler.handleNotification()).shouldShowBanner, false);
});
