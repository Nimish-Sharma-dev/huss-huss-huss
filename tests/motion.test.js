import test from 'node:test';
import assert from 'node:assert/strict';
import { createStroke, updateStroke, createTracker, associate, palmObservation } from '../src/motion.js';

function wave(hz, fps, seconds = 2) {
  const stroke = createStroke();
  let count = 0;
  for (let frame = 0; frame <= fps * seconds; frame++) {
    const t = frame / fps;
    const point = { x: .5, y: .5 + .075 * (1 - Math.cos(2 * Math.PI * hz * t)) };
    if (updateStroke(stroke, point, t * 1000)) count++;
  }
  return count;
}

test('slow and fast strokes at 60 fps', () => {
  for (const hz of [0.5, 1, 2, 4, 8]) {
    assert.equal(wave(hz, 60), 4 * hz, hz + ' Hz');
  }
});
test('rapid strokes at ordinary camera frame rates', () => {
  for (const fps of [24, 30]) for (const hz of [1, 2, 4, 6, 8]) {
    assert.equal(wave(hz, fps), 4 * hz, fps + ' fps, ' + hz + ' Hz');
  }
});
test('a slow stroke after a long stationary period still counts', () => {
  const stroke = createStroke();
  for (let i = 0; i < 200; i++) updateStroke(stroke, { x: .5, y: .5 }, i * 50);
  let count = 0;
  for (let i = 1; i <= 100; i++) {
    if (updateStroke(stroke, { x: .5, y: .5 + i * .0005 }, (199 + i) * 50)) count++;
  }
  assert.equal(count, 1);
});
test('stationary hand and small tremor do not count', () => {
  const stroke = createStroke();
  let count = 0;
  for (let i = 0; i < 300; i++) {
    if (updateStroke(stroke, { x: .5 + .002 * Math.sin(i * 1.7), y: .5 }, i * 16.7)) count++;
  }
  assert.equal(count, 0);
});
test('continuous travel counts once and a gap cannot create a stroke', () => {
  const stroke = createStroke();
  let count = 0;
  for (let i = 0; i < 60; i++) if (updateStroke(stroke, { x: i / 100, y: .5 }, i * 16.7)) count++;
  assert.equal(count, 1);
  assert.equal(updateStroke(stroke, { x: .1, y: .1 }, 2000), false);
});
test('hands count independently on the same frame', () => {
  const left = createStroke(), right = createStroke();
  updateStroke(left, { x: .2, y: .5 }, 0);
  updateStroke(right, { x: .8, y: .5 }, 0);
  assert.equal(updateStroke(left, { x: .2, y: .6 }, 50), true);
  assert.equal(updateStroke(right, { x: .8, y: .6 }, 50), true);
});
test('association follows positions when handedness labels flicker', () => {
  const tracks = createTracker();
  const obs = (x, side) => ({ point: { x, y: .5 }, side, confidence: .95 });
  associate(tracks, [obs(.2, 'left'), obs(.8, 'right')], 0);
  const result = associate(tracks, [obs(.22, 'right'), obs(.78, 'left')], 16);
  assert.deepEqual(result.map(h => h.side), ['left', 'right']);
});
test('tracks retain identity through a crossing with stable labels', () => {
  const tracks = createTracker();
  for (let i = 0; i <= 30; i++) {
    const left = { point: { x: .2 + i * .02, y: .48 }, side: 'left', confidence: .95 };
    const right = { point: { x: .8 - i * .02, y: .52 }, side: 'right', confidence: .95 };
    const observations = i % 2 ? [right, left] : [left, right];
    const hands = associate(tracks, observations, i * 33);
    assert.equal(hands.find(h => h.side === 'left')?.point.y, .48);
    assert.equal(hands.find(h => h.side === 'right')?.point.y, .52);
  }
});
test('fingertips do not affect palm observation', () => {
  const hand = Array.from({ length: 21 }, () => ({ x: .5, y: .5 }));
  const before = palmObservation(hand, { categoryName: 'Left', score: 1 }, 2);
  for (const i of [4, 8, 12, 16, 20]) hand[i] = { x: .9, y: .1 };
  assert.deepEqual(palmObservation(hand, { categoryName: 'Left', score: 1 }, 2), before);
});
