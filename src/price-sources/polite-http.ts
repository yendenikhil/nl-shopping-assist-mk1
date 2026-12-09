/**
 * The only way a Connector talks to its Store (ADR-0001, spec "polite fetching"): requests go out
 * one at a time, at least `minIntervalMs` (1 s) apart, over a plain direct connection. No proxies,
 * no retries in a loop, nothing that gets around bot protection. A request the Store has not
 * answered within `timeoutMs` is aborted, so a hanging Store never blocks the queue.
 *
 * Give each Connector its own PoliteHttp. Time comes from the injected clock and waiting from an
 * injected `sleep`, so Connector tests can check the spacing without waiting.
 */
import { type Clock, systemClock } from '../clock.ts';

export interface PoliteHttpOptions {
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  clock?: Clock;
  sleep?: (ms: number) => Promise<void>;
  /** Minimum time between the starts of two requests. Never below 1000. */
  minIntervalMs?: number;
  /** How long one request, its body included, may take. */
  timeoutMs?: number;
}

export const MIN_REQUEST_INTERVAL_MS = 1000;
export const REQUEST_TIMEOUT_MS = 8000;

export class PoliteHttp {
  private readonly fetchFn: (input: string, init?: RequestInit) => Promise<Response>;
  private readonly clock: Clock;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly minIntervalMs: number;
  private readonly timeoutMs: number;
  private lastStartedAt: number | undefined;
  /** Serialises requests, so concurrent callers still queue up 1 s apart. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: PoliteHttpOptions = {}) {
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.clock = options.clock ?? systemClock;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.minIntervalMs = Math.max(MIN_REQUEST_INTERVAL_MS, options.minIntervalMs ?? MIN_REQUEST_INTERVAL_MS);
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  request(url: string, init?: RequestInit): Promise<Response> {
    const run = this.queue.then(async () => {
      if (this.lastStartedAt !== undefined) {
        const wait = this.lastStartedAt + this.minIntervalMs - this.clock.now().getTime();
        if (wait > 0) await this.sleep(wait);
      }
      this.lastStartedAt = this.clock.now().getTime();
      return this.fetchFn(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
