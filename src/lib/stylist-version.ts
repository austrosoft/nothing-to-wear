import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { currentAccountId } from "@/lib/accounts";
import { recordStylistEvent } from "@/lib/stylist-events";

/**
 * THE BETA SWITCH'S HISTORY, and the plumbing a revert would need.
 *
 * Since 30 Sep (alpha-13 f) there is one stylist for every account: no
 * screen reads `stylistChoice()` and /api/stylist-version answers 404. What
 * is still live is `switchSummary()`, which /admin shows as history that
 * ended at that ship. The rest stays so a revert is one commit, not a
 * rewrite. Migration 016 (the column), 020 (the default) — both untouched.
 */
// One vocabulary with the measurement (stylist_events is tagged by version).
export { STYLIST_VERSIONS, type StylistVersion } from "@/lib/stylist-events-shared";
import type { StylistVersion, SwitchSource } from "@/lib/stylist-events-shared";

export interface StylistChoice {
  /**
   * Whether this account sees the switch. EVERYONE, since alpha-02: Dominik
   * wants it open and self-serve — "try the new version, switch back
   * anytime". Kept as a field so the screens still ask rather than assume,
   * and `accounts.alpha_access` stays in the table, read by nothing but
   * /admin's row, harmless.
   */
  access: boolean;
  /** What it gets. The new stylist by default since 30 Sep (migration 020,
   *  signup); whatever she last chose once she has touched the switch. */
  version: StylistVersion;
}

export async function stylistChoice(): Promise<StylistChoice> {
  const accountId = await currentAccountId();
  const db = await getDb();
  const [row] = await db
    .select({ version: t.accounts.stylistVersion })
    .from(t.accounts)
    .where(eq(t.accounts.id, accountId))
    .limit(1);
  return { access: true, version: row?.version === "alpha" ? "alpha" : "classic" };
}

/**
 * The account's own switch, and a `version.switch` event when it actually
 * changed — stickiness is the question the alpha has to answer: who tries
 * it, who goes back, and how soon. A tap that changes nothing records nothing.
 */
export async function setStylistVersion(
  version: StylistVersion,
  source: SwitchSource,
): Promise<{ changed: boolean }> {
  const accountId = await currentAccountId();
  const before = (await stylistChoice()).version;
  if (before === version) return { changed: false };
  const db = await getDb();
  await db
    .update(t.accounts)
    .set({ stylistVersion: version })
    .where(eq(t.accounts.id, accountId));
  await recordStylistEvent(
    accountId,
    { id: `switch-${source}`, round: 0, ms: 0, version },
    "version.switch",
  );
  return { changed: true };
}

/** /admin's grant row. Harmless since alpha-02: nothing gates on it now. */
export async function setAlphaAccess(accountId: string, access: boolean): Promise<boolean> {
  const db = await getDb();
  const updated = await db
    .update(t.accounts)
    .set({ alphaAccess: access ? 1 : 0 })
    .where(eq(t.accounts.id, accountId))
    .returning({ id: t.accounts.id });
  return updated.length > 0;
}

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
