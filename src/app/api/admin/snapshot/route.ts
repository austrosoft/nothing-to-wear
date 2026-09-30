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
 * exist. `backups/` is left out — it is only more copies of the same closet.
 */
function tokenMatches(given: string | null): boolean {
  const want = process.env.CLOTHER_SNAPSHOT_TOKEN?.trim();
  if (!want || want.length < 32 || !given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(want).digest();
  return timingSafeEqual(a, b);
}

export async function GET(req: Request) {
  if (!tokenMatches(req.headers.get("x-snapshot-token"))) {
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

  const args = ["-cf", "-", "-C", work, "clother.db"];
  if (fs.existsSync(path.join(DATA_DIR, "uploads"))) {
    args.push("-C", DATA_DIR, "uploads");
  }
  // Uncompressed: the bytes are JPEGs and WebPs, gzip only costs CPU.
  const tar = spawn("tar", args, { stdio: ["ignore", "pipe", "inherit"] });
  const cleanup = () => fs.rmSync(work, { recursive: true, force: true });
  tar.on("close", (code) => {
    cleanup();
    console.log(`[snapshot] export finished code=${code}`);
  });
  console.log("[snapshot] export started");

  return new Response(Readable.toWeb(tar.stdout) as ReadableStream, {
    headers: {
      "content-type": "application/x-tar",
      "cache-control": "no-store",
    },
  });
}
