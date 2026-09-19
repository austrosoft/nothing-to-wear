import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import fs from "node:fs";
import path from "node:path";
import * as schema from "./schema";

export const DATA_DIR = process.env.CLOTHER_DATA_DIR
  ? path.resolve(process.env.CLOTHER_DATA_DIR)
  : path.join(process.cwd(), "data");

const DB_FILE = path.join(DATA_DIR, "clother.db");
const MIGRATIONS_DIR = path.join(process.cwd(), "migrations");

/**
 * Applies every `migrations/*.sql` file that has not run yet, in filename order.
 * Migration files are never edited once applied — add a new one instead.
 *
 * Safe to run from several processes at once, which is not hypothetical: a
 * `next build` fans out across workers and they all open the database, and in
 * dev two concurrent cold requests do the same. Two things make that work —
 * the `timeout` on the client, so a blocked writer waits rather than failing,
 * and the write transaction below, so the "what is still pending" check and
 * the applying of it are one atomic step. Without the transaction both
 * processes read the same empty `_migrations` and both run `001_init`; the
 * loser dies on "table already exists".
 */
async function migrate(client: Client) {
  await client.execute(
    `CREATE TABLE IF NOT EXISTS _migrations (
       name TEXT PRIMARY KEY,
       applied_at INTEGER NOT NULL
     )`,
  );

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const applied = new Set(
    (await client.execute("SELECT name FROM _migrations")).rows.map((r) =>
      String(r.name),
    ),
  );
  // The common case is nothing to do. Check before taking a write lock, so
  // every boot of an up-to-date database stays read-only.
  if (files.every((f) => applied.has(f))) return;

  // "write" is BEGIN IMMEDIATE: it takes the write lock now rather than on
  // first write, so a second process blocks here and then sees the finished
  // work instead of racing into it.
  const tx = await client.transaction("write");
  try {
    const current = new Set(
      (await tx.execute("SELECT name FROM _migrations")).rows.map((r) =>
        String(r.name),
      ),
    );

    for (const file of files) {
      if (current.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      await tx.executeMultiple(sql);
      await tx.execute({
        sql: "INSERT INTO _migrations (name, applied_at) VALUES (?, ?)",
        args: [file, Math.floor(Date.now() / 1000)],
      });
      console.log(`[db] applied migration ${file}`);
    }

    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  } finally {
    tx.close();
  }
}

type DB = LibSQLDatabase<typeof schema>;

// Next dev server re-evaluates modules on hot reload; keep one connection and
// one in-flight migration across reloads.
const globalRef = globalThis as unknown as {
  __clotherDb?: { db: DB; client: Client; ready: Promise<void> };
};

function init() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const client = createClient({
    url: `file:${DB_FILE}`,
    // Local file databases fail a locked operation immediately unless this is
    // set. Concurrent workers and requests are normal here, so wait instead.
    timeout: 10_000,
  });
  const db = drizzle(client, { schema });
  const ready = (async () => {
    await client.execute("PRAGMA foreign_keys = ON");
    await migrate(client);
    await releaseOrphanedLabels(client);
    await bootstrapOwner(client);
    await resetPassword(client);
  })();
  return { db, client, ready };
}

/**
 * Gives the owner's account a login on first boot, from the environment.
 *
 * WITHOUT THIS, SHIPPING ACCOUNTS LOCKS HIM OUT OF HIS OWN WARDROBE. His rows
 * carry `account_id = 'main'` and that account has existed since migration 004
 * — with a name, and no credential, because nothing could sign in back then.
 * The deploy that adds a login screen would therefore present one he cannot
 * answer: signing up would make a NEW, empty closet, and his clothes would sit
 * in a row nobody can reach. Running a script on the container is the other fix
 * and it needs shell access to a machine that may just have restarted.
 *
 * ONLY EVER FILLS A BLANK. It refuses to touch an account that already has a
 * password, so leaving the variables set cannot silently reset a password he
 * later changes, and it cannot be used to take over somebody else's account by
 * pointing CLOTHER_OWNER_ACCOUNT at it.
 *
 * The password is read, hashed, and dropped. It is never logged — the line
 * below names the account and the email and stops there — and once he has
 * signed in once, both variables can be deleted from Railway.
 */
async function bootstrapOwner(client: Client) {
  const email = process.env.CLOTHER_OWNER_EMAIL?.trim().toLowerCase();
  const password = process.env.CLOTHER_OWNER_PASSWORD;
  if (!email || !password) return;

  const accountId = process.env.CLOTHER_OWNER_ACCOUNT?.trim() || "main";
  const existing = await client.execute({
    sql: "SELECT id, password_hash FROM accounts WHERE id = ?",
    args: [accountId],
  });
  const row = existing.rows[0] as { password_hash?: string | null } | undefined;
  if (!row) {
    console.warn(
      `[db] CLOTHER_OWNER_* names account "${accountId}", which does not exist`,
    );
    return;
  }
  if (row.password_hash) return; // Already has a login. Never overwrite one.

  // Imported here rather than at the top: auth.ts pulls in the schema and the
  // client, and this module is what those are built on.
  const { hashPassword } = await import("@/lib/auth");
  await client.execute({
    sql: "UPDATE accounts SET email = ?, password_hash = ? WHERE id = ?",
    args: [email, await hashPassword(password), accountId],
  });
  console.log(`[db] gave account "${accountId}" a login as ${email}`);
}

