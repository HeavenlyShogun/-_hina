import test from 'node:test';
import assert from 'node:assert/strict';

import { ABLoopController } from '../src/utils/abLoopController.js';

test('ABLoopController triggers normally, re-arms after playback returns below B, and supports short <250ms loops', async () => {
  const seeks = [];
  const controller = new ABLoopController({
    scoreKey: 'track-1',
    onSeekToTime: async (time) => {
      seeks.push(time);
    },
  });

  // Short 150ms loop (< 250ms)
  assert.equal(controller.setBounds(1.0, 1.15, 30), true);

  // Before B -> no seek
  assert.equal(controller.evaluateTick({ currentTime: 1.1, maxTime: 30, status: 'playing', now: 1000 }), null);
  assert.equal(seeks.length, 0);

  // Reach B -> triggers seek to A
  const p1 = controller.evaluateTick({ currentTime: 1.15, maxTime: 30, status: 'playing', now: 1050 });
  assert.ok(p1);
  const r1 = await p1;
  assert.equal(r1.ok, true);
  assert.deepEqual(seeks, [1.0]);

  // Immediate stale frame still reporting >= B before audio clock moves back -> blocked!
  assert.equal(controller.evaluateTick({ currentTime: 1.16, maxTime: 30, status: 'playing', now: 1066 }), null);
  assert.equal(seeks.length, 1);

  // Playback moves back to A (re-arms loop)
  assert.equal(controller.evaluateTick({ currentTime: 1.02, maxTime: 30, status: 'playing', now: 1080 }), null);

  // 150ms later (< 250ms default cooldown), reaches B again -> triggers cleanly!
  const p2 = controller.evaluateTick({ currentTime: 1.15, maxTime: 30, status: 'playing', now: 1200 });
  assert.ok(p2);
  await p2;
  assert.deepEqual(seeks, [1.0, 1.0]);
});

test('ABLoopController blocks overlapping re-entrant seeks even when async seek takes >250ms', async () => {
  let resolveSeek;
  let seekCallCount = 0;
  const controller = new ABLoopController({
    scoreKey: 'track-slow',
    onSeekToTime: () => new Promise((resolve) => {
      seekCallCount += 1;
      resolveSeek = resolve;
    }),
  });

  controller.setBounds(2.0, 4.0, 20);

  const firstPromise = controller.evaluateTick({ currentTime: 4.01, maxTime: 20, status: 'playing', now: 1000 });
  assert.ok(firstPromise);
  assert.equal(controller.isSeeking(), true);
  assert.equal(seekCallCount, 1);

  // Simulate multiple animation frames spanning > 500ms while seek #1 is still in-flight
  assert.equal(controller.evaluateTick({ currentTime: 4.05, maxTime: 20, status: 'playing', now: 1100 }), null);
  assert.equal(controller.evaluateTick({ currentTime: 4.10, maxTime: 20, status: 'playing', now: 1300 }), null);
  assert.equal(controller.evaluateTick({ currentTime: 4.20, maxTime: 20, status: 'playing', now: 1600 }), null);
  assert.equal(seekCallCount, 1, 'In-flight lock must prevent any re-entrant seek regardless of elapsed time');

  resolveSeek();
  const result = await firstPromise;
  assert.equal(result.ok, true);
  assert.equal(controller.isSeeking(), false);
});

test('ABLoopController releases lock cleanly when onSeekToTime rejects and recovers on subsequent ticks', async () => {
  let attempt = 0;
  const errors = [];
  const controller = new ABLoopController({
    scoreKey: 'track-err',
    cooldownMs: 0,
    onSeekToTime: async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('AudioContext suspended');
      }
    },
    onSeekError: (err) => errors.push(err.message),
  });

  controller.setBounds(1.0, 3.0, 20);
  const first = await controller.evaluateTick({ currentTime: 3.05, maxTime: 20, status: 'playing', now: 1000 });
  assert.equal(first.ok, false);
  assert.equal(controller.isSeeking(), false, 'Lock must be released in finally after rejection');
  assert.deepEqual(errors, ['AudioContext suspended']);

  // Re-arm and verify next trigger recovers cleanly
  controller.evaluateTick({ currentTime: 1.2, maxTime: 20, status: 'playing', now: 1050 });
  const second = await controller.evaluateTick({ currentTime: 3.01, maxTime: 20, status: 'playing', now: 1500 });
  assert.equal(second.ok, true);
  assert.equal(attempt, 2);
});

