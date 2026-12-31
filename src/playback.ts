import { Platform } from 'react-native';
import * as Speech from 'expo-speech';
import * as Notifications from 'expo-notifications';
import type { Hint } from './model';
import { markHintRead } from './storage';

type Playback = { hintId: string; phase: 'starting' | 'playing' };
type Request = { timer: ReturnType<typeof setTimeout>; ready: () => void };

const listeners = new Set<() => void>();
let playback: Playback | null = null;
let current: Request | null = null;

export function subscribeToPlayback(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getPlayback() { return playback; }

function setPlayback(value: Playback | null) {
  playback = value;
  for (const listener of listeners) listener();
}

function clearPlayback() {
  if (current) {
    clearTimeout(current.timer);
    current.ready();
  }
  current = null;
  setPlayback(null);
}

export async function stopHint() {
  clearPlayback();
  await Speech.stop();
}

export async function playHint(hint: Hint, onError?: (error: Error) => void) {
  if (current) {
    clearTimeout(current.timer);
    current.ready();
  }
  const language = hint.article.language;
  const locale = language === 'de' ? 'de-DE' : 'en-US';
  const languageName = language === 'de' ? 'German' : 'English';
  const voiceHelp = 'Check your phone’s text-to-speech settings and download the voice data.';
  const finish = () => { if (current === request) clearPlayback(); };
  const fail = (message: string) => {
    if (current !== request) return;
    void stopHint().catch(() => undefined);
    onError?.(new Error(message));
  };
  const unavailable = () => fail(`Your phone’s ${languageName} speech couldn't start. ${voiceHelp}`);
  let markReady!: () => void;
  const ready = new Promise<void>(resolve => { markReady = resolve; });
  const request: Request = { timer: setTimeout(unavailable, 8_000), ready: markReady };
  current = request;
  setPlayback({ hintId: hint.id, phase: 'starting' });

  void (async () => {
    await Speech.stop();
    if (current !== request) return;
    const voices = (await Speech.getAvailableVoicesAsync())
      .filter(voice => voice.language.toLowerCase().split(/[-_]/)[0] === language);
    if (current !== request) return;
    // Google Speech Services exposes its downloadable voices with a "-local" suffix.
    const localVoices = Platform.OS === 'android' ? voices.filter(voice => voice.identifier.endsWith('-local')) : [];
    const candidates = localVoices.length ? localVoices : voices;
    const voice = candidates.find(item => item.language === locale) ?? candidates[0];
    if (!voice) {
      fail(`Your phone has no ${languageName} text-to-speech voice. ${voiceHelp}`);
      return;
    }

    Speech.speak(hint.text, {
      language: Platform.OS === 'android' ? language : locale,
      voice: voice.identifier,
      rate: 0.94,
      useApplicationAudioSession: false,
      onStart: () => {
        if (current !== request) return;
        clearTimeout(request.timer);
        setPlayback({ hintId: hint.id, phase: 'playing' });
        request.ready();
      },
      onDone: () => {
        if (current !== request) return;
        try {
          markHintRead(hint);
          void Notifications.dismissNotificationAsync(`hint-${hint.id}`).catch(() => undefined);
        } finally { finish(); }
      },
      onStopped: finish,
      onError: unavailable,
    });
  })().catch(unavailable);
  await ready;
}
