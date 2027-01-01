import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { sourceLoader } from './helpers/load-source.mjs';
import { article } from './helpers/fixtures.mjs';

function fixture(t, rows = []) {
  const databases = new Map();
  const installed = [];
  for (const language of ['en', 'de']) {
    const pack = { state: 'DE-ST', language, version: '20270101', format: 2, file: `DE-ST-${language}-20270101-full.sqlite` };
    installed.push(pack);
    const database = new DatabaseSync(':memory:');
    t.after(() => database.close());
    database.exec(`CREATE TABLE articles (page_id INTEGER PRIMARY KEY, title TEXT, lead TEXT, lat REAL, lon REAL);
      CREATE TABLE article_text (page_id INTEGER PRIMARY KEY, body TEXT); BEGIN`);
    for (const row of rows) {
      database.prepare('INSERT INTO articles VALUES (?, ?, ?, ?, ?)').run(row.id, `Place ${row.id}`,
        'i16i16i18 A downloaded place.', row.latitude ?? 51.68, row.longitude ?? 11.55);
      database.prepare('INSERT INTO article_text VALUES (?, ?)').run(row.id, 'Full article.\n\n== History ==\nA historical account.');
    }
    database.exec('COMMIT');
    databases.set(pack.file, database);
  }
  const connect = name => {
    const database = databases.get(name);
    assert.ok(database, `Unexpected pack file ${name}`);
    return {
      execSync: sql => database.exec(sql), execAsync: async sql => database.exec(sql),
      getAllSync: (sql, ...args) => database.prepare(sql).all(...args),
      getAllAsync: async (sql, ...args) => database.prepare(sql).all(...args),
      getFirstAsync: async (sql, ...args) => database.prepare(sql).get(...args),
      closeSync() {}, closeAsync: async () => {},
    };
  };
  const f = { assets: [] };
  f.api = sourceLoader({
    'expo-file-system': {
      Paths: { document: 'file:///test/' },
      Directory: class { uri = 'file:///test/state-packs/'; },
      File: class { constructor(_folder, name) { this.exists = databases.has(name); } },
    },
    'expo-sqlite': { openDatabaseAsync: async name => connect(name), openDatabaseSync: name => connect(name) },
    'expo-notifications': {},
    './storage': { readStatePacks: () => installed },
    './regions': {
      germanStates: [{ code: 'DE-ST', bounds: [10, 50, 13, 53] }],
      isStateCode: code => code === 'DE-ST',
    },
  }, { fetch: async () => ({ ok: true, json: async () => ({ assets: f.assets }) }) })('src/statePacks.ts');
  return { ...f, get assets() { return f.assets; }, set assets(value) { f.assets = value; }, installed };
}

test('zoomed-out map queries return every downloaded article in the viewport without a marker cap', async t => {
  const rows = Array.from({ length: 12_235 }, (_, index) => ({ id: index + 1 }));
  const f = fixture(t, rows);
  const pins = await f.api.visiblePackPins([4, 46, 17, 56], 'en', f.installed);
  assert.equal(pins.length, rows.length);
  assert.equal(new Set(pins.map(pin => pin.id)).size, rows.length);
  assert.ok(pins.every(pin => pin.language === 'en'));
});

test('map viewport queries filter positions and invalid bounds', async t => {
  const f = fixture(t, [{ id: 1 }, { id: 2, latitude: 52.5 }]);
  assert.equal((await f.api.visiblePackPins([11, 51, 12, 52], 'de', f.installed)).length, 1);
  assert.deepEqual(await f.api.visiblePackPins([11, 52, 12, 51], 'en', f.installed), []);
  assert.deepEqual(await f.api.visiblePackPins([NaN, 51, 12, 52], 'en', f.installed), []);
});

test('offline discovery respects the configured radius and cleans stored introductions', t => {
  const f = fixture(t, [{ id: 1 }, { id: 2, latitude: 51.686 }]);
  const point = article().point;
  assert.equal(f.api.nearbyPackArticles(point, 'en', 500).length, 1);
  const wider = f.api.nearbyPackArticles(point, 'en', 1_000);
  assert.equal(wider.length, 2);
  assert.equal(wider[0].extract, 'A downloaded place.');
});

test('full article reads preserve text formatting and reject invalid page identifiers', async t => {
  const f = fixture(t, [{ id: 1 }]);
  assert.equal(await f.api.readPackText(article(), true), 'Full article.\n\n== History ==\nA historical account.');
  assert.equal(await f.api.readPackText(article('en:invalid'), true), undefined);
});

test('pack catalog prefers full text and rejects invalid, incomplete and oversized assets', async t => {
  const f = fixture(t);
  f.assets = [
    { name: 'DE-ST-en-20270101.sqlite', size: 10, state: 'uploaded' },
    { name: 'DE-ST-en-20261231-full.sqlite', size: 20, state: 'uploaded' },
    { name: 'DE-ST-en-20270101-full.sqlite', size: 30, state: 'uploaded' },
    { name: 'DE-ST-de-20270101-full.sqlite', size: 3_000_000_000, state: 'uploaded' },
    { name: 'DE-XX-de-20270101-full.sqlite', size: 10, state: 'uploaded' },
    { name: 'DE-ST-de-20270101-full.sqlite', size: 10, state: 'new' },
    { name: '../DE-ST-de-20270101-full.sqlite', size: 10, state: 'uploaded' },
  ];
  const catalog = await f.api.fetchStatePacks();
  assert.equal(catalog.size, 1);
  assert.equal(catalog.get('DE-ST:en').file, 'DE-ST-en-20270101-full.sqlite');
});