/**
 * Sets one account's password from the environment, ONCE, to get somebody back
 * into their own wardrobe.
 *
 * "I screwed something up and the primary user can't log in anymore." Today an
 * account with a live password hash and a forgotten password is unrecoverable
 * through the app: there is no forgot-password flow (it is deferred, pending a
 * mail sender), and `bootstrapOwner` above only ever fills a BLANK — by
 * design, since that is what stops a lingering variable from silently
 * reverting a password somebody later changed.
 *
 * THIS DELIBERATELY INVERTS THAT RULE, WHICH IS WHY IT IS A SEPARATE FUNCTION
 * AND NOT A FLAG ON THAT ONE. `bootstrapOwner`'s "never overwrite" is the
 * thing keeping it safe to leave configured; folding an override into it would
 * quietly destroy that property. If anyone is ever tempted to merge the two
 * because they look alike: they do the opposite thing, and the difference is
 * the whole point.
 *
 * AN ENVIRONMENT VARIABLE RATHER THAN AN ENDPOINT, for four reasons:
 *   - it needs Railway access, which is the strongest credential in this
 *     system and already his alone — anyone holding it can deploy arbitrary
 *     code, so this widens nothing;
 *   - it leaves no route to find, rate-limit, or forget about;
 *   - it is visible in the deploy log rather than silent;
 *   - it is removed by deleting two variables, which is a thing he can do from
 *     a phone.
 *
 * A STOPGAP, NOT THE FORGOT-PASSWORD FLOW. That one needs a mail sender and is
 * a decision he has not made. This exists because someone is locked out now,
 * and because testers are about to arrive who will forget passwords.
 */
