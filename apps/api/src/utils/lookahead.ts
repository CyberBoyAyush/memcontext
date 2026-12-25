/**
 * Ordered prefetch: `get(i)` returns item i's result and starts loading the next ones, at most `ahead` in flight.
 * For loops whose slow part (model calls) is independent per item but whose writes must stay in order. Call `get`
 * once per index, in increasing order.
 */
export function lookahead<T, R>(
  items: readonly T[],
  ahead: number,
  load: (item: T, index: number) => Promise<R>,
): (index: number) => Promise<R> {
  const started = new Map<number, Promise<R>>();
  return (index) => {
    for (let i = index; i < Math.min(items.length, index + ahead); i++) {
      if (started.has(i)) continue;
      const pending = load(items[i], i);
      // A failure surfaces when its turn comes; this only avoids an unhandled rejection before that.
      pending.catch(() => undefined);
      started.set(i, pending);
    }
    const result = started.get(index)!;
    started.delete(index);
    return result;
  };
}
