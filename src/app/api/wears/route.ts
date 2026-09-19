import { NextResponse } from "next/server";
import { currentAccount } from "@/lib/accounts";
import { forgetWearHistory } from "@/lib/outfits/repo";
import { handleError } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function seeOther(location: string): NextResponse {
  // Relative, for the reason written out in the login route.
  return new NextResponse(null, { status: 303, headers: { Location: location } });
}

/**
 * Forget every wearing this closet has logged.
 *
 * A SEPARATE CONTROL FROM THE SETTING, and that separation is the point.
 * "Start from scratch" is two different wishes, and one button doing both
 * would be the expensive kind of bug: not wanting the stylist to use the
 * feedback this morning is a preference, it is reversible, and it keeps the
 * history — which is the asset the whole feature exists to build. Wanting
 * different suggestions today is not asking to lose a year of wear data.
 *
 * So this one is destructive and says so, behind its own confirm, and it
 * actually deletes. That is this app's rule everywhere: removing a garment
 * already takes its photos and its analyses.
 *
 * POST rather than DELETE because it is reached from an HTML form, and a form
 * can only GET or POST. A GET would let a prefetch or a link in a message
 * wipe the log.
 */
export async function POST() {
  try {
    const user = await currentAccount();
    if (!user) return seeOther("/login");

    const removed = await forgetWearHistory();
    return seeOther(`/account?forgot=${removed}`);
  } catch (err) {
    return handleError(err);
  }
}
