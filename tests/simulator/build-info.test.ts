// Which build a page says it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUILD, buildLabel, versionLabel } from '../../agents/build-info.ts';
import { buildInfo } from '../../tools/build-info.ts';

const build = {
  version: '0.12.0',
  commit: '9a23435',
  date: '2026-12-29T17:09:21Z',
  modified: false,
};

test('a build is named by its version, commit and date', () => {
  assert.equal(versionLabel('Web app', build), 'Web app 0.12.0');
  assert.equal(buildLabel(build, 'en-US'), '9a23435 · Dec 29, 2026');
  assert.equal(
    buildLabel({ ...build, modified: true }, 'en-US'),
    '9a23435 · Dec 29, 2026 · with local changes',
  );
});

test('a build without Git details still shows its version', () => {
  const bare = { ...build, commit: '', date: '' };
  assert.equal(versionLabel('Desktop app', bare), 'Desktop app 0.12.0');
  assert.equal(buildLabel(bare), 'Unknown');
  assert.equal(BUILD, undefined);
  assert.equal(versionLabel('Web app'), 'Web app');
});

test('the build uses the release version', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(buildInfo().version, version);
});
