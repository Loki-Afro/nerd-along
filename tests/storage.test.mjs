import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hint, storageFixture } from './helpers/fixtures.mjs';

test('legacy history migrates to read while newly delivered hints remain unread', t => {
  const old = hint('en:old');
  const { storage } = storageFixture(t, { legacy: [old] });
  assert.equal(storage.readHint(old.id).readAt, old.timestamp);
  const fresh = hint('en:fresh', { timestamp: 2_000 });
  assert.equal(storage.recordHint(fresh, 'walk', 0), true);
  assert.equal(storage.readHint(fresh.id).readAt, null);
  assert.deepEqual([...storage.readSeenArticleIds('en')], [old.id]);
});

test('unread articles can reappear with their saved text and one history row', t => {
  const { storage } = storageFixture(t);
  const first = hint();
  assert.equal(storage.recordHint(first, 'walk', 0), true);
  const saved = storage.readHint(first.id);
  assert.equal(storage.recordHint({ ...saved, timestamp: 2_000 }, 'walk', 0), true);
  assert.equal(storage.readHint(first.id).text, first.text);
  assert.equal(storage.readHints().length, 1);
  assert.deepEqual(storage.readSeen([first.id]), []);
});

test('opening an article marks it seen and prevents rediscovery of it or the same fact', t => {
  const { storage, clock } = storageFixture(t);
  const first = hint();
  storage.markHintRead(first);
  assert.equal(storage.readHint(first.id).readAt, clock.now);
  assert.equal(storage.recordHint({ ...first, timestamp: 2_000 }, 'walk', 0), false);
  const duplicate = hint('en:2', { article: { ...first.article, id: 'en:2' }, timestamp: 2_000 });
  assert.equal(storage.recordHint(duplicate, 'walk', 0), false);
  clock.now++;
  storage.markHintRead(first);
  assert.equal(storage.readHint(first.id).readAt, clock.now - 1);
});

test('seen map history includes all read articles in the requested language', t => {
  const { storage } = storageFixture(t);
  for (let id = 1; id <= 130; id++) storage.markHintRead(hint(`en:${id}`));
  storage.markHintRead(hint('de:1'));
  storage.recordHint(hint('en:unread'), 'walk', 0);
  assert.equal(storage.readHints().length, 100);
  assert.equal(storage.readSeenArticleIds('en').size, 130);
  assert.deepEqual([...storage.readSeenArticleIds('de')], ['de:1']);
});

test('paused or replaced sessions and cooldown reject delivery without recording history', t => {
  const { storage } = storageFixture(t);
  assert.equal(storage.recordHint(hint(), 'wrong-session', 0), false);
  assert.equal(storage.recordHint(hint(), 'walk', 300_000), true);
  assert.equal(storage.recordHint(hint('en:2', { timestamp: 2_000 }), 'walk', 300_000), false);
  storage.saveSession(null);
  assert.equal(storage.recordHint(hint('en:3', { timestamp: 400_000 }), 'walk', 0), false);
  assert.equal(storage.readHints().length, 1);
});

test('snooze uses its configured interval, persists, and ignores duplicate action responses', t => {
  const { storage, clock, database } = storageFixture(t);
  storage.saveSettings({ ...storage.readSettings(), snoozeMinutes: 30 });
  storage.snoozeNotifications('tap-1');
  const until = clock.now + 30 * 60_000;
  assert.equal(storage.readSnoozeUntil(), until);
  assert.equal(JSON.parse(database.prepare("SELECT value FROM state WHERE key = 'snoozeUntil'").get().value), until);
  clock.now += 60_000;
  storage.snoozeNotifications('tap-1');
  assert.equal(storage.readSnoozeUntil(), until);
  storage.snoozeNotifications('tap-2');
  assert.equal(storage.readSnoozeUntil(), clock.now + 30 * 60_000);
  storage.endSnooze();
  assert.equal(storage.readSnoozeUntil(), 0);
});

test('older settings receive safe activity defaults and preserve narration interests', t => {
  const { storage, database } = storageFixture(t);
  database.prepare('INSERT OR REPLACE INTO state VALUES (?, ?)').run('settings', JSON.stringify({
    interests: ['railways'], discoveryRadius: -100, snoozeMinutes: 2, narration: { enabled: true },
  }));
  const settings = storage.readSettings();
  assert.equal(settings.discoveryRadius, 500);
  assert.equal(settings.snoozeMinutes, 15);
  assert.equal(settings.activity.enabled, false);
  assert.deepEqual(settings.activity.allowed,
    { stationary: true, walking: true, running: false, cycling: false, vehicle: false, unknown: true });
  assert.equal(settings.narration.enabled, false);
  assert.deepEqual(settings.narration.interests, ['railways']);
  settings.activity.allowed.walking = false;
  assert.equal(storage.readSettings().activity.allowed.walking, true);
});

test('only boolean saved activity preferences override the defaults', t => {
  const { storage, database } = storageFixture(t);
  database.prepare('INSERT OR REPLACE INTO state VALUES (?, ?)').run('settings', JSON.stringify({
    activity: { enabled: 'yes', allowed: { walking: false, cycling: true, unknown: 'false' } },
  }));
  const { activity } = storage.readSettings();
  assert.equal(activity.enabled, false);
  assert.equal(activity.allowed.walking, false);
  assert.equal(activity.allowed.cycling, true);
  assert.equal(activity.allowed.unknown, true);
});

test('saving a downloaded state clears its missing-pack prompt', t => {
  const { storage } = storageFixture(t);
  storage.saveDownloadPrompt('DE-ST:de');
  storage.saveStatePack({ state: 'DE-ST', language: 'de', version: '20270101', file: 'pack.sqlite' });
  assert.equal(storage.readDownloadPrompt(), null);
});

test('old coordinate artifacts are cleaned when reading saved non-AI hints', t => {
  const { storage } = storageFixture(t);
  const item = hint('de:1', { narrated: false, text: 'i16i16i18 A local station.' });
  item.article.extract = item.text;
  storage.recordHint(item, 'walk', 0);
  assert.equal(storage.readHint(item.id).text, 'A local station.');
  assert.equal(storage.readHint(item.id).article.extract, 'A local station.');
});
