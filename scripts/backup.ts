/**
 * Back up and restore the whole closet — the SQLite database and every photo.
 *
 *   npx tsx scripts/backup.ts snapshot [dir]   write a snapshot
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

/** A consistent copy of the database plus every rendition, as one tarball. */
export async function snapshot(outDir = path.join(DATA_DIR, "backups")): Promise<string> {
  fs.mkdirSync(outDir, { recursive: true });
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
  const items = await client.execute("SELECT id, name, category FROM items ORDER BY id");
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
  console.log(`  before:  ${before.items.length} items, ${before.images.length} images, ${before.files.length} files`);
  if (before.items.length === 0) {
    throw new Error("Refusing to drill against an empty closet — it would prove nothing.");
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
  console.log(`  snapshot taken during ${200} concurrent writes: ${path.basename(archive)}`);

  // Destroy. This is the part that makes it a drill rather than a file.
  fs.rmSync(DB_FILE, { force: true });
  fs.rmSync(`${DB_FILE}-wal`, { force: true });
  fs.rmSync(`${DB_FILE}-shm`, { force: true });
  fs.rmSync(UPLOADS, { recursive: true, force: true });
  console.log("  destroyed: database and uploads deleted");

  await restore(archive);
  const after = await census();
  console.log(`  after:   ${after.items.length} items, ${after.images.length} images, ${after.files.length} files`);

  const problems: string[] = [];
  if (!same(before.items, after.items)) problems.push("items differ");
  if (!same(before.images, after.images)) problems.push("images differ");
  if (!same(before.files, after.files)) problems.push("uploaded files differ");

  if (problems.length) {
    console.error(`\nDRILL FAILED: ${problems.join("; ")}`);
    process.exit(1);
  }
  console.log("\nDrill passed: destroyed and restored, every item, image and file back.");
}

/*
 * Only dispatch when this file is the program being run.
 *
 * Without the guard, `import { snapshot } from "./scripts/backup"` executed the
 * CLI below on import — taking an unasked-for snapshot and then calling
 * process.exit, which silently killed the importing process. Found by writing a
 * test that imported it.
 */
const invokedDirectly = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));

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
