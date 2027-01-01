export type FocusSpeed = "pause" | "7s" | "2s";

export const CHOOSE_RESUME_GRACE_MS = 2000;

const SPEED_MS: Record<Exclude<FocusSpeed, "pause">, number> = {
  "7s": 7000,
  "2s": 2000,
};

export interface FocusSchedulerOptions {
  canSchedule: () => boolean;
  onTick: () => Promise<void>;
}

export class FocusScheduler {
  private speed: FocusSpeed = "pause";
  private timer: number | null = null;
  private epoch = 0;

  constructor(private readonly opts: FocusSchedulerOptions) {}

  getSpeed(): FocusSpeed {
    return this.speed;
  }

  setSpeed(next: FocusSpeed): void {
    this.speed = next;
    this.cancel();
    if (next !== "pause") {
      this.schedule(0);
    }
  }

  cancel(): void {
    this.epoch += 1;
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  schedule(extraDelayMs = 0): void {
    this.cancel();
    if (this.speed === "pause" || !this.opts.canSchedule()) return;
    const delay = SPEED_MS[this.speed] + Math.max(0, extraDelayMs);
    const currentEpoch = this.epoch;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (currentEpoch !== this.epoch || !this.opts.canSchedule()) return;
      void this.opts.onTick();
    }, delay);
  }
}
