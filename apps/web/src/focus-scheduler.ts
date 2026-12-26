export type FocusSpeed = "pause" | "7s" | "4s" | "2s";

export const SPEED_DELAY_MS: Record<Exclude<FocusSpeed, "pause">, number> = {
  "7s": 7000,
  "4s": 4000,
  "2s": 2000,
};

export const CHOOSE_RESUME_GRACE_MS = 2000;

export interface FocusSchedulerCallbacks {
  canSchedule: () => boolean;
  onTick: () => Promise<void>;
}

export class FocusScheduler {
  private desiredSpeed: FocusSpeed = "pause";
  private timerEpoch = 0;
  private activeTimerId: number | null = null;

  constructor(private readonly callbacks: FocusSchedulerCallbacks) {}

  getSpeed(): FocusSpeed {
    return this.desiredSpeed;
  }

  setSpeed(speed: FocusSpeed): void {
    this.desiredSpeed = speed;
    if (speed === "pause") {
      this.cancel();
    } else {
      this.schedule(0);
    }
  }

  isTicking(): boolean {
    return this.desiredSpeed !== "pause" && this.activeTimerId !== null;
  }

  cancel(): void {
    this.timerEpoch += 1;
    if (this.activeTimerId !== null) {
      window.clearTimeout(this.activeTimerId);
      this.activeTimerId = null;
    }
  }

  schedule(minDelayMs = 0): void {
    this.cancel();
    if (this.desiredSpeed === "pause") return;
    if (document.hidden || !this.callbacks.canSchedule()) return;
    const delay = Math.max(SPEED_DELAY_MS[this.desiredSpeed], minDelayMs);
    const myEpoch = this.timerEpoch;
    this.activeTimerId = window.setTimeout(() => {
      this.activeTimerId = null;
      if (myEpoch !== this.timerEpoch) return;
      void this.callbacks.onTick();
    }, delay);
  }
}
