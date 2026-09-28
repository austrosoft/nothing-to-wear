import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { currentAccountId } from "@/lib/accounts";
import { NotFoundError } from "@/lib/errors";

/**
 * Which stylist an account sees, and whether it may choose.
 *
 * "I want to have a way to do alpha tests that don't ruin existing
 * experience." Two columns (migration 016), and the rule between them lives
 * HERE so no screen reads `stylist_version` raw: a choice is only honoured
 * while the owner's grant stands. Revoking access therefore puts an account
 * back on classic without anyone having to remember a second column.
 */
// One vocabulary with the measurement (stylist_events is tagged by version).
export { STYLIST_VERSIONS, type StylistVersion } from "@/lib/stylist-events-shared";
import type { StylistVersion } from "@/lib/stylist-events-shared";

export interface StylistChoice {
  /** The owner has let this account see the switch. */
  access: boolean;
  /** What it actually gets — always "classic" without access. */
  version: StylistVersion;
}

export async function stylistChoice(): Promise<StylistChoice> {
  const accountId = await currentAccountId();
  const db = await getDb();
  const [row] = await db
    .select({ access: t.accounts.alphaAccess, version: t.accounts.stylistVersion })
    .from(t.accounts)
    .where(eq(t.accounts.id, accountId))
    .limit(1);
  const access = row?.access === 1;
  return {
    access,
    version: access && row?.version === "alpha" ? "alpha" : "classic",
  };
}

/**
 * The account's own switch. Refused with a 404 — not a 403 — without access,
 * for the same reason /admin is: a 403 tells a stranger there is an alpha.
 */
export async function setStylistVersion(version: StylistVersion): Promise<void> {
  if (!(await stylistChoice()).access) throw new NotFoundError("Not found");
  const db = await getDb();
  await db
    .update(t.accounts)
    .set({ stylistVersion: version })
    .where(eq(t.accounts.id, await currentAccountId()));
}

/** The owner's grant, per account. Callers gate on `requireOwner()`. */
export async function setAlphaAccess(accountId: string, access: boolean): Promise<boolean> {
  const db = await getDb();
  const updated = await db
    .update(t.accounts)
    /*
     * Revoking also puts the choice back to classic. `stylistChoice` already
     * ignores it without access, but a grant given again months later should
     * start from the usual stylist rather than resurrect a stale choice.
     */
    .set(access ? { alphaAccess: 1 } : { alphaAccess: 0, stylistVersion: "classic" })
    .where(eq(t.accounts.id, accountId))
    .returning({ id: t.accounts.id });
  return updated.length > 0;
}
