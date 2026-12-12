import type { TimerState } from '@xordle/common';

// Keep a deadline while time runs and a remaining budget while it is paused.
export default class Countdown {
    deadlineMs: number | undefined;
    private remainingMs: number;

    constructor(private readonly durationMs: number) {
        this.remainingMs = durationMs;
    }

    snapshot(): TimerState {
        if (this.deadlineMs === undefined) return { remainingMs: this.remainingMs };

        return { deadlineMs: this.deadlineMs };
    }

    reset(): void {
        this.deadlineMs = undefined;
        this.remainingMs = this.durationMs;
    }

    resume(now: number): void {
        this.deadlineMs ??= now + this.remainingMs;
    }

    pause(now: number): void {
        if (this.deadlineMs === undefined) return;

        this.remainingMs = Math.max(0, this.deadlineMs - now);
        this.deadlineMs = undefined;
    }
}
