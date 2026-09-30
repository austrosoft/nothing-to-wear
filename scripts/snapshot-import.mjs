/**
 * TEMPORARY, test copy only. Runs before `npm start` on the throwaway
 * `clother-test` Railway service: if this data directory has no database yet,
 * pull the live closet from /api/admin/snapshot and unpack it here. A copy
 * that already has a database is left alone, so a redeploy never clobbers the
 * test run. Remove with the export route after the alpha-13 test.
 *
 *   CLOTHER_SNAPSHOT_FROM   https://<live host>/api/admin/snapshot
 *   CLOTHER_SNAPSHOT_TOKEN  the same token the live service holds
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";

const from = process.env.CLOTHER_SNAPSHOT_FROM?.trim();
const token = process.env.CLOTHER_SNAPSHOT_TOKEN?.trim();
const dataDir = path.resolve(process.env.CLOTHER_DATA_DIR || "data");

if (!from || !token) process.exit(0);
if (fs.existsSync(path.join(dataDir, "clother.db"))) {
  console.log("[snapshot] database already present, import skipped");
  process.exit(0);
}

fs.mkdirSync(dataDir, { recursive: true });
const started = Date.now();
const res = await fetch(from, { headers: { "x-snapshot-token": token } });
if (!res.ok || !res.body) {
  console.error(`[snapshot] import failed: HTTP ${res.status}`);
  process.exit(1);
}
const tar = spawn("tar", ["-xf", "-", "-C", dataDir], {
  stdio: ["pipe", "inherit", "inherit"],
});
Readable.fromWeb(res.body).pipe(tar.stdin);
const code = await new Promise((r) => tar.on("close", r));
if (code !== 0) {
  // Leave nothing half-unpacked behind, or the next boot skips the import.
  fs.rmSync(path.join(dataDir, "clother.db"), { force: true });
  console.error(`[snapshot] import failed: tar exited ${code}`);
  process.exit(1);
}
console.log(`[snapshot] imported in ${Math.round((Date.now() - started) / 1000)}s`);
