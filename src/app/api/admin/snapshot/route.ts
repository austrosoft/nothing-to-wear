import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@libsql/client";
import { DATA_DIR } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * TEMPORARY. Streams the whole closet — database and photos — to the one
 * caller holding CLOTHER_SNAPSHOT_TOKEN, so a throwaway Railway copy can run
 * the alpha-13 real-model test on real data. Dominik approved it on 30 Sep
 * ("Temporary export") on the condition it leaves in the same ship that
 * follows the test. Delete this file then; it is not a feature.
 *
 * Unset token, or a wrong one: 404, the same answer as a route that does not
 * exist.
 *
 * ONE CLOSET, NEVER THE DATABASE. What leaves is the account named by
 * CLOTHER_SNAPSHOT_ACCOUNT (the primary user's, `main`, which is what he offered) —
 * every other account's rows, every session, and every photo that is not hers
 * are deleted from the copy before a byte is sent. Invitees he has not met
 * never leave this deployment. Unset account: 404, like an unset token.
 */
function tokenMatches(given: string | null): boolean {
  const want = process.env.CLOTHER_SNAPSHOT_TOKEN?.trim();
  if (!want || want.length < 32 || !given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(want).digest();
  return timingSafeEqual(a, b);
}

/** Deletes everything in the copy that is not `account`'s. Returns her image ids. */
async function scopeToAccount(dbFile: string, account: string): Promise<Set<string>> {
  const db = createClient({ url: `file:${dbFile}` });
  try {
    const tables = (
      await db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    ).rows.map((r) => String(r.name));
    for (const table of tables) {
      const cols = (await db.execute(`PRAGMA table_info("${table}")`)).rows.map(
        (r) => String(r.name),
      );
      if (cols.includes("account_id")) {
        await db.execute({
          sql: `DELETE FROM "${table}" WHERE account_id IS NOT ?`,
          args: [account],
        });
      }
    }
    await db.execute({ sql: "DELETE FROM accounts WHERE id IS NOT ?", args: [account] });
    // Not hers to carry, or not needed on a copy: live logins, the dead
    // single-row profile, body photos, alert throttles.
    for (const table of ["sessions", "profile", "body_photos", "label_alerts"]) {
      if (tables.includes(table)) await db.execute(`DELETE FROM "${table}"`);
    }
    // Join tables have no account_id; drop rows whose parent just went.
    await db.execute("DELETE FROM item_images WHERE item_id NOT IN (SELECT id FROM items)");
    await db.execute("DELETE FROM outfit_items WHERE outfit_id NOT IN (SELECT id FROM outfits)");
    const kept = (await db.execute("SELECT id FROM images")).rows.map((r) => String(r.id));
    await db.execute("VACUUM");
    return new Set(kept);
  } finally {
    db.close();
  }
}

export async function GET(req: Request) {
  const account = process.env.CLOTHER_SNAPSHOT_ACCOUNT?.trim();
  if (!account || !tokenMatches(req.headers.get("x-snapshot-token"))) {
    return new Response("Not found", { status: 404 });
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), "clother-export-"));
  const dbCopy = path.join(work, "clother.db");
  const client = createClient({
    url: `file:${path.join(DATA_DIR, "clother.db")}`,
    timeout: 10_000,
  });
  try {
    // VACUUM INTO: consistent while she may be writing, same as backup.ts.
    await client.execute({ sql: "VACUUM INTO ?", args: [dbCopy] });
  } finally {
    client.close();
  }

  const images = await scopeToAccount(dbCopy, account);

  // Renditions are `<image id>.<variant>.<ext>`, flat in uploads/.
  const uploads = path.join(DATA_DIR, "uploads");
  const files = fs.existsSync(uploads)
    ? fs.readdirSync(uploads).filter((f) => images.has(f.split(".")[0]))
    : [];
  const list = path.join(work, "files.txt");
  fs.writeFileSync(list, files.map((f) => `uploads/${f}\n`).join(""));
  const args = ["-cf", "-", "-C", work, "clother.db", "-C", DATA_DIR, "-T", list];
  // Uncompressed: the bytes are JPEGs and WebPs, gzip only costs CPU.
  const tar = spawn("tar", args, { stdio: ["ignore", "pipe", "inherit"] });
  const cleanup = () => fs.rmSync(work, { recursive: true, force: true });
  tar.on("close", (code) => {
    cleanup();
    console.log(`[snapshot] export finished code=${code}`);
  });
  console.log(
    `[snapshot] export started account=${account} images=${images.size} files=${files.length}`,
  );

  return new Response(Readable.toWeb(tar.stdout) as ReadableStream, {
    headers: {
      "content-type": "application/x-tar",
      "cache-control": "no-store",
    },
  });
}
