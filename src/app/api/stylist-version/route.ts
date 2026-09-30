import { fail } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * RETIRED (alpha-13 f, 30 Sep). This was the "New stylist (beta)" switch; there
 * is one stylist now and no screen offers the switch. It answers 404 rather
 * than flipping a column nothing reads, and — the point — rather than writing
 * `version.switch` rows into a history /admin now shows as ended.
 * `setStylistVersion` in lib/stylist-version.ts is left for the revert.
 */
export async function POST() {
  return fail("Not found", 404);
}
