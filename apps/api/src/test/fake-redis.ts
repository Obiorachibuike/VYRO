/**
 * Minimal in-memory Redis substitute for tests where a live Redis server is not
 * available (the CI pipeline provides a real one). It implements only the
 * commands VYRO uses, so production code paths are exercised unchanged.
 */
export class FakeRedisClient {
  private store = new Map<string, { value: string; expiresAt: number | null }>();

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) { this.store.delete(key); return null; }
    return entry.value;
  }

  async set(key: string, value: string, ...args: unknown[]): Promise<'OK' | null> {
    let expiresAt: number | null = null;
    let nx = false;
    for (let index = 0; index < args.length; index += 1) {
      const arg = String(args[index]).toUpperCase();
      if (arg === 'EX') expiresAt = Date.now() + Number(args[index + 1]) * 1000;
      if (arg === 'NX') nx = true;
    }
    const existing = await this.get(key);
    if (nx && existing !== null) return null;
    this.store.set(key, { value, expiresAt });
    return 'OK';
  }

  async ping(): Promise<'PONG'> { return 'PONG'; }
  async connect(): Promise<void> {}
  disconnect(): void {}
  on(): this { return this; }

  async del(key: string): Promise<number> {
    return this.store.delete(key) ? 1 : 0;
  }

  /** Test-only inspection helper. */
  size(): number { return this.store.size; }
}
