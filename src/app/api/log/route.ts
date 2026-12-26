import { z } from "zod";
import { handleError, ok } from "@/lib/api";
import { currentAccount } from "@/lib/accounts";
import { tooManyAttempts } from "@/lib/rate-limit";

export const runtime = "nodejs";

const BodySchema = z.object({
  page: z.string().max(16),
  msg: z.string().max(400),
  data: z.record(z.string(), z.unknown()).optional(),
});

/** Generous: a garment produces several entries, a long session many. */
const LOG_LIMIT = 600;
const LOG_WINDOW_MS = 15 * 60 * 1000;

/** Enough for `{ itemId, imageId, size, type }`; not enough for a payload. */
const MAX_DATA_CHARS = 400;

/**
 * Client diagnostics, mirrored into the server log — IN PRODUCTION TOO.
 *
 * This route parsed the body and then logged only when NODE_ENV was not
 * production, so every entry a phone sent from the live app was accepted and
 * dropped. The one instrument built for this class of bug was off in the only
 * place the bug happens: when a pair of jeans was split into four items, the
 * proxy stream gave paths and timings but could not say WHICH control fired,
 * and one client line would have answered it in seconds. He approved turning
 * it on: "anything you can log in production is good... so you could see what
 * happened, you could trace it back."
 *
 * WHAT IS KEPT, AND WHAT IS NOT. The account id, never the email — it is the
 * field that ties entries together and the address adds nothing to that. No
 * request bodies. `describeFile` no longer sends a file's NAME, only its type
 * and size, because the name is the one field carrying anything of hers and it
 * has never answered a question. `data` is truncated rather than trusted: the
 * senders are all ours today and a route that assumes that forever is one
 * refactor from logging a garment's description.
 *
 * WHERE THESE LAND: Railway's log store, which is OUTSIDE the data directory
 * and outside `scripts/backup.ts`. It is also per-deployment and short-lived,
 * and this project deploys several times an hour on a busy afternoon. So this
 * is for debugging something that just happened, NOT a record. If a durable
 * error trail is wanted, that is a table in SQLite where the volume and the
 * backup drill already cover it — not a log level.
 */
export async function POST(request: Request) {
  try {
    // Who, BEFORE the body is parsed (sec-02): a forged cookie gets no JSON read.
    const user = await currentAccount();
    // Signed out, so there is nobody to attribute it to and no closet it could
    // be about. Accepted and dropped: diagnostics must never be the reason the
    // thing being diagnosed fails.
    if (!user) return ok({ logged: false });

    const body = BodySchema.parse(await request.json());
    // One entry, one line: a newline in `page` or `msg` could otherwise forge
    // a second, official-looking log line (sec-02).
    const oneLine = (v: string) => v.replace(/[\r\n]+/g, " ");
    const page = oneLine(body.page);
    const msg = oneLine(body.msg);
    const { data } = body;

    /*
     * Bounded, because the client fires several entries per photo and
     * `keepalive` means a backgrounded tab keeps posting. One line when the
     * budget runs out, then silence — a limiter that truncates without saying
     * so is the same invisible-failure bug as the one on the account screen.
     */
    const key = `log:${user.accountId}`;
    if (tooManyAttempts(key, { limit: LOG_LIMIT, windowMs: LOG_WINDOW_MS })) {
      if (tooManyAttempts(`${key}:notice`, { limit: 1, windowMs: LOG_WINDOW_MS })) {
        return ok({ logged: false });
      }
      console.warn(`[client ${page}] ${user.accountId} over the diagnostic budget; dropping`);
      return ok({ logged: false });
    }

    const suffix = data ? ` ${JSON.stringify(data).slice(0, MAX_DATA_CHARS)}` : "";
    console.log(`[client ${page}] ${user.accountId} ${msg}${suffix}`);
    return ok({ logged: true });
  } catch (err) {
    return handleError(err);
  }
}
