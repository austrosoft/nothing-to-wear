import { z } from "zod";
import { handleError, ok } from "@/lib/api";
import { currentAccountId } from "@/lib/accounts";
import { recordStylistEvent, StylistSessionSchema } from "@/lib/stylist-events";

export const runtime = "nodejs";

/**
 * The one stylist event the server cannot see for itself: she left.
 *
 * Every other event is recorded where it happens, in /api/stylist-alpha. Abandonment
 * is the absence of a save, so the phone reports it — on leaving the page, or
 * on starting a new brief with the last one unsaved. Sent with sendBeacon, so
 * the body arrives as text and is parsed here rather than trusted.
 */
const Body = z.object({
  event: z.literal("session.abandon"),
  session: StylistSessionSchema,
});

export async function POST(request: Request) {
  try {
    const body = Body.parse(JSON.parse(await request.text()));
    await recordStylistEvent(await currentAccountId(), body.session, body.event);
    return ok({ recorded: true });
  } catch (err) {
    return handleError(err);
  }
}
