/**
 * The /admin "Stylist" numbers: per version, sessions, share saved, and the
 * median rounds and time to the first save. Hand-built events, so the answer
 * is known before the query runs. No server, no key.
 *
 *   npx tsx testing/stylist-events.mts
 */
import { rmSync } from "node:fs";

const DIR = "/tmp/clother-stylist-events";
rmSync(DIR, { recursive: true, force: true });
process.env.CLOTHER_DATA_DIR = DIR;

const { getDb } = await import("@/lib/db");
const t = await import("@/lib/db/schema");
const { stylistSummary } = await import("@/lib/stylist-events");

const db = await getDb();
let n = 0;
const ev = (sessionId: string, version: string, event: string, round: number, ms: number) =>
  db.insert(t.stylistEvents).values({
    accountId: "main", sessionId, version, event, round, ms, createdAt: ++n,
  } as never);

// classic: three sessions — saved at round 1 in 4s, saved at round 3 in 20s, abandoned.
await ev("c1", "classic", "session.start", 1, 0);
await ev("c1", "classic", "look.saved", 1, 4000);
await ev("c2", "classic", "session.start", 1, 0);
await ev("c2", "classic", "look.saved", 3, 20000);
await ev("c2", "classic", "look.saved", 4, 30000); // a second save: the FIRST counts
await ev("c3", "classic", "session.start", 1, 0);
await ev("c3", "classic", "session.abandon", 2, 9000);
// alpha: one session, saved at round 2 in 12s.
await ev("a1", "alpha", "session.start", 1, 0);
await ev("a1", "alpha", "look.saved", 2, 12000);

const [classic, alpha] = await stylistSummary();
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
check("classic: 3 sessions, 2 saved", classic.sessions === 3 && classic.saved === 2, JSON.stringify(classic));
check("classic: median rounds to FIRST save is 2 (1 and 3)", classic.medianRoundsToSave === 2);
check("classic: median time to first save is 12s (4 and 20)", classic.medianMsToSave === 12000);
check("alpha is counted apart from classic", alpha.sessions === 1 && alpha.saved === 1 && alpha.medianRoundsToSave === 2);
console.log(failures ? `\n${failures} failed` : "\nall good");
process.exit(failures ? 1 : 0);
