import { PermissionsAndroid, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import type { ActivityKind } from './model';
import { readSettings, saveSettings } from './storage';

export type ActivityStatus = { activity: ActivityKind; enabled: boolean; supported: boolean; permission: boolean };
type ActivityModule = {
  addListener(event: 'onActivityChanged', listener: (status: ActivityStatus) => void): { remove(): void };
  getStatus(): ActivityStatus;
  start(): Promise<void>;
  stop(): Promise<void>;
};

const native = Platform.OS === 'android' ? requireOptionalNativeModule<ActivityModule>('NerdActivity') : null;
const unavailable: ActivityStatus = { activity: 'unknown', enabled: false, supported: false, permission: false };
let changing = false;
let nativeQueue = Promise.resolve();

function runNative(operation: () => Promise<void>) {
  const next = nativeQueue.catch(() => undefined).then(operation);
  nativeQueue = next;
  return next;
}

export function activityStatus() { return native?.getStatus() ?? unavailable; }

export function observeActivity(listener: (status: ActivityStatus) => void) {
  return native?.addListener('onActivityChanged', listener);
}

export async function enableActivityDetection() {
  changing = true;
  try {
    if (!native || !native.getStatus().supported) throw new Error('Activity detection requires available Google Play services.');
    if (Number(Platform.Version) >= 29) {
      const permission = PermissionsAndroid.PERMISSIONS.ACTIVITY_RECOGNITION;
      if (!await PermissionsAndroid.check(permission)) {
        const result = await PermissionsAndroid.request(permission);
        if (result !== PermissionsAndroid.RESULTS.GRANTED) return false;
      }
    }
    await runNative(() => native.start());
    return true;
  } finally { changing = false; }
}

export async function disableActivityDetection() {
  changing = true;
  try { if (native) await runNative(() => native.stop()); }
  finally { changing = false; }
}

export async function syncActivityDetection() {
  if (!native || changing) return;
  await runNative(async () => {
    if (changing) return;
    const settings = readSettings();
    if (!settings.activity.enabled) {
      if (native.getStatus().enabled) await native.stop();
      return;
    }
    if (!native.getStatus().permission) {
      saveSettings({ ...settings, activity: { ...settings.activity, enabled: false } });
      await native.stop();
      return;
    }
    await native.start();
  });
}

export function activityAllowsDiscovery() {
  const settings = readSettings();
  if (!settings.activity.enabled || Platform.OS !== 'android') return true;
  const status = activityStatus();
  const activity = status.enabled ? status.activity : 'unknown';
  return settings.activity.allowed[activity] ?? settings.activity.allowed.unknown;
}
