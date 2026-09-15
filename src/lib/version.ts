/**
 * Identifies the running build. Set in `next.config.ts` at server start, so it
 * changes whenever the server is restarted after a pull — which is exactly the
 * moment you need to know whether the phone is showing the new code.
 *
 * A trailing `+` on the commit means the working tree had uncommitted changes.
 */
export const VERSION = process.env.CLOTHER_VERSION ?? "unknown";
