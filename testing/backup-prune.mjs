/**
 * Backups must not become the outage they exist to prevent.
 *
 * `snapshot()` wrote to `DATA_DIR/backups` — inside the Railway volume holding
 * the closet — and nothing ever deleted one. A snapshot is the database plus
 * EVERY photo, so on a real wardrobe each one is comparable in size to the
 * closet itself. Unpruned they fill the volume, and a full volume is SQLite
 * failing to write, mid-session, on the database with his wardrobe in it.
 *
 * THE ASSERTIONS THAT MATTER ARE THE ONES ABOUT NOT DELETING, because a
 * pruner is a thing that removes data and the failure mode is silent:
 *
 *   1. It only ever removes files it wrote. `outDir` can be anywhere a person
 *      names, including a folder with other archives in it, so a pruner that
 *      matches "*.tar.gz" is one that eventually eats something else.
 *   2. It never removes the snapshot just taken.
 *   3. `RETAIN` files survive, and they are the NEWEST ones.
 *
 * Runs the real `prune` over a real directory. No server, no browser, no
 * database — and deliberately not over the live data directory.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prune-"));

// Ten snapshots, oldest first, named exactly as snapshot() names them.
const made = [];
for (let d = 1; d <= 10; d++) {
  const name = `clother-2026-09-${String(d).padStart(2, "0")}T12-00-00.tar.gz`;
  fs.writeFileSync(path.join(dir, name), "x");
  made.push(name);
}

// Things this script did not write, and must not touch. The first two are the
// trap: a same-extension archive and a backup somebody made by hand.
const bystanders = [
  "wardrobe-photos-2024.tar.gz",
  "clother-manual-before-the-migration.tar.gz",
  "notes.txt",
];
for (const name of bystanders) fs.writeFileSync(path.join(dir, name), "x");

const probe = `
import { prune } from "@/../scripts/backup";
console.log("RESULT " + JSON.stringify(prune(${JSON.stringify(dir)}, 7)));
`;
fs.writeFileSync("scripts/_prune-probe.mts", probe);
let removed = [];
try {
  const out = execFileSync("npx", ["tsx", "scripts/_prune-probe.mts"], { encoding: "utf8" });
  removed = JSON.parse(out.match(/^RESULT (.*)$/m)[1]);
} finally {
  fs.unlinkSync("scripts/_prune-probe.mts");
}

const left = fs.readdirSync(dir).sort();

check("it keeps the number it says", made.filter((n) => left.includes(n)).length === 7, `${made.filter((n) => left.includes(n)).length} of 10 kept`);
check(
  "and the ones it keeps are the newest",
  left.includes("clother-2026-09-10T12-00-00.tar.gz") &&
    !left.includes("clother-2026-09-01T12-00-00.tar.gz"),
  `removed ${removed.length}`,
);
check(
  "the newest is never removed — it is the one just written",
  !removed.includes("clother-2026-09-10T12-00-00.tar.gz"),
);
check(
  "another archive in the same folder survives",
  left.includes("wardrobe-photos-2024.tar.gz"),
  "a pruner matching *.tar.gz in a directory somebody chose eats their data",
);
check(
  "and so does a hand-made backup with our own prefix",
  left.includes("clother-manual-before-the-migration.tar.gz"),
  "the name is matched exactly, not by prefix",
);
check("and a file that is not an archive at all", left.includes("notes.txt"));

/* ---------------------------------------------------------------- *
 * The default location is still called out
 * ---------------------------------------------------------------- */

// Asserted on the source: the warning fires on a path this test cannot create
// without a live DATA_DIR, and its absence is exactly the silent regression.
const src = fs.readFileSync("scripts/backup.ts", "utf8");
check(
  "an override for where backups go exists",
  src.includes("CLOTHER_BACKUP_DIR"),
  "without one there is nowhere else to put them",
);
check(
  "and writing inside the data directory says so out loud",
  /console\.warn/.test(src) && /share a failure/.test(src),
  "the drill must keep working, so it warns rather than refusing",
);

fs.rmSync(dir, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
process.exit(fails.length ? 1 : 0);
