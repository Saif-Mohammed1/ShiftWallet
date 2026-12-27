/**
 * Deterministic clock port so domain logic, migrations, and fixtures never
 * silently depend on wall-clock time (Lesson 42 / B-147).
 */
export interface Clock {
  nowIso(): string;
  nowMs(): number;
}

export class SystemClock implements Clock {
  nowIso(): string {
    return new Date().toISOString();
  }

  nowMs(): number {
    return Date.now();
  }
}

export class FixedClock implements Clock {
  private currentMs: number;

  constructor(initialIso: string) {
    const parsed = Date.parse(initialIso);
    if (Number.isNaN(parsed)) {
      throw new Error(`Invalid FixedClock timestamp: ${initialIso}`);
    }
    this.currentMs = parsed;
  }

  nowIso(): string {
    return new Date(this.currentMs).toISOString();
  }

  nowMs(): number {
    return this.currentMs;
  }

  advanceMs(deltaMs: number): void {
    this.currentMs += deltaMs;
  }
}
