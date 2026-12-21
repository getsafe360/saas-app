import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStage, progressPercent, secondsLeft, stageStates } from './scanProgress';

test('only the scan stages are accepted', () => {
  assert.equal(parseStage('speed'), 'speed');
  assert.equal(parseStage('nonsense'), null);
  assert.equal(parseStage(undefined), null);
});

test('stages before the current one are done and later ones wait', () => {
  assert.deepEqual(stageStates('checks'), { page: 'done', speed: 'done', checks: 'active', summary: 'waiting' });
  assert.deepEqual(stageStates(null), { page: 'active', speed: 'waiting', checks: 'waiting', summary: 'waiting' });
});

test('the countdown runs down to zero and stays there', () => {
  assert.equal(secondsLeft(0), 30);
  assert.equal(secondsLeft(12_100), 18);
  assert.equal(secondsLeft(45_000), 0);
});

test('the bar follows the clock but never trails the stage and never reaches 100', () => {
  assert.equal(progressPercent(0, null), 0);
  assert.equal(progressPercent(3_000, 'checks'), 80);
  assert.ok(progressPercent(120_000, 'page') <= 97);
  assert.ok(progressPercent(15_000, 'speed') >= 47);
});
