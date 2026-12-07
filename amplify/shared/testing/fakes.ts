/** Minimal in-memory key/value store used as a scaffold for fakes of Data/S3/etc. */
export class InMemoryStore<V> {
  private readonly items = new Map<string, V>();

  get(key: string): V | undefined {
    return this.items.get(key);
  }

  put(key: string, value: V): void {
    this.items.set(key, value);
  }

  delete(key: string): boolean {
    return this.items.delete(key);
  }

  list(): V[] {
    return [...this.items.values()];
  }

  clear(): void {
    this.items.clear();
  }
}

/** Fake clock for deterministic time in tests. */
export class FakeClock {
  constructor(private current = 0) {}

  now(): number {
    return this.current;
  }

  advance(ms: number): void {
    this.current += ms;
  }
}
