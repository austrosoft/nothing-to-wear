import { and, asc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { currentAccountId } from "@/lib/accounts";
import { isStyleFor, type StyleFor, type StyleProfile } from "@/lib/profile-fields";

/*
 * Re-exported so server callers have one import, while the client-safe half
 * stays in a module that imports nothing. A `"use client"` component must
 * reach for `@/lib/profile-fields`, never this file — see its header.
 */
export { isStyleFor, STYLE_FOR, STYLE_FOR_LABELS } from "@/lib/profile-fields";
export type { Dislike, StyleFor, StyleProfile } from "@/lib/profile-fields";

/**
 * Who the stylist is dressing, and what it must never do.
 *
 * Three fields, and the distinction between the last two is the whole point:
 * `aboutMe` is a steer, `dislikes` are constraints. "About me is more of a
 * suggestion, where things I don't like, the model should take into deep
 * consideration." They stay separate here, separate in the database, and
 * separate in the prompt — blended into one paragraph the hard rules quietly
 * become preferences.
 */
/** Everything the stylist needs to know about the person, for one account. */
export async function styleProfile(): Promise<StyleProfile> {
  const db = await getDb();
  const accountId = await currentAccountId();

  const [account] = await db
    .select({ styleFor: t.accounts.styleFor, aboutMe: t.accounts.aboutMe })
    .from(t.accounts)
    .where(eq(t.accounts.id, accountId))
    .limit(1);

  const rows = await db
    .select({ id: t.dislikes.id, text: t.dislikes.text })
    .from(t.dislikes)
    .where(eq(t.dislikes.accountId, accountId))
    .orderBy(asc(t.dislikes.createdAt));

  return {
    // Narrowed rather than cast: it is a TEXT column and an older row could
    // hold anything. An unrecognised value is the same as no answer, which
    // omits the line instead of inventing one.
    styleFor: isStyleFor(account?.styleFor) ? account.styleFor : null,
    aboutMe: account?.aboutMe?.trim() || null,
    dislikes: rows,
  };
}

export async function setStyleFor(value: StyleFor): Promise<void> {
  const db = await getDb();
  const accountId = await currentAccountId();
  await db.update(t.accounts).set({ styleFor: value }).where(eq(t.accounts.id, accountId));
}

export async function setAboutMe(value: string | null): Promise<void> {
  const db = await getDb();
  const accountId = await currentAccountId();
  await db
    .update(t.accounts)
    .set({ aboutMe: value?.trim() || null })
    .where(eq(t.accounts.id, accountId));
}

/** One constraint per call, because that is how they arrive: one by one. */
export async function addDislike(text: string): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) return;

  const db = await getDb();
  const accountId = await currentAccountId();
  await db.insert(t.dislikes).values({
    id: nanoid(12),
    accountId,
    text: trimmed,
    createdAt: Math.floor(Date.now() / 1000),
  });
}

export async function removeDislike(id: string): Promise<void> {
  const db = await getDb();
  const accountId = await currentAccountId();
  // Scoped, so an id alone cannot delete out of somebody else's list.
  await db.delete(t.dislikes).where(and(eq(t.dislikes.id, id), eq(t.dislikes.accountId, accountId)));
}