async function resetPassword(client: Client) {
  const who = process.env.CLOTHER_RESET_ACCOUNT?.trim();
  const password = process.env.CLOTHER_RESET_PASSWORD;
  /*
   * THE ADDRESS, BECAUSE THAT IS WHAT ACTUALLY BROKE. The first version of
   * this reset a password only, and the lockout it was written for was not a
   * password: he changed the primary user's email, mistyped it, and the app took it.
   * Her password was fine. The account simply could not be found, because its
   * only handle had become a string nobody could read — and a password-only
   * break-glass fixes nothing when you cannot name the account to point it
   * at.
   *
   * So the account can be named by its ID, which never changes and appears in
   * every log line this file writes, and the address can be corrected in the
   * same pass. Either variable alone is enough to be useful.
   */
  const email = process.env.CLOTHER_RESET_EMAIL?.trim().toLowerCase();
  if (!who || (!password && !email)) return;

  /*
   * Nags on EVERY boot while the variables are set, because the one real
   * hazard here is forgetting them. Left in place, a deploy after she picks
   * her own password would put this one back — and she would have no idea why
   * her password stopped working. The no-op check below makes that harmless
   * until she changes it; this line is what stops it lasting that long.
   */
  console.warn(
    "[db] CLOTHER_RESET_ACCOUNT is set. Delete it, with " +
      "CLOTHER_RESET_PASSWORD and CLOTHER_RESET_EMAIL, once the account is " +
      "back in — left set, a later deploy overwrites whatever password or " +
      "address they choose for themselves.",
  );

  if (password && password.length < 8) {
    console.error(
      "[db] CLOTHER_RESET_PASSWORD is shorter than 8 characters. Refusing.",
    );
    return;
  }
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    console.error("[db] CLOTHER_RESET_EMAIL is not an address. Refusing.");
    return;
  }

  /*
   * By email or by account id, because the person typing it knows an address
   * and the logs speak in ids. Email first and case-insensitively, since that
   * is what he will reach for.
   */
  const found = await client.execute({
    sql: "SELECT id, email, password_hash FROM accounts WHERE lower(email) = lower(?) OR id = ?",
    args: [who, who],
  });
  const row = found.rows[0] as
    | { id?: string; email?: string | null; password_hash?: string | null }
    | undefined;

  /*
   * LOUD, not silent. A typo here would otherwise do nothing at all while
   * looking exactly like success — and he would delete the variables believing
   * it had worked, leaving her still locked out.
   */
  if (!row?.id) {
    console.error(
      `[db] CLOTHER_RESET_ACCOUNT does not match any account. Nothing was changed. ` +
        `It takes an email address or an account id.`,
    );
    return;
  }

  const { hashPassword, verifyPassword } = await import("@/lib/auth");

  /*
   * Already in the state asked for, so this is a redeploy with the variables
   * still set. Doing nothing is both correct and what keeps live sessions
   * alive across a deploy.
   */
  const passwordSettled =
    !password ||
    (!!row.password_hash &&
      (await verifyPassword(password, row.password_hash)));
  const emailSettled = !email || row.email?.toLowerCase() === email;
  if (passwordSettled && emailSettled) {
    console.log(`[db] account "${row.id}" is already as asked — nothing to do`);
    return;
  }

  /*
   * The address already belongs to somebody else, which is exactly what can
   * happen while correcting a mistyped one. Refused LOUDLY: `accounts.email`
   * is UNIQUE, so the update would throw here — inside the boot path — and
   * take the whole app down with it. An app that will not start is a worse
   * outcome than an account that is still lost.
   */
  if (email) {
    const clash = await client.execute({
      sql: "SELECT id FROM accounts WHERE lower(email) = ? AND id != ?",
      args: [email, row.id],
    });
    if (clash.rows.length) {
      console.error(
        `[db] CLOTHER_RESET_EMAIL already belongs to account ` +
          `"${String(clash.rows[0].id)}". Nothing was changed.`,
      );
      return;
    }
  }

  const sets: string[] = [];
  const args: (string | number)[] = [];
  if (password) {
    sets.push("password_hash = ?");
    args.push(await hashPassword(password));
  }
  if (email) {
    sets.push("email = ?");
    args.push(email);
  }
  args.push(row.id);
  await client.execute({
    sql: `UPDATE accounts SET ${sets.join(", ")} WHERE id = ?`,
    args,
  });

  /*
   * Every session for that account dies, the same rule `/api/password` lives
   * by: a password is reset when access is in doubt, so leaving anybody signed
   * in on the old one is the outcome it must not produce. Nobody loses
   * anything here in practice — an account that cannot log in has no live
   * session to lose.
   */
  /*
   * Only a PASSWORD change ends sessions. Correcting a mistyped address is
   * housekeeping, not a credential in doubt — and signing her phone out over
   * it would be a punishment, the same distinction `/api/account` already
   * draws between changing your details and changing your password.
   */
  const killed = password
    ? await client.execute({
        sql: "DELETE FROM sessions WHERE account_id = ?",
        args: [row.id],
      })
    : { rowsAffected: 0 };

  /*
   * The id, never the email, and never the password. The address adds nothing
   * to a line whose whole job is to say WHICH account this touched, and these
   * lines sit in Railway's log store outside the data directory.
   */
  console.log(
    `[db] account "${row.id}": ` +
      [
        password &&
          `password reset, ${Number(killed.rowsAffected ?? 0)} session(s) ended`,
        email && "address corrected",
      ]
        .filter(Boolean)
        .join("; "),
  );
}

/**
 * Frees garments that were being read when the process died.
 *
 * The labelling queue lives in memory: a job is a promise held in a module-level
 * map. So when the container restarts — a deploy, a crash, an OOM kill — every
 * row still marked `pending` is orphaned by definition. Nothing is reading them
 * and nothing ever will, but the closet goes on saying "Reading" and the
 * progress bar goes on polling, for ever.
 *
 * That is the exact failure this whole design was meant to avoid: a spinner
 * that never resolves does not read as "the AI is working", it reads as "the
 * app is broken". And on this project production redeploys several times a
 * day, so a garment photographed at the wrong moment would hit it often.
 *
 * `failed` rather than re-enqueued, deliberately. Re-enqueueing would fire a
 * batch of paid model calls at boot, unasked, and a deploy loop would multiply
 * it. `failed` is visible, honest, and retryable by a person who can see what
 * it is going to cost.
 *
 * This assumes ONE instance, which is what this service runs. With replicas,
 * a boot would cancel another instance's live work, and this would need a
 * heartbeat or an owner column instead.
 */
async function releaseOrphanedLabels(client: ReturnType<typeof createClient>) {
  try {
    const result = await client.execute(
      "UPDATE items SET label_state = 'failed' WHERE label_state = 'pending'",
    );
    const freed = Number(result.rowsAffected ?? 0);
    if (freed > 0)
      console.log(`[db] released ${freed} garment(s) orphaned mid-labelling`);
  } catch (err) {
    // Never block the app from starting over bookkeeping.
    console.warn("[db] could not release orphaned labels:", err);
  }
}

globalRef.__clotherDb ??= init();

export const db = globalRef.__clotherDb.db;
export const sqlClient = globalRef.__clotherDb.client;

/** Await before the first query in any request path. */
export const dbReady = globalRef.__clotherDb.ready;

/** Convenience: awaits migrations, then hands back the typed client. */
export async function getDb(): Promise<DB> {
  await dbReady;
  return db;
}

export { schema };
