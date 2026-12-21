/**
 * Slowing down password guessing (ADR-0012): wrong passwords are counted per name, never per
 * address. After 5 failures in 15 minutes a name gets one try a minute, never a lockout; over 30
 * failures a minute in the whole Installation pause all sign-ins briefly. The counts live in
 * memory: a restart forgets them, which only lets a guesser start over.
 */
const MINUTE_MS = 60 * 1000;
const NAME_WINDOW_MS = 15 * MINUTE_MS;
const FREE_TRIES = 5;
const INSTALLATION_FAILURES_A_MINUTE = 30;

export class GuessingLimits {
  private byName = new Map<string, number[]>();
  private all: number[] = [];

  /** Whether a try may be made now for this name (any case); a refused try is not recorded. */
  allows(name: string, now: Date): boolean {
    const time = now.getTime();
    this.all = this.all.filter((at) => time - at < MINUTE_MS);
    if (this.all.length > INSTALLATION_FAILURES_A_MINUTE) return false;
    const failures = this.recent(name, time);
    return failures.length < FREE_TRIES || time - failures[failures.length - 1]! >= MINUTE_MS;
  }

  /** Whether sign-ins and the setup page are paused for the whole Installation. */
  paused(now: Date): boolean {
    const time = now.getTime();
    this.all = this.all.filter((at) => time - at < MINUTE_MS);
    return this.all.length > INSTALLATION_FAILURES_A_MINUTE;
  }

  /** A wrong password for the name, or (with no name) a wrong setup code. */
  failed(name: string | undefined, now: Date): void {
    const time = now.getTime();
    this.all.push(time);
    if (name === undefined) return;
    this.byName.set(key(name), [...this.recent(name, time), time]);
  }

  /** The name signed in: its count starts over. */
  succeeded(name: string): void {
    this.byName.delete(key(name));
  }

  private recent(name: string, time: number): number[] {
    const failures = (this.byName.get(key(name)) ?? []).filter((at) => time - at < NAME_WINDOW_MS);
    if (failures.length === 0) this.byName.delete(key(name));
    return failures;
  }
}

const key = (name: string) => name.trim().toLowerCase();
