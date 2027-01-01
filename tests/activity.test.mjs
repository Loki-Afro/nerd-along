import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceLoader } from './helpers/load-source.mjs';

function fixture({ platform = 'android', version = 35, present = true } = {}) {
  const loadModel = sourceLoader();
  let settings = structuredClone(loadModel('src/model.ts').DEFAULT_SETTINGS);
  const status = { activity: 'unknown', permission: false, supported: true, enabled: false };
  const calls = { requests: 0, starts: 0, stops: 0, answer: 'denied' };
  const native = {
    getStatus: () => ({ ...status }),
    start: async () => { calls.starts++; status.enabled = true; },
    stop: async () => { calls.stops++; status.enabled = false; },
    addListener: () => ({ remove() {} }),
  };
  const load = sourceLoader({
    'react-native': {
      Platform: { OS: platform, Version: version },
      PermissionsAndroid: {
        PERMISSIONS: { ACTIVITY_RECOGNITION: 'physical' }, RESULTS: { GRANTED: 'granted' },
        check: async () => status.permission,
        request: async () => {
          calls.requests++;
          if (calls.answer === 'granted') status.permission = true;
          return calls.answer;
        },
      },
    },
    expo: { requireOptionalNativeModule: () => present ? native : null },
    './storage': { readSettings: () => settings, saveSettings: value => { settings = value; } },
  });
  return { api: load('src/activity.ts'), status, calls, native, get settings() { return settings; } };
}

test('startup and resume never request physical activity permission', async () => {
  const f = fixture();
  await f.api.syncActivityDetection();
  f.settings.activity.enabled = true;
  await f.api.syncActivityDetection();
  assert.equal(f.calls.requests, 0);
  assert.equal(f.calls.starts, 0);
  assert.equal(f.settings.activity.enabled, false);
});

test('explicit enable asks permission; denial never registers detection', async () => {
  const f = fixture();
  assert.equal(await f.api.enableActivityDetection(), false);
  assert.equal(f.calls.requests, 1);
  assert.equal(f.calls.starts, 0);
  assert.equal(f.status.enabled, false);
});

test('granted permission is reused without another prompt', async () => {
  const f = fixture();
  f.calls.answer = 'granted';
  assert.equal(await f.api.enableActivityDetection(), true);
  await f.api.disableActivityDetection();
  assert.equal(await f.api.enableActivityDetection(), true);
  assert.equal(f.calls.requests, 1);
  assert.equal(f.calls.starts, 2);
  assert.equal(f.calls.stops, 1);
});

for (const kind of ['stationary', 'walking', 'running', 'cycling', 'vehicle', 'unknown']) {
  test(`${kind} follows its own discovery preference`, () => {
    const f = fixture();
    f.settings.activity.enabled = true;
    f.status.enabled = true;
    f.status.activity = kind;
    f.settings.activity.allowed[kind] = false;
    assert.equal(f.api.activityAllowsDiscovery(), false);
    f.settings.activity.allowed[kind] = true;
    assert.equal(f.api.activityAllowsDiscovery(), true);
  });
}

test('unavailable recognition uses the Unknown preference', () => {
  const f = fixture({ present: false });
  f.settings.activity.enabled = true;
  f.settings.activity.allowed.unknown = false;
  assert.equal(f.api.activityAllowsDiscovery(), false);
  f.settings.activity.allowed.unknown = true;
  assert.equal(f.api.activityAllowsDiscovery(), true);
});

test('disabled detection and iOS do not restrict discoveries', () => {
  for (const platform of ['android', 'ios']) {
    const f = fixture({ platform });
    f.status.activity = 'cycling';
    f.status.enabled = true;
    f.settings.activity.enabled = platform === 'ios';
    assert.equal(f.api.activityAllowsDiscovery(), true);
  }
});

test('unavailable Google Play services does not prompt for permission', async () => {
  const f = fixture();
  f.status.supported = false;
  await assert.rejects(f.api.enableActivityDetection(), /Google Play services/);
  assert.equal(f.calls.requests, 0);
});

test('revoked permission disables the saved opt-in and stops monitoring', async () => {
  const f = fixture();
  f.settings.activity.enabled = true;
  f.status.enabled = true;
  await f.api.syncActivityDetection();
  assert.equal(f.settings.activity.enabled, false);
  assert.equal(f.calls.stops, 1);
  assert.equal(f.calls.requests, 0);
});

test('resuming with an opted-in setting restores registration without prompting', async () => {
  const f = fixture();
  f.settings.activity.enabled = true;
  f.status.permission = true;
  await f.api.syncActivityDetection();
  assert.equal(f.calls.starts, 1);
  assert.equal(f.calls.requests, 0);
});

test('app resume during activation cannot stop the pending registration', async () => {
  const f = fixture();
  f.status.permission = true;
  let release;
  f.native.start = () => {
    f.calls.starts++;
    f.status.enabled = true;
    return new Promise(resolve => { release = resolve; });
  };
  const enabling = f.api.enableActivityDetection();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof release, 'function');
  await f.api.syncActivityDetection();
  assert.equal(f.calls.stops, 0);
  release();
  assert.equal(await enabling, true);
});

test('registration failure does not poison subsequent operations', async () => {
  const f = fixture();
  f.status.permission = true;
  const start = f.native.start;
  f.native.start = async () => { throw new Error('registration failed'); };
  await assert.rejects(f.api.enableActivityDetection(), /registration failed/);
  f.native.start = start;
  assert.equal(await f.api.enableActivityDetection(), true);
});
