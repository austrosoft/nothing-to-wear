/**
 * Back up and restore the whole closet — the SQLite database and every photo.
 *
 *   npx tsx scripts/backup.ts snapshot [dir]   write a snapshot
 *
 * Snapshots go to CLOTHER_BACKUP_DIR, or to DATA_DIR/backups with a warning —
 * see BACKUP_DIR below for why that default is a problem rather than a choice.
 * The newest CLOTHER_BACKUP_RETAIN (7) are kept and older ones are deleted;
 * unpruned, a tarball of the database and every photo fills the volume the
 * closet lives on, which is the outage backups exist to prevent.
 *   npx tsx scripts/backup.ts restore <file>   restore one
 *   npx tsx scripts/backup.ts drill            snapshot, destroy, restore, verify
 *
 * `drill` is the one that matters. A backup nobody has restored is not a
 * backup, it is a file — so the drill deliberately destroys the live data and
 * puts it back, and fails loudly if what comes back is not what went in.
 *
 * On the live database it uses `VACUUM INTO`, which produces a consistent copy
 * while writes are still happening. Copying `clother.db` with `cp` is the
 * obvious thing and it is wrong: a copy taken mid-write can be torn across the
 * database and its -wal/-shm sidecars.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createClient } from "@libsql/client";
import { DATA_DIR } from "@/lib/db";

const UPLOADS = path.join(DATA_DIR, "uploads");
const DB_FILE = path.join(DATA_DIR, "clother.db");

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

/**
 * Where snapshots go, and the default is the honest problem.
 *
 * `CLOTHER_BACKUP_DIR` names somewhere off the volume. Unset, snapshots land
 * in `DATA_DIR/backups` — inside the very thing they protect. Lose the Railway
 * volume and the wardrobe and every backup of it go together; the drill proves
 * they restore, and cannot prove they exist anywhere the failure does not
 * reach.
 *
 * It WARNS rather than refusing. Refusing would mean the one command that
 * makes a backup fails by default, which is a strange way to end up with more
 * backups — and it would break `drill`, whose whole job is to be easy to run
 * on the machine holding the data.
 */
const BACKUP_DIR =
  process.env.CLOTHER_BACKUP_DIR?.trim() || path.join(DATA_DIR, "backups");

/**
 * How many snapshots to keep. THIS IS THE PART THAT PREVENTS AN OUTAGE, not a
 * tidiness feature: a snapshot is the database plus every photo, so on a
 * wardrobe of a few hundred garments each one is comparable in size to the
 * closet itself. Written to the volume the closet lives on and never pruned,
 * they fill it — and a full volume is SQLite failing to write, mid-session, on
 * the database with his wardrobe in it. The thing backups exist to prevent,
 * caused by the backups.
 */
const RETAIN = Number(process.env.CLOTHER_BACKUP_RETAIN ?? 7);

/**
 * Only ever a file this script wrote, in the directory it was pointed at.
 *
 * Matched exactly rather than by extension, because `outDir` can be anywhere a
 * person names — including a folder with other archives in it — and a pruner
 * that deletes by "*.tar.gz" in a directory somebody chose is a pruner that
 * one day deletes something else entirely.
 */
const SNAPSHOT_NAME = /^clother-\d{4}-\d{2}-\d{2}T[\d-]{8}\.tar\.gz$/;

/**
 * Drop the oldest snapshots past `RETAIN`, newest kept.
 *
 * Never touches the one just written — it is the newest — and never anything
 * it did not write. Reports what it removed: a backup disappearing silently is
 * how somebody later discovers the history is shorter than they thought.
 */
export function prune(outDir: string, keep = RETAIN): string[] {
  if (!Number.isFinite(keep) || keep < 1) return [];
  const mine = fs
    .readdirSync(outDir)
    .filter((name) => SNAPSHOT_NAME.test(name))
    .sort();
  const stale = mine.slice(0, Math.max(0, mine.length - keep));
  for (const name of stale) fs.rmSync(path.join(outDir, name), { force: true });
  return stale;
}

