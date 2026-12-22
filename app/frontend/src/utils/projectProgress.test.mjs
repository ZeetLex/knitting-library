import assert from 'node:assert/strict';
import test from 'node:test';
import { formatCount, progressLabelKey, projectProgress } from './projectProgress.mjs';

test('a milestone wins over the manual percentage', () => {
  const progress = projectProgress({ progress_percent: 80, milestone: { metric: 'row', current: 12, target: 40 } });
  assert.deepEqual(progress, { kind: 'milestone', metric: 'row', current: 12, target: 40, ratio: 0.3, reached: false });
  assert.equal(progressLabelKey(progress), 'toolCurrentRow');
});

test('older milestones count completed rounds', () => {
  const progress = projectProgress({ milestone: { metric: 'rounds', current: 5, target: 5 } });
  assert.equal(progress.reached, true);
  assert.equal(progress.ratio, 1);
  assert.equal(progressLabelKey(progress), 'toolCompletedRounds');
});

test('going past the goal keeps the bar full', () => {
  const progress = projectProgress({ milestone: { metric: 'row', current: 52, target: 40 } });
  assert.equal(progress.ratio, 1);
  assert.equal(progress.current, 52);
  assert.equal(progress.reached, true);
});

test('without a milestone the manual percentage is used and clamped', () => {
  assert.deepEqual(projectProgress({ progress_percent: 35 }), { kind: 'percent', metric: null, current: 35, target: 100, ratio: 0.35, reached: false });
  assert.equal(projectProgress({ progress_percent: 140 }).current, 100);
  assert.equal(projectProgress({}).current, 0);
  assert.equal(progressLabelKey(projectProgress({})), 'projectProgress');
});

test('a broken milestone falls back to the percentage', () => {
  assert.equal(projectProgress({ progress_percent: 10, milestone: { target: 0, current: 3 } }).kind, 'percent');
  assert.equal(projectProgress({ milestone: { metric: 'row', current: 'x', target: 10 } }).current, 0);
});

test('counts drop decimals only for whole numbers', () => {
  assert.equal(formatCount(12, 'en-GB'), '12');
  assert.equal(formatCount(12.5, 'nb-NO'), '12,5');
});
