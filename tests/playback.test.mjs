import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceLoader } from './helpers/load-source.mjs';
import { hint, storageFixture } from './helpers/fixtures.mjs';

function fixture(t, voices = [{ language: 'en-US', identifier: 'english-local' }]) {
  const { storage } = storageFixture(t);
  const utterances = [];
  const dismissed = [];
  const timers = new Map();
  let timerId = 0;
  const playback = sourceLoader({
    'react-native': { Platform: { OS: 'android' } }, './storage': storage,
    'expo-speech': {
      stop: async () => {}, getAvailableVoicesAsync: async () => voices,
      speak: (text, options) => { utterances.push({ text, options }); },
    },
    'expo-notifications': { dismissNotificationAsync: async id => { dismissed.push(id); } },
  }, {
    setTimeout: fn => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: id => { timers.delete(id); },
  })('src/playback.ts');
  t.after(() => playback.stopHint());
  return { storage, playback, utterances, dismissed, timers };
}

async function begin(f, item = hint()) {
  f.storage.recordHint(item, 'walk', 0);
  const ready = f.playback.playHint(item);
  await new Promise(resolve => setImmediate(resolve));
  const utterance = f.utterances.at(-1);
  assert.ok(utterance, 'The speech engine should receive the hint');
  utterance.options.onStart();
  await ready;
  return utterance.options;
}

test('completed device speech marks an article read without AI and dismisses its notification', async t => {
  const f = fixture(t);
  const item = hint('en:1', { narrated: false });
  const callbacks = await begin(f, item);
  assert.equal(f.storage.readHint(item.id).readAt, null);
  assert.equal(f.playback.getPlayback().phase, 'playing');
  callbacks.onDone();
  assert.ok(f.storage.readHint(item.id).readAt);
  assert.deepEqual(f.dismissed, [`hint-${item.id}`]);
  assert.equal(f.playback.getPlayback(), null);
});

for (const outcome of ['stop', 'interruption', 'error']) {
  test(`${outcome} leaves the article unread`, async t => {
    const f = fixture(t);
    const callbacks = await begin(f);
    if (outcome === 'stop') { await f.playback.stopHint(); callbacks.onDone(); }
    else if (outcome === 'interruption') callbacks.onStopped();
    else callbacks.onError(new Error('engine error'));
    assert.equal(f.storage.readHint('en:1').readAt, null);
    assert.equal(f.playback.getPlayback(), null);
  });
}

test('completion from a replaced utterance cannot mark its article read', async t => {
  const f = fixture(t);
  const old = await begin(f);
  const next = await begin(f, hint('en:2', { timestamp: 2_000 }));
  old.onDone();
  assert.equal(f.storage.readHint('en:1').readAt, null);
  assert.equal(f.playback.getPlayback().hintId, 'en:2');
  next.onDone();
  assert.ok(f.storage.readHint('en:2').readAt);
});

test('Android playback selects a downloaded voice in the article language', async t => {
  const f = fixture(t, [{ language: 'de-DE', identifier: 'german-network' },
    { language: 'en-US', identifier: 'english-local' }, { language: 'de-DE', identifier: 'german-local' }]);
  const options = await begin(f, hint('de:1'));
  assert.equal(options.language, 'de');
  assert.equal(options.voice, 'german-local');
});

test('a missing voice reports an error and leaves the article unread', async t => {
  const f = fixture(t, []);
  const item = hint();
  f.storage.recordHint(item, 'walk', 0);
  let error;
  await f.playback.playHint(item, value => { error = value; });
  assert.match(error.message, /no English text-to-speech voice/);
  assert.equal(f.storage.readHint(item.id).readAt, null);
  assert.equal(f.playback.getPlayback(), null);
});

test('a speech engine that never starts times out without marking the hint read', async t => {
  const f = fixture(t);
  let error;
  const ready = f.playback.playHint(hint(), value => { error = value; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.timers.size, 1);
  [...f.timers.values()][0]();
  await ready;
  assert.match(error.message, /speech couldn't start/);
  assert.equal(f.playback.getPlayback(), null);
  assert.equal(f.dismissed.length, 0);
});
