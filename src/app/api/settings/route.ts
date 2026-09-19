import { z } from "zod";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { currentAccount } from "@/lib/accounts";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { handleError } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "on" | "off", spelled out, NOT a coerced boolean.
 *
 * `z.coerce.boolean()` reads the string "false" as true — every non-empty
 * string is truthy — so a form that posts wearNotes="false" to turn the
 * setting off would turn it on instead, silently and forever. A two-value enum
 * cannot be got wrong in that direction: anything else is a 303 back with an
 * error rather than a wrong write.
 */
const Input = z.object({
  wearNotes: z.enum(["on", "off"]),
});

function seeOther(location: string): NextResponse {
  // Relative, for the reason written out in the login route.
  return new NextResponse(null, { status: 303, headers: { Location: location } });
}

/**
 * The one setting there is: whether the stylist reads your wear notes back.
 *
 * It exists because the loop must not be silent. Notes she wrote after wearing
 * an outfit feed into the prompt that dresses her next time, and a feedback
 * loop nobody can see the switch for is how a stylist starts feeling haunted —
 * a jumper quietly stops being offered and there is nothing to point at.
 *
 * Default on, because a note written to be listened to is worth nothing if the
 * default is silence. Off is a real answer too: last month was a different
 * season, and "dress me from the closet and nothing else" is sometimes exactly
 * the request.
 */
export async function POST(req: Request) {
  try {
    const user = await currentAccount();
    if (!user) return seeOther("/login");

    const form = await req.formData();
    const parsed = Input.safeParse({ wearNotes: form.get("wearNotes") });
    if (!parsed.success) {
      return seeOther("/account?failed=settings&why=Could+not+save+that");
    }

    const db = await getDb();
    await db
      .update(t.accounts)
      .set({ wearNotes: parsed.data.wearNotes === "on" ? 1 : 0 })
      .where(eq(t.accounts.id, user.accountId));

    return seeOther("/account?saved=1");
  } catch (err) {
    return handleError(err);
  }
}
