import test from 'node:test';
import assert from 'node:assert/strict';
import { projectDate, projectLocalInput, projectInputToIso } from './projectTime.mjs';

test('legacy UTC timestamps and explicit offsets identify the same instant', () => {
  assert.equal(projectDate('2026-12-06T20:00:00').getTime(), projectDate('2026-12-06T21:00:00+01:00').getTime());
  assert.equal(projectDate('2026-07-06T20:00:00Z').getTime(), projectDate('2026-07-06T22:00:00+02:00').getTime());
});

test('editing a project date preserves its instant in winter and summer', () => {
  for (const timestamp of ['2026-12-06T20:00:00', '2026-07-06T20:00:00']) {
    assert.equal(projectInputToIso(projectLocalInput(timestamp)), projectDate(timestamp).toISOString());
  }
  assert.equal(projectLocalInput(null), '');
  assert.equal(projectLocalInput('invalid'), '');
});
