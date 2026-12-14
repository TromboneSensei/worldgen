// Dynamic resolution (DESIGN.md §5.4): steps the canvas pixel ratio down when frames stay over
// budget, and back up when they stay within it. A level that failed is retried only after a
// back-off that doubles each time, so the ratio does not oscillate.

export const DYNRES_STEPS = [1, 0.85, 0.72, 0.6, 0.5];
const DOWN_AFTER_MS = 1500;
const UP_AFTER_MS = 4000;
const RETRY_MS = 15000;

export class DynamicResolution {
  level = 0; // index into DYNRES_STEPS
  private overSince = -1;
  private okSince = -1;
  private retryAt = new Map<number, number>(); // level -> earliest time it may be tried again
  private backoff = new Map<number, number>();
  targetMs: number;

  constructor(targetFps: number) {
    this.targetMs = 1000 / targetFps;
  }

  get scale(): number {
    return DYNRES_STEPS[this.level];
  }

  /**
   * Feeds the smoothed interval between consecutive rendered frames. Returns true when the
   * level changed. Idle periods (no continuous rendering) should call `idle()` instead.
   */
  sample(now: number, frameMs: number): boolean {
    const over = frameMs > this.targetMs * 1.12;
    const ok = frameMs <= this.targetMs * 1.04;
    if (over) {
      this.okSince = -1;
      if (this.overSince < 0) this.overSince = now;
      if (now - this.overSince >= DOWN_AFTER_MS && this.level < DYNRES_STEPS.length - 1) {
        // the level we are leaving failed: back off before trying it again
        const b = Math.min(240000, (this.backoff.get(this.level) ?? RETRY_MS / 2) * 2);
        this.backoff.set(this.level, b);
        this.retryAt.set(this.level, now + b);
        this.level++;
        this.overSince = -1;
        return true;
      }
      return false;
    }
    this.overSince = -1;
    if (ok) {
      if (this.okSince < 0) this.okSince = now;
      const up = this.level - 1;
      if (up >= 0 && now - this.okSince >= UP_AFTER_MS && now >= (this.retryAt.get(up) ?? 0)) {
        this.level = up;
        this.okSince = -1;
        return true;
      }
    } else {
      this.okSince = -1;
    }
    return false;
  }

  /** No continuous rendering: timers restart (an idle globe tells us nothing about load). */
  idle(): void {
    this.overSince = -1;
    this.okSince = -1;
  }

  reset(targetFps: number): void {
    this.targetMs = 1000 / targetFps;
    this.level = 0;
    this.overSince = -1;
    this.okSince = -1;
    this.retryAt.clear();
    this.backoff.clear();
  }
}
