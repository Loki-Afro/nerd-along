import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceLoader } from './helpers/load-source.mjs';
import { article } from './helpers/fixtures.mjs';

const model = sourceLoader()('src/model.ts');
const point = { latitude: 51.68, longitude: 11.55 };

test('default 500 m radius excludes distant articles and accepts a configured larger radius', () => {
  const far = article('en:2', { point: { ...point, latitude: point.latitude + 0.006 } });
  assert.equal(model.selectArticle([far], point, 'en', new Set(), new Set()), undefined);
  assert.equal(model.selectArticle([far], point, 'en', new Set(), new Set(), 1_000).article.id, far.id);
});

test('selection chooses the closest unread fact in the selected Wikipedia language', () => {
  const seen = article('en:1');
  const duplicate = article('en:2', { extract: seen.extract });
  const german = article('de:3');
  const near = article('en:4', { point: { ...point, latitude: point.latitude + 0.001 } });
  const far = article('en:5', { point: { ...point, latitude: point.latitude + 0.002 } });
  const choice = model.selectArticle([seen, duplicate, german, far, near], point, 'en',
    new Set([seen.id]), new Set([model.factKey(seen)]));
  assert.equal(choice.article.id, near.id);
});

test('map discovery circle is closed and follows the configured radius', () => {
  for (const center of [point, { latitude: 70, longitude: 179.999 }]) {
    const circle = model.discoveryCircle(center, 2_000);
    const ring = circle.geometry.coordinates[0];
    assert.deepEqual(ring[0], ring.at(-1));
    for (const [longitude, latitude] of ring) {
      assert.ok(model.validPoint({ latitude, longitude }));
      assert.ok(Math.abs(model.distanceBetween(center, { latitude, longitude }) - 2_000) < 0.01);
    }
  }
});

test('invalid coordinates are rejected', () => {
  for (const invalid of [{ latitude: NaN, longitude: 1 }, { latitude: 91, longitude: 1 },
    { latitude: 0, longitude: Infinity }, { latitude: 0, longitude: -181 }]) {
    assert.equal(model.validPoint(invalid), false);
  }
});

test('Wikipedia summary cleanup removes index artifacts and duplicated coordinates', () => {
  for (const prefix of ['i16i16i18 ', 'i7 i11 i13 ',
    '51.67511.549166666667Koordinaten: 51° 40′ 30″ N, 11° 32′ 57″ O ',
    '51° 40′ 30″ N, 11° 32′ 57″ O / 51° 40′ 30″ N, 11° 32′ 57″ E / 51.675; 11.549 ']) {
    assert.equal(model.cleanWikipediaIntro(`${prefix}A protected woodland.`), 'A protected woodland.');
  }
  assert.equal(model.cleanWikipediaIntro('In 1916 a station opened.'), 'In 1916 a station opened.');
});

test('excerpts preserve short text and end longer text at a sentence or word boundary', () => {
  assert.equal(model.excerpt(' A short\n paragraph. '), 'A short paragraph.');
  assert.equal(model.excerpt('An introductory sentence. A second sentence which continues much longer.', 40),
    'An introductory sentence.');
  assert.equal(model.excerpt('Words without punctuation and more words', 20), 'Words without…');
});
