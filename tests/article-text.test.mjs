import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceLoader } from './helpers/load-source.mjs';

const { articleBlocks, articleTextParts } = sourceLoader()('src/articleText.ts');

test('offline reader preserves paragraphs, headings and list entries', () => {
  assert.deepEqual(articleBlocks('First paragraph.\r\n\r\n== History ==\nA second paragraph.\n* A source\n1. A date'), [
    { kind: 'paragraph', text: 'First paragraph.' },
    { kind: 'heading', text: 'History', level: 2 },
    { kind: 'paragraph', text: 'A second paragraph.' },
    { kind: 'list', text: '* A source' },
    { kind: 'list', text: '1. A date' },
  ]);
});

test('long article paragraphs split without losing content or separating abbreviations and dates', () => {
  const body = 'This is a documented historical event. '.repeat(30) + 'Dr. Example arrived on 12. April 1900.';
  const blocks = articleBlocks(body);
  assert.ok(blocks.length > 1);
  assert.equal(blocks.map(block => block.text).join(' '), body.trim());
  assert.ok(blocks.at(-1).text.endsWith('Dr. Example arrived on 12. April 1900.'));
});

test('reader links exclude trailing punctuation while retaining balanced URL parentheses', () => {
  assert.deepEqual(articleTextParts('See https://example.org/Place_(test). Next (https://example.org/source).'), [
    'See ', { text: 'https://example.org/Place_(test)', url: 'https://example.org/Place_(test)' },
    '. Next (', { text: 'https://example.org/source', url: 'https://example.org/source' }, ').',
  ]);
});
