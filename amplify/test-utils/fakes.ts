/** In-memory fakes shared by property and unit tests. */

/** Key/value store with create-if-absent semantics (mirrors conditional writes). */
export class InMemoryStore<V> {
  private readonly rows = new Map<string, V>();

  get(id: string): V | undefined {
    return this.rows.get(id);
  }

  /** Returns false when the id already exists. */
  createIfAbsent(id: string, value: V): boolean {
    if (this.rows.has(id)) return false;
    this.rows.set(id, value);
    return true;
  }

  put(id: string, value: V): void {
    this.rows.set(id, value);
  }

  update(id: string, patch: Partial<V>): V | undefined {
    const cur = this.rows.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.rows.set(id, next);
    return next;
  }

  list(): V[] {
    return [...this.rows.values()];
  }

  get size(): number {
    return this.rows.size;
  }
}
