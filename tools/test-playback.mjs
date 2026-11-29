import assert from 'node:assert/strict';
import { advancePlayback } from '../js/playback.js';

assert.deepEqual(advancePlayback(0, 4, 1, false), { index: 1, finished: false });
assert.deepEqual(advancePlayback(2, 4, 1, false), { index: 3, finished: false });
assert.deepEqual(advancePlayback(2, 4, 2, false), { index: 3, finished: true });
assert.deepEqual(advancePlayback(3, 4, 50, false), { index: 3, finished: true });
assert.deepEqual(advancePlayback(3, 4, 1, true), { index: 0, finished: false });
assert.deepEqual(advancePlayback(2, 5, 13, true), { index: 0, finished: false });
assert.deepEqual(advancePlayback(0, 3, 0, true), { index: 0, finished: false });
assert.deepEqual(advancePlayback(-4, 3, 1, true), { index: 1, finished: false });
assert.deepEqual(advancePlayback(99, 3, 1, false), { index: 2, finished: true });
assert.deepEqual(advancePlayback(Number.NaN, 3, Number.NaN, true), { index: 0, finished: false });
assert.deepEqual(advancePlayback(0, 0, 1, true), { index: 0, finished: true });
assert.deepEqual(advancePlayback(0, 2.5, 1, true), { index: 0, finished: true });

console.log('playback: frame advance, looping, delayed ticks, terminal frame and invalid inputs verified');
