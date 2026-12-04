import type { LyricLine } from './lrc';

export type Now = () => number;

/** Index of the line being sung at `positionMs`, or -1 before the first line. */
export function findLineIndex(lines: readonly Pick<LyricLine, 'timeMs'>[], positionMs: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.timeMs <= positionMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/**
 * Maps wall-clock time to the song position.
 * Anchored from a recognition result: the match offset is the song position
 * at the moment recording started.
 */
export class SyncClock {
  private anchorPositionMs = 0;
  private anchorAtMs = 0;
  private running = false;
  private readonly now: Now;

  constructor(now: Now = () => performance.now()) {
    this.now = now;
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Sets the position; returns the drift (new − predicted) in ms, or null on first anchor. */
  anchor(positionMs: number, atMs: number = this.now()): number | null {
    const drift = this.running ? positionMs - this.positionAt(atMs) : null;
    this.anchorPositionMs = positionMs;
    this.anchorAtMs = atMs;
    this.running = true;
    return drift;
  }

  anchorFromRecognition(matchOffsetMs: number, recordingStartedAtMs: number): number | null {
    return this.anchor(matchOffsetMs, recordingStartedAtMs);
  }

  pause(): void {
    if (!this.running) return;
    this.anchorPositionMs = this.position();
    this.anchorAtMs = this.now();
    this.running = false;
  }

  resume(): void {
    if (this.running) return;
    this.anchorAtMs = this.now();
    this.running = true;
  }

  seek(positionMs: number): void {
    this.anchorPositionMs = Math.max(0, positionMs);
    this.anchorAtMs = this.now();
  }

  position(): number {
    return this.positionAt(this.now());
  }

  private positionAt(atMs: number): number {
    if (!this.running) return this.anchorPositionMs;
    return Math.max(0, this.anchorPositionMs + (atMs - this.anchorAtMs));
  }
}
