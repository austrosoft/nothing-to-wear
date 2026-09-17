import { handleError, ok } from "@/lib/api";
import { closetProgress } from "@/lib/items/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * How much work is outstanding in this closet: reading, waiting to be checked,
 * and failed.
 *
 * Polled by the status bar while she photographs, so it is deliberately three
 * integers and one query. Anything heavier here is paid on every tick, on a
 * phone, on mobile data, at the exact moment the app is supposed to feel like
 * it is getting out of the way.
 */
export async function GET() {
  try {
    return ok(await closetProgress());
  } catch (err) {
    return handleError(err);
  }
}