/** A consistent copy of the database plus every rendition, as one tarball. */
export async function snapshot(outDir = BACKUP_DIR): Promise<string> {
  fs.mkdirSync(outDir, { recursive: true });

  if (path.resolve(outDir).startsWith(path.resolve(DATA_DIR) + path.sep)) {
    console.warn(
      `! Writing backups INSIDE the data directory (${outDir}).\n` +
        "! They share a failure with what they protect: lose the volume and\n" +
        "! the wardrobe and every backup of it go together. Set\n" +
        "! CLOTHER_BACKUP_DIR to somewhere else, and turn on Railway's own\n" +
        "! volume backups, which is a dashboard setting.",
    );
  }

  const work = fs.mkdtempSync(path.join(outDir, ".work-"));

  try {
    const dbCopy = path.join(work, "clother.db");
    // VACUUM INTO, not a file copy: consistent without stopping writers.
    const client = createClient({ url: `file:${DB_FILE}`, timeout: 10_000 });
    await client.execute({ sql: "VACUUM INTO ?", args: [dbCopy] });
    client.close();

    if (fs.existsSync(UPLOADS)) {
      fs.cpSync(UPLOADS, path.join(work, "uploads"), { recursive: true });
    } else {
      fs.mkdirSync(path.join(work, "uploads"), { recursive: true });
    }

    const out = path.join(outDir, `clother-${stamp()}.tar.gz`);
    execFileSync("tar", ["-czf", out, "-C", work, "clother.db", "uploads"]);

    // After the write, so a failed snapshot never costs a good one.
    const dropped = prune(outDir);
    if (dropped.length) {
      console.log(
        `Pruned ${dropped.length} older snapshot(s), keeping ${RETAIN}.`,
      );
    }
    return out;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Replaces the live database and uploads with the contents of a snapshot. */
export async function restore(archive: string): Promise<void> {
  if (!fs.existsSync(archive)) throw new Error(`No such snapshot: ${archive}`);
  const work = fs.mkdtempSync(path.join(path.dirname(archive), ".restore-"));
  try {
    execFileSync("tar", ["-xzf", archive, "-C", work]);

    fs.mkdirSync(DATA_DIR, { recursive: true });
    // The -wal and -shm sidecars belong to the database being replaced. Leaving
    // them next to a restored file invites SQLite to replay a journal that
    // describes different data.
    for (const sidecar of ["clother.db-wal", "clother.db-shm"]) {
      fs.rmSync(path.join(DATA_DIR, sidecar), { force: true });
    }
    fs.copyFileSync(path.join(work, "clother.db"), DB_FILE);

    fs.rmSync(UPLOADS, { recursive: true, force: true });
    fs.cpSync(path.join(work, "uploads"), UPLOADS, { recursive: true });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** What a closet contains, in a form two snapshots can be compared by. */
async function census() {
  const client = createClient({ url: `file:${DB_FILE}`, timeout: 10_000 });
  const items = await client.execute(
    "SELECT id, name, category FROM items ORDER BY id",
  );
  const images = await client.execute("SELECT id FROM images ORDER BY id");
  client.close();
  const files = fs.existsSync(UPLOADS) ? fs.readdirSync(UPLOADS).sort() : [];
  return {
    items: items.rows.map((r) => `${r.id}:${r.name}:${r.category}`),
    images: images.rows.map((r) => String(r.id)),
    files,
  };
}

function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function drill() {
  console.log(`Data directory: ${DATA_DIR}`);

  const before = await census();
  console.log(
    `  before:  ${before.items.length} items, ${before.images.length} images, ${before.files.length} files`,
  );
  if (before.items.length === 0) {
    throw new Error(
      "Refusing to drill against an empty closet — it would prove nothing.",
    );
  }

  // Snapshot WHILE a write is in flight. A quiet database is the easy case and
  // not the one that loses data.
  const client = createClient({ url: `file:${DB_FILE}`, timeout: 10_000 });
  const churn = (async () => {
    for (let i = 0; i < 200; i++) {
      await client.execute({
        sql: "UPDATE items SET notes = ? WHERE id = (SELECT id FROM items LIMIT 1)",
        args: [`drill-${i}`],
      });
    }
  })();

  const archive = await snapshot();
  await churn;
  client.close();
  console.log(
    `  snapshot taken during ${200} concurrent writes: ${path.basename(archive)}`,
  );

  // Destroy. This is the part that makes it a drill rather than a file.
  fs.rmSync(DB_FILE, { force: true });
  fs.rmSync(`${DB_FILE}-wal`, { force: true });
  fs.rmSync(`${DB_FILE}-shm`, { force: true });
  fs.rmSync(UPLOADS, { recursive: true, force: true });
  console.log("  destroyed: database and uploads deleted");

  await restore(archive);
  const after = await census();
  console.log(
    `  after:   ${after.items.length} items, ${after.images.length} images, ${after.files.length} files`,
  );

  const problems: string[] = [];
  if (!same(before.items, after.items)) problems.push("items differ");
  if (!same(before.images, after.images)) problems.push("images differ");
  if (!same(before.files, after.files)) problems.push("uploaded files differ");

  if (problems.length) {
    console.error(`\nDRILL FAILED: ${problems.join("; ")}`);
    process.exit(1);
  }
  console.log(
    "\nDrill passed: destroyed and restored, every item, image and file back.",
  );
}

/*
 * Only dispatch when this file is the program being run.
 *
 * Without the guard, `import { snapshot } from "./scripts/backup"` executed the
 * CLI below on import — taking an unasked-for snapshot and then calling
 * process.exit, which silently killed the importing process. Found by writing a
 * test that imported it.
 */
const invokedDirectly =
  process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));

if (invokedDirectly) {
  const [cmd, arg] = process.argv.slice(2);
  const run =
    cmd === "restore"
      ? () => restore(arg!).then(() => console.log(`Restored from ${arg}`))
      : cmd === "drill"
        ? drill
        : () => snapshot(arg).then((f) => console.log(f));

  run().then(
    () => process.exit(0),
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
