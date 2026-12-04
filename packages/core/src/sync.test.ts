import { describe, expect, it } from 'vitest';
import { findLineIndex, SyncClock } from './sync';

const lines = [{ timeMs: 1000 }, { timeMs: 5000 }, { timeMs: 9000 }];

describe('findLineIndex', () => {
  it.each([
    [0, -1],
    [999, -1],
    [1000, 0],
    [4999, 0],
    [5000, 1],
    [8999, 1],
    [9000, 2],
    [600_000, 2],
  ])('position %d -> line %d', (pos, expected) => {
    expect(findLineIndex(lines, pos)).toBe(expected);
  });

  it('returns -1 for no lines', () => {
    expect(findLineIndex([], 1000)).toBe(-1);
  });
});

function fakeClock(start = 0) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('SyncClock', () => {
  it('anchors from a recognition result and advances with time', () => {
    const time = fakeClock(10_000);
    const clock = new SyncClock(time.now);
    // Recording started 10s ago (t=0); the clip matched 83s into the song.
    expect(clock.anchorFromRecognition(83_000, 0)).toBeNull();
    expect(clock.position()).toBe(93_000);
    time.advance(2_000);
    expect(clock.position()).toBe(95_000);
  });

  it('reports drift on re-sync and corrects the position', () => {
    const time = fakeClock();
    const clock = new SyncClock(time.now);
    clock.anchor(0);
    time.advance(45_000);
    expect(clock.anchor(45_400)).toBe(400);
    expect(clock.position()).toBe(45_400);
  });

  it('pauses and resumes', () => {
    const time = fakeClock();
    const clock = new SyncClock(time.now);
    clock.anchor(1_000);
    time.advance(1_000);
    clock.pause();
    time.advance(5_000);
    expect(clock.position()).toBe(2_000);
    expect(clock.isRunning).toBe(false);
    clock.resume();
    time.advance(500);
    expect(clock.position()).toBe(2_500);
  });

  it('seeks and never returns a negative position', () => {
    const time = fakeClock();
    const clock = new SyncClock(time.now);
    clock.anchor(0);
    clock.seek(-500);
    expect(clock.position()).toBe(0);
    clock.seek(30_000);
    time.advance(100);
    expect(clock.position()).toBe(30_100);
  });
});
