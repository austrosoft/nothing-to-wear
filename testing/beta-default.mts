/**
 * beta-default: migration 020 puts every account that NEVER touched the switch
 * on the new stylist — and leaves every account that did exactly where she
 * left it. Replayed FROM THE FILE (the label-retry pattern), so this cannot
 * keep passing after somebody edits the real migration.
 *
 * No server, no key:  npx tsx testing/beta-default.mts
 */
import { readFileSync, rmSync } from "node:fs";

const DIR = "/tmp/clother-beta-default";
rmSync(DIR, { recursive: true, force: true });
process.env.CLOTHER_DATA_DIR = DIR;
process.env.CLOTHER_ACCOUNT = "main";

const { getDb, sqlClient } = await import("@/lib/db");
const { switchSummary } = await import("@/lib/stylist-version");
await getDb(); // every migration, 020 included, on an empty database

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
};

const now = Math.floor(Date.now() / 1000);
const account = (id: string, version: string) =>
  sqlClient.execute({ sql: "insert into accounts (id, name, stylist_version, created_at) values (?, ?, ?, ?)", args: [id, id, version, now] });
const flip = (id: string, to: string, source: string, at = now - 60) =>
  sqlClient.execute({
    sql: "insert into stylist_events (account_id, session_id, version, event, created_at) values (?, ?, ?, 'version.switch', ?)",
    args: [id, `switch-${source}`, to, at],
  });

// Four accounts from before 30 Sep.
await account("untouched", "classic");
await account("chose-classic", "classic");
await flip("chose-classic", "alpha", "header");
await flip("chose-classic", "classic", "header");
await account("on-alpha", "alpha");
await flip("on-alpha", "alpha", "account");
await account("tried-and-left", "classic");
await flip("tried-and-left", "classic", "account");

const migration = readFileSync(new URL("../migrations/020_new_stylist_default.sql", import.meta.url), "utf8");
await sqlClient.executeMultiple(migration);

const version = async (id: string) => (await sqlClient.execute({ sql: "select stylist_version v from accounts where id = ?", args: [id] })).rows[0].v;
const defaults = async (id: string) =>
  Number((await sqlClient.execute({ sql: "select count(*) n from stylist_events where account_id = ? and session_id = 'switch-default'", args: [id] })).rows[0].n);

check("an account that never touched the switch moves to the new stylist", (await version("untouched")) === "alpha");
check("…with one version.switch row, source 'default'", (await defaults("untouched")) === 1);
check("one that switched to classic stays on classic", (await version("chose-classic")) === "classic" && (await defaults("chose-classic")) === 0);
check("one that switched to classic without ever trying the new one stays too", (await version("tried-and-left")) === "classic");
check("one already on the new stylist stays, with no default row", (await version("on-alpha")) === "alpha" && (await defaults("on-alpha")) === 0);

await sqlClient.executeMultiple(migration);
check("replaying it changes nothing (no second default row)", (await defaults("untouched")) === 1);

const summary = await switchSummary();
check(
  "/admin: the default is not an opt-in — opted in 2 (header, account), on by default counted apart",
  summary.optedIn === 2 && summary.onByDefault >= 1 && summary.bySource.default >= 1,
  JSON.stringify({ optedIn: summary.optedIn, onByDefault: summary.onByDefault, bySource: summary.bySource }),
);
// A revert from the default is the signal: switch "untouched" back.
await flip("untouched", "classic", "header", now + 60);
const after = await switchSummary();
check("a revert from the default is counted as one", after.backFromDefault === 1, JSON.stringify(after));

console.log(failed ? `\n${failed} failed` : "\nall good");
process.exit(failed ? 1 : 0);
