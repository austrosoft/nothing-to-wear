/**
 * Work that belongs to the server rather than to the request that asked for it.
 *
 * Two properties, and both exist because of the same scene: someone holding a
 * phone in front of a wardrobe, who looks away for ten seconds.
 *
 *   Joined    — two requests for the same work run it once. A re-request while
 *               labelling is in flight must not start a second paid call for
 *               the same photo.
 *   Detached  — abandoning the returned promise abandons only the promise. iOS
 *               suspends the tab and kills the request; the work continues and
 *               records its answer, so coming back costs a lookup rather than
 *               another twenty seconds and another charge.
 *
 * Deliberately not a cache: the map holds work in progress, and the ANSWER is
 * whatever the job itself persisted. A finished entry lingers only long enough
 * for a request arriving just behind it to join rather than restart.
 */

export interface JobRunner<T> {
  /** Runs `work` under `key`, or joins the run already under way. */
  run(key: string, work: () => Promise<T>): Promise<T>;
  /** Whether work under this key is in flight right now. */
  running(key: string): boolean;
  /** For tests: how many keys are being held. */
  size(): number;
}

export function createJobRunner<T>(keepMs = 10 * 60 * 1000): JobRunner<T> {
  const jobs = new Map<string, Promise<T>>();

  return {
    run(key, work) {
      const existing = jobs.get(key);
      if (existing) return existing;

      const forget = () => {
        if (jobs.get(key) === promise) jobs.delete(key);
      };
      const promise = work();
      promise.then(
        () => {
          const timer = setTimeout(forget, keepMs);
          // Never hold the process open for bookkeeping.
          timer.unref?.();
        },
        /*
         * A FAILURE IS FORGOTTEN AT ONCE. Keeping an answer lets a returning
         * phone collect it without paying twice; keeping a rejection only
         * replays it. With the failure held for ten minutes, a retry of a read
         * that died on spent credits joined the dead promise, made no call,
         * and left the garment `pending` with nothing running — the exact
         * state the label retry exists to end.
         */
        forget,
      );

      /*
       * A promise nobody awaits, that rejects, takes the process down as an
       * unhandled rejection — and being abandoned is this module's NORMAL
       * case, not its edge case. Real callers still receive the rejection
       * through their own await; this only stops Node killing the server over
       * a failure that happened to have no listener at that instant.
       */
      promise.catch(() => {});

      jobs.set(key, promise);
      return promise;
    },
    running(key) {
      return jobs.has(key);
    },
    size() {
      return jobs.size;
    },
  };
}
