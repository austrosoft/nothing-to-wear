import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import type { SwitchSource } from "@/lib/stylist-events-shared";

/**
 * THE BETA SWITCH'S HISTORY.
 *
 * Since 30 Sep (alpha-13 f) there is one stylist for every account, and the
 * classic stylist and the switch's plumbing have since been deleted. What is
 * left is `switchSummary()`, which /admin shows as history that ended at that
 * ship. Migration 016 (the column), 020 (the default) — both untouched.
 */

export interface SwitchSummary {
  /** Accounts that switched the new stylist on THEMSELVES (not by default). */
  optedIn: number;
  /** Accounts the app put on it (migration 020, signup since 30 Sep). */
  onByDefault: number;
  /** …of those, how many switched back to classic: the default's verdict. */
  backFromDefault: number;
  /** …and later switched it off again. */
  switchedBack: number;
  /** Median time from first switching on to first switching back, in seconds. */
  medianSecondsBeforeBack: number | null;
  /** Accounts on the new stylist right now. */
  onNow: number;
  /** Flips by control. */
  bySource: Record<SwitchSource, number>;
}

/** Stickiness, for /admin. Counts and times, never anybody's name. */
export async function switchSummary(): Promise<SwitchSummary> {
  const db = await getDb();
  const rows = await db
    .select({
      accountId: t.stylistEvents.accountId,
      to: t.stylistEvents.version,
      source: t.stylistEvents.sessionId,
      at: t.stylistEvents.createdAt,
    })
    .from(t.stylistEvents)
    .where(eq(t.stylistEvents.event, "version.switch"))
    .orderBy(t.stylistEvents.createdAt, t.stylistEvents.id);
  const [{ n: onNow }] = await db
    .select({ n: sql<number>`count(*)` })
    .from(t.accounts)
    .where(eq(t.accounts.stylistVersion, "alpha"));

  const firstOn = new Map<string, number>();
  const backAfter: number[] = [];
  const back = new Set<string>();
  const bySource: Record<SwitchSource, number> = { account: 0, header: 0, default: 0 };
  const byDefault = new Set<string>();
  for (const r of rows) {
    const src = r.source.replace(/^switch-/, "") as SwitchSource;
    if (src in bySource) bySource[src]++;
    // Put on it by default is not opting in — but going back from it IS a
    // revert, which is the signal the default is judged on.
    if (src === "default") byDefault.add(r.accountId);
    if (r.to === "alpha" && !firstOn.has(r.accountId)) firstOn.set(r.accountId, r.at);
    if (r.to === "classic" && firstOn.has(r.accountId) && !back.has(r.accountId)) {
      back.add(r.accountId);
      backAfter.push(r.at - firstOn.get(r.accountId)!);
    }
  }
  backAfter.sort((a, b) => a - b);
  const mid = Math.floor(backAfter.length / 2);
  return {
    optedIn: [...firstOn.keys()].filter((id) => !byDefault.has(id)).length,
    onByDefault: byDefault.size,
    backFromDefault: [...back].filter((id) => byDefault.has(id)).length,
    switchedBack: back.size,
    medianSecondsBeforeBack: backAfter.length
      ? backAfter.length % 2
        ? backAfter[mid]
        : Math.round((backAfter[mid - 1] + backAfter[mid]) / 2)
      : null,
    onNow: Number(onNow),
    bySource,
  };
}
