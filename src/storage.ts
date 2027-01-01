import { addDatabaseChangeListener, openDatabaseSync, SQLiteDatabase } from 'expo-sqlite';
import { ACTIVITY_KINDS, Article, cleanWikipediaIntro, DEFAULT_SETTINGS, excerpt, factKey, Hint, Point, Settings } from './model';
import type { StatePack } from './statePacks';

type Session = { id: string; background: boolean };
type Scan = { point: Point; at: number };

let database: SQLiteDatabase | undefined;

function db() {
  if (database) return database;
  const connection = openDatabaseSync('place-companion.db', { enableChangeListener: true });
  connection.execSync(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS hints (
      id TEXT PRIMARY KEY,
      article_id TEXT NOT NULL UNIQUE,
      fact TEXT NOT NULL UNIQUE,
      created INTEGER NOT NULL,
      data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS hints_created ON hints(created DESC);
  `);
  connection.execSync('BEGIN IMMEDIATE');
  try {
    const columns = connection.getAllSync<{ name: string }>('PRAGMA table_info(hints)');
    if (!columns.some(column => column.name === 'read_at')) {
      connection.execSync('ALTER TABLE hints ADD COLUMN read_at INTEGER; UPDATE hints SET read_at = created;');
    }
    connection.execSync('COMMIT');
  } catch (error) {
    connection.execSync('ROLLBACK');
    connection.closeSync();
    throw error;
  }
  database = connection;
  return connection;
}

function readState<T>(key: string) {
  const row = db().getFirstSync<{ value: string }>('SELECT value FROM state WHERE key = ?', key);
  return row ? JSON.parse(row.value) as T : null;
}

function writeState(key: string, value: unknown) {
  db().runSync('INSERT OR REPLACE INTO state (key, value) VALUES (?, ?)', key, JSON.stringify(value));
}

export function readSettings() {
  const saved = readState<Partial<Omit<Settings, 'narration'>> & {
    narration?: Partial<Settings['narration']>; interests?: string[];
  }>('settings');
  const narration = { ...DEFAULT_SETTINGS.narration, ...saved?.narration };
  const radius = saved?.discoveryRadius;
  const activity = {
    enabled: saved?.activity?.enabled === true,
    allowed: { ...DEFAULT_SETTINGS.activity.allowed },
  };
  for (const kind of ACTIVITY_KINDS) {
    const value = saved?.activity?.allowed?.[kind];
    if (typeof value === 'boolean') activity.allowed[kind] = value;
  }
  if (!narration.articleTextConsent) narration.enabled = false;
  narration.interests = saved?.narration?.interests ?? saved?.interests ?? [];
  return {
    alerts: saved?.alerts ?? DEFAULT_SETTINGS.alerts,
    cooldownMinutes: saved?.cooldownMinutes ?? DEFAULT_SETTINGS.cooldownMinutes,
    snoozeMinutes: [15, 30, 60].includes(saved?.snoozeMinutes ?? 0)
      ? saved!.snoozeMinutes! : DEFAULT_SETTINGS.snoozeMinutes,
    discoveryRadius: typeof radius === 'number' && Number.isFinite(radius) && radius > 0
      ? radius : DEFAULT_SETTINGS.discoveryRadius,
    language: saved?.language ?? DEFAULT_SETTINGS.language,
    activity,
    narration,
  };
}

export function saveSettings(settings: Settings) { writeState('settings', settings); }
export function readSession() { return readState<Session>('session'); }
export function saveSession(session: Session | null) {
  writeState('session', session);
}
export function readOutingMode() { return readState<boolean>('outingMode'); }
export function saveOutingMode(background: boolean) { writeState('outingMode', background); }
export function readScan() { return readState<Scan>('scan'); }
export function saveScan(scan: Scan | null) { writeState('scan', scan); }
export function readStatus() { return readState<string>('status'); }
export function saveStatus(status: string) { writeState('status', status); }
export function readDownloadPrompt() { return readState<string>('downloadPrompt'); }
export function saveDownloadPrompt(key: string | null) { writeState('downloadPrompt', key); }
export function readSnoozeUntil() { return readState<number>('snoozeUntil') ?? 0; }
export function snoozeNotifications(responseId: string) {
  const connection = db();
  connection.execSync('BEGIN IMMEDIATE');
  try {
    if (readState<string>('lastSnoozeResponse') !== responseId) {
      writeState('lastSnoozeResponse', responseId);
      writeState('snoozeUntil', Date.now() + readSettings().snoozeMinutes * 60_000);
    }
    connection.execSync('COMMIT');
  } catch (error) {
    connection.execSync('ROLLBACK');
    throw error;
  }
}
export function endSnooze() { writeState('snoozeUntil', 0); }

export function readStatePackPromptDismissed() { return readState<boolean>('statePackPromptDismissed') ?? false; }
export function dismissStatePackPrompt() { writeState('statePackPromptDismissed', true); }
export function readStatePacks() { return readState<StatePack[]>('statePacks') ?? []; }
export function saveStatePack(pack: StatePack) {
  writeState('statePacks', [...readStatePacks().filter(item => item.state !== pack.state || item.language !== pack.language), pack]);
  if (readDownloadPrompt() === `${pack.state}:${pack.language}`) saveDownloadPrompt(null);
}
export function deleteStatePack(pack: StatePack) {
  writeState('statePacks', readStatePacks().filter(item => item.state !== pack.state || item.language !== pack.language));
}

function decodeHint({ data, read_at }: { data: string; read_at: number | null }): Hint {
  const hint = JSON.parse(data) as Hint;
  hint.readAt = read_at;
  hint.article.extract = cleanWikipediaIntro(hint.article.extract);
  if (!hint.narrated) {
    const text = cleanWikipediaIntro(hint.text);
    if (text !== hint.text) hint.text = excerpt(hint.article.extract) || text;
  }
  return hint;
}

export function readHints() {
  return db().getAllSync<{ data: string; read_at: number | null }>('SELECT data, read_at FROM hints ORDER BY created DESC LIMIT 100')
    .map(decodeHint);
}

export function readHint(id: string) {
  const row = db().getFirstSync<{ data: string; read_at: number | null }>('SELECT data, read_at FROM hints WHERE id = ?', id);
  return row ? decodeHint(row) : null;
}

export function readSeenArticleIds(language: Article['language']) {
  const rows = db().getAllSync<{ article_id: string }>(
    'SELECT article_id FROM hints WHERE read_at IS NOT NULL AND article_id >= ? AND article_id < ?', `${language}:`, `${language};`,
  );
  return new Set(rows.map(row => row.article_id));
}

export function onDiscoveryChange(listener: () => void) {
  return addDatabaseChangeListener(event => {
    if (event.databaseName === 'main' && (event.tableName === 'hints' || event.tableName === 'state')) listener();
  });
}

export function lastHintTime() {
  return db().getFirstSync<{ last: number | null }>('SELECT MAX(created) AS last FROM hints')?.last ?? 0;
}

export function readSeen(candidates: string[]) {
  if (!candidates.length) return [];
  return db().getAllSync<{ article_id: string; fact: string }>(
    `SELECT article_id, fact FROM hints WHERE read_at IS NOT NULL AND article_id IN (${candidates.map(() => '?').join(',')})`,
    ...candidates,
  );
}

export function readSeenFacts(facts: string[]) {
  if (!facts.length) return [];
  return db().getAllSync<{ fact: string }>(
    `SELECT fact FROM hints WHERE read_at IS NOT NULL AND fact IN (${facts.map(() => '?').join(',')})`, ...facts,
  ).map(row => row.fact);
}

export function recordHint(hint: Hint, sessionId: string, cooldown: number) {
  const result = db().runSync(`
    INSERT OR IGNORE INTO hints (id, article_id, fact, created, data, read_at)
    SELECT ?, ?, ?, ?, ?, NULL
    WHERE json_extract((SELECT value FROM state WHERE key = 'session'), '$.id') = ?
      AND NOT EXISTS (SELECT 1 FROM hints WHERE created > ?)
    ON CONFLICT(article_id) DO UPDATE SET created = excluded.created, data = excluded.data
      WHERE hints.read_at IS NULL
  `, hint.id, hint.article.id, factKey(hint.article), hint.timestamp, JSON.stringify(hint), sessionId,
  hint.timestamp - cooldown);
  return result.changes > 0;
}

export function markHintRead(hint: Hint) {
  if (hint.origin === 'demo') return;
  const now = Date.now();
  db().runSync(`
    INSERT OR IGNORE INTO hints (id, article_id, fact, created, data, read_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(article_id) DO UPDATE SET read_at = COALESCE(hints.read_at, excluded.read_at)
  `, hint.id, hint.article.id, factKey(hint.article), hint.timestamp, JSON.stringify(hint), now);
}
