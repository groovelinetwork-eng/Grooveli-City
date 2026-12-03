/**
 * Session epoch: a counter advanced on every identity change (sign-in,
 * sign-out, user change, organisation switch, expiry). Private query
 * functions wrapped with `guard` reject results that arrive after the epoch
 * moved, so a request started under an old session or organisation can never
 * repopulate private caches after the change.
 */
import { ApiError } from './errors';

export interface SessionEpoch {
  current(): number;
  advance(): number;
  guard<A extends unknown[], T>(fn: (...args: A) => Promise<T>): (...args: A) => Promise<T>;
}

export function createSessionEpoch(): SessionEpoch {
  let epoch = 0;
  return {
    current: () => epoch,
    advance: () => (epoch += 1),
    guard:
      <A extends unknown[], T>(fn: (...args: A) => Promise<T>) =>
      async (...args: A): Promise<T> => {
        const started = epoch;
        const result = await fn(...args);
        if (epoch !== started) {
          throw new ApiError({ category: 'aborted', operation: 'session-changed', message: 'The session changed while this request was in flight; its result was discarded.' });
        }
        return result;
      },
  };
}
