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
 */
async function migrate(client: Client) {
  await client.execute(
    `CREATE TABLE IF NOT EXISTS _migrations (
       name TEXT PRIMARY KEY,
       applied_at INTEGER NOT NULL
     )`,
  );
  const applied = new Set(
    (await client.execute("SELECT name FROM _migrations")).rows.map((r) => String(r.name)),
  );

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    // executeMultiple runs the whole file; libsql wraps it in an implicit
    // transaction so a failing migration leaves nothing half-applied.
    await client.executeMultiple(sql);
    await client.execute({
      sql: "INSERT INTO _migrations (name, applied_at) VALUES (?, ?)",
      args: [file, Math.floor(Date.now() / 1000)],
    });
    console.log(`[db] applied migration ${file}`);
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
  const client = createClient({ url: `file:${DB_FILE}` });
  const db = drizzle(client, { schema });
  const ready = (async () => {
    await client.execute("PRAGMA foreign_keys = ON");
    await migrate(client);
  })();
  return { db, client, ready };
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
