/**
 * Give an existing account an email and a password, or make a new one.
 *
 * THIS IS THE ONLY WAY THE OWNER'S PASSWORD REACHES THE DATABASE. Not a
 * migration, which would have to invent one and would then carry it in the
 * repository forever; not a fixture; not a log line. It is read from the
 * environment, hashed with scrypt, and the plaintext is never written anywhere.
 *
 * The account id defaults to `main`, which is the row migration 004 created and
 * the value every one of his garments already carries in `account_id`. So this
 * gives credentials to a closet that already exists rather than moving a
 * wardrobe into a new one.
 *
 *   CLOTHER_SEED_EMAIL=you@example.com \
 *   CLOTHER_SEED_PASSWORD='...' \
 *   CLOTHER_SEED_NAME='My closet' \
 *   npx tsx scripts/seed-account.ts [accountId]
 *
 * Running it again on the same account RESETS the password, which is also the
 * answer to "I forgot mine" until there is a reset flow.
 */
import { eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { hashPassword } from "@/lib/auth";

async function main() {
  const accountId = process.argv[2]?.trim() || "main";
  const email = process.env.CLOTHER_SEED_EMAIL?.trim().toLowerCase();
  const password = process.env.CLOTHER_SEED_PASSWORD;
  const name = process.env.CLOTHER_SEED_NAME?.trim();

  if (!email || !password) {
    console.error(
      "Set CLOTHER_SEED_EMAIL and CLOTHER_SEED_PASSWORD.\n" +
        "Usage: CLOTHER_SEED_EMAIL=... CLOTHER_SEED_PASSWORD=... npx tsx scripts/seed-account.ts [accountId]",
    );
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("That password is under 8 characters; signup would reject it too.");
    process.exit(1);
  }

  const db = await getDb();
  const passwordHash = await hashPassword(password);
  const now = Math.floor(Date.now() / 1000);

  const [existing] = await db
    .select()
    .from(t.accounts)
    .where(eq(t.accounts.id, accountId))
    .limit(1);

  if (existing) {
    await db
      .update(t.accounts)
      .set({ email, passwordHash, ...(name ? { name } : {}) })
      .where(eq(t.accounts.id, accountId));
    console.log(`updated account "${accountId}" (${existing.name}) — email set, password reset`);
  } else {
    const id = accountId === "new" ? nanoid(12) : accountId;
    await db.insert(t.accounts).values({
      id,
      name: name ?? email,
      email,
      passwordHash,
      trains: 1,
      outfitsBeta: 1,
      createdAt: now,
    });
    console.log(`created account "${id}"`);
  }

  /*
   * Count what this account can now see, because "the password worked" and "the
   * wardrobe is there" are different claims and only the second one matters.
   */
  const [row] = await db
    .select({ garments: sql<number>`count(*)` })
    .from(t.items)
    .where(eq(t.items.accountId, accountId));

  const garments = Number(row?.garments ?? 0);
  console.log(garments ? `it holds ${garments} garments` : "it is empty");

}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
