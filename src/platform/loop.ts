import rules from '../data/rules.json';

export interface FixedLoopOptions {
  pauseOnSuspend?: boolean;
}

export class FixedLoop {
  private accumulator = 0;
  private previousTime: number | null = null;
  paused = false;
  readonly frameMs: number;
  private readonly pauseOnSuspend: boolean;

  constructor(hz = rules.hz, options: FixedLoopOptions = {}) {
    this.frameMs = 1000 / hz;
    this.pauseOnSuspend = options.pauseOnSuspend ?? true;
  }

  reset(): void { this.accumulator = 0; this.previousTime = null; }

  advance(time: number, update: () => void): number {
    if (!Number.isFinite(time)) return 0;
    if (this.previousTime === null) { this.previousTime = time; return 0; }
    const rawElapsed = Math.max(0, time - this.previousTime);
    this.previousTime = time;
    if (this.paused) { this.accumulator = 0; return 0; }
    let elapsed = rawElapsed;
    if (rawElapsed > rules.suspendAfterMs) {
      this.accumulator = 0;
      if (this.pauseOnSuspend) { this.paused = true; return 0; }
      elapsed = this.frameMs;
    }
    this.accumulator += elapsed;
    let count = 0;
    while (this.accumulator + 1e-7 >= this.frameMs && count < rules.maxCatchupFrames) {
      update();
      this.accumulator -= this.frameMs;
      count++;
    }
    return Math.max(0, Math.min(1, this.accumulator / this.frameMs));
  }
}
