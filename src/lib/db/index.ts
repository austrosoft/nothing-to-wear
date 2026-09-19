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
    (await client.execute("SELECT name FROM _migrations")).rows.map((r) => String(r.name)),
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
      (await tx.execute("SELECT name FROM _migrations")).rows.map((r) => String(r.name)),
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
    console.warn(`[db] CLOTHER_OWNER_* names account "${accountId}", which does not exist`);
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
    if (freed > 0) console.log(`[db] released ${freed} garment(s) orphaned mid-labelling`);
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
