import { DatabaseSync } from 'node:sqlite';
import { sourceLoader } from './load-source.mjs';

export function article(id = 'en:1', overrides = {}) {
  return {
    id, title: `Place ${id}`, extract: `A historical fact about ${id}.`,
    language: id.split(':')[0], url: `https://en.wikipedia.org/?curid=${id.split(':')[1]}`,
    point: { latitude: 51.68, longitude: 11.55 }, ...overrides,
  };
}

export function hint(id = 'en:1', overrides = {}) {
  return {
    id, article: article(id), text: `Saved narration about ${id}.`, narrated: true,
    origin: 'offline', timestamp: 1_000, distance: 0, ...overrides,
  };
}

export function storageFixture(t, { legacy = [], now = 1_700_000_000_000 } = {}) {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  if (legacy.length) {
    database.exec(`CREATE TABLE hints (id TEXT PRIMARY KEY, article_id TEXT UNIQUE NOT NULL,
      fact TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, data TEXT NOT NULL)`);
    for (const item of legacy) {
      database.prepare('INSERT INTO hints VALUES (?, ?, ?, ?, ?)')
        .run(item.id, item.article.id, item.id, item.timestamp, JSON.stringify(item));
    }
  }
  const clock = { now };
  const load = sourceLoader({
    'expo-sqlite': {
      openDatabaseSync: () => ({
        execSync: sql => database.exec(sql), closeSync() {},
        getAllSync: (sql, ...args) => database.prepare(sql).all(...args),
        getFirstSync: (sql, ...args) => database.prepare(sql).get(...args),
        runSync: (sql, ...args) => database.prepare(sql).run(...args),
      }),
    },
  }, { Date: { now: () => clock.now } });
  const storage = load('src/storage.ts');
  storage.saveSession({ id: 'walk', background: false });
  return { storage, database, clock };
}