test('ABLoopController invalidates in-flight seek on track switch so old seek cannot pollute new track', async () => {
  let resolveOldSeek;
  const seeks = [];
  const errors = [];
  const controller = new ABLoopController({
    scoreKey: 'song-A::v1',
    onSeekToTime: (time) => new Promise((resolve) => {
      seeks.push({ track: controller.scoreKey, time });
      if (seeks.length === 1) {
        resolveOldSeek = resolve;
      } else {
        resolve();
      }
    }),
    onSeekError: (err) => errors.push(err),
  });

  controller.setBounds(1.0, 3.0, 20);
  const oldPromise = controller.evaluateTick({ currentTime: 3.1, maxTime: 20, status: 'playing', now: 1000 });
  assert.equal(controller.isSeeking(), true);

  // Switch to another track (even with same title if scoreKey differs!) while old seek is still pending
  const changed = controller.resetForTrackChange('song-A::v2');
  assert.equal(changed, true);
  assert.equal(controller.loopA, null);
  assert.equal(controller.loopB, null);
  assert.equal(controller.enabled, false);
  assert.equal(controller.isSeeking(), false);

  // Set a brand-new loop on the new track before the old seek resolves
  controller.setBounds(5.0, 8.0, 30);

  // Now old seek finishes late -> must be marked stale and must NOT disturb new track's loop
  resolveOldSeek();
  const oldRes = await oldPromise;
  assert.equal(oldRes.stale, true);

  // New track loop still triggers cleanly
  const newPromise = controller.evaluateTick({ currentTime: 8.1, maxTime: 30, status: 'playing', now: 1100 });
  assert.ok(newPromise);
  await newPromise;
  assert.equal(seeks.length, 2);
  assert.equal(seeks[1].time, 5.0);
  assert.equal(errors.length, 0);
});

test('ABLoopController enforces bounds against maxTime, pause/resume, and manual seek', async () => {
  const seeks = [];
  const controller = new ABLoopController({
    scoreKey: 'track-bounds',
    onSeekToTime: async (time) => seeks.push(time),
  });

  // Setting B when currentTime exceeds maxTime clamps B <= maxTime
  controller.setLoopA(2.0, 10.0);
  controller.setLoopB(15.0, 10.0);
  assert.equal(controller.loopA, 2.0);
  assert.equal(controller.loopB, 10.0);
  assert.equal(controller.enabled, true);

  // Shrinking maxTime below loopB clamps loopB; shrinking below loopA clears loop
  controller.syncMaxTime(6.0);
  assert.equal(controller.loopB, 6.0);
  controller.syncMaxTime(1.5);
  assert.equal(controller.loopA, null);
  assert.equal(controller.loopB, null);
  assert.equal(controller.enabled, false);

  // Pause prevents triggering; resume inside [A, B) allows triggering at B
  controller.setBounds(1.0, 4.0, 12.0);
  assert.equal(controller.evaluateTick({ currentTime: 4.5, maxTime: 12.0, status: 'paused', now: 1000 }), null);
  assert.equal(controller.evaluateTick({ currentTime: 4.5, maxTime: 12.0, status: 'stopped', now: 1100 }), null);
  assert.equal(seeks.length, 0);

  // Manual seek past B suppresses loop until playback returns below B
  controller.notifyManualSeek(6.0);
  assert.equal(controller.evaluateTick({ currentTime: 6.2, maxTime: 12.0, status: 'playing', now: 1200 }), null);
  assert.equal(seeks.length, 0);

  // Re-enter below B, then reach B -> triggers!
  controller.evaluateTick({ currentTime: 2.0, maxTime: 12.0, status: 'playing', now: 1300 });
  await controller.evaluateTick({ currentTime: 4.0, maxTime: 12.0, status: 'playing', now: 1600 });
  assert.deepEqual(seeks, [1.0]);
});
