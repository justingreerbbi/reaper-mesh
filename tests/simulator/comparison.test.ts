import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  COMPARISON,
  comparisonHtml,
  comparisonMarkdown,
  comparisonSourcesHtml,
} from '../../agents/comparison.ts';

const rows = COMPARISON.groups.flatMap(group => group.rows);

test('every comparison row is complete, unique and explained', () => {
  assert.equal(new Set(rows.map(row => row.feature)).size, rows.length);
  for (const row of rows) {
    for (const key of ['reaper', 'meshtastic', 'meshcore'] as const)
      assert.equal(typeof row[key], 'boolean', `${row.feature}: ${key}`);
    assert.ok(row.note.trim(), `${row.feature} has no explanation`);
    assert.doesNotMatch(`${row.feature}${row.note}`, /[|<>]/, row.feature);
  }
});

test('the comparison document matches agents/comparison.json', () => {
  const page = readFileSync('docs/overview/comparison.md', 'utf8');
  assert.ok(page.includes(comparisonMarkdown(COMPARISON)), 'run: node tools/comparison.ts');
});

test('the website table has every row and says yes or no in words', () => {
  const html = comparisonHtml(COMPARISON, '../');
  assert.equal(html.match(/<th scope="row">/g)?.length, rows.length);
  assert.equal(html.match(/>(Yes|No)<\/span>/g)?.length, rows.length * 3);
  assert.ok(comparisonSourcesHtml(COMPARISON).includes('https://meshtastic.org/'));
});
