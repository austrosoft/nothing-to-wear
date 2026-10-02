/**
 * /admin → Activity: last active per account, and per-day counts of garments
 * added, stylist runs, looks saved and wears logged. Hand-built rows at known
 * instants, so every number is known before the query runs. No server, no key.
 *
 * Three things with teeth:
 *   1. The counts — per account (today, 7 days) and per day (14, zeros kept),
 *      including rows that must NOT count (non-start stylist events, a row
 *      from day 15, a row from tomorrow).
 *   2. Isolation — every garment name, outfit name, wear note and stylist
 *      occasion written here is a marker, and none of them may appear in the
 *      summary OR in the rendered section. A section that printed "what she
 *      added today" would pass every count above.
 *   3. Each account's numbers are its own: B's rows never land in A's row.
 *
 * The owner-only 404 is asserted against a real server in testing/admin.mjs,
 * which also checks the section renders for the owner.
 *
 *   npx tsx testing/admin-activity.mts
 */
import { rmSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const DIR = "/tmp/clother-admin-activity";
rmSync(DIR, { recursive: true, force: true });
process.env.CLOTHER_DATA_DIR = DIR;

const { getDb, sqlClient } = await import("@/lib/db");
const { activitySummary, ago, utcDay } = await import("@/lib/activity");
const { ActivitySection } = await import("@/app/admin/ActivitySection");
await getDb();

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(
    `${ok ? "ok  " : "FAIL"}  ${name}${detail ? " — " + detail : ""}`,
  );
  if (!ok) failures++;
};

// Thursday 1 Oct 2026, 15:00 UTC.
const NOW = Date.UTC(2026, 9, 1, 15, 0, 0) / 1000;
const TODAY = Math.floor(NOW / 86400) * 86400;
const at = (daysAgo: number, hour = 10) =>
  TODAY - daysAgo * 86400 + hour * 3600;

const SECRETS = [
  "SECRET-GARMENT-velvet-kimono",
  "SECRET-LOOK-opera-night",
  "SECRET-NOTE-sleeves-too-warm",
  "SECRET-OCCASION-first-date",
  "SECRET-RATIONALE-because",
];

const exec = (sql: string, args: (string | number | null)[] = []) =>
  sqlClient.execute({ sql, args });

await exec(
  `INSERT INTO accounts (id, name, email, created_at) VALUES ('acctA','A','a@example.com',?)`,
  [at(30)],
);
await exec(
  `INSERT INTO accounts (id, name, email, created_at) VALUES ('acctB','B','b@example.com',?)`,
  [at(30)],
);
await exec(
  `INSERT INTO accounts (id, name, email, created_at) VALUES ('acctC','C','c@example.com',?)`,
  [at(30)],
);

let n = 0;
const item = (acct: string, t: number) =>
  exec(
    `INSERT INTO items (id, name, category, account_id, created_at, updated_at) VALUES (?, ?, 'top', ?, ?, ?)`,
    [`item${++n}`, SECRETS[0], acct, t, NOW], // updated_at = NOW: must NOT count as activity
  );
const outfit = (acct: string, t: number) =>
  exec(
    `INSERT INTO outfits (id, name, occasion, rationale, account_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [`outfit${++n}`, SECRETS[1], SECRETS[3], SECRETS[4], acct, t, t],
  );
const wear = (acct: string, outfitId: string, t: number) =>
  exec(
    `INSERT INTO wears (id, outfit_id, worn_on, note, verdict, created_at, account_id) VALUES (?, ?, ?, ?, 'down', ?, ?)`,
    [`wear${++n}`, outfitId, utcDay(t - 86400), SECRETS[2], t, acct],
  );
const ev = (acct: string, event: string, t: number) =>
  exec(
    `INSERT INTO stylist_events (account_id, session_id, version, event, created_at) VALUES (?, ?, 'alpha', ?, ?)`,
    [acct, `s${++n}xxxx`, event, t],
  );
const signIn = (acct: string, t: number) =>
  exec(
    `INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)`,
    [`hash${++n}`, acct, t, t + 90 * 86400],
  );

// --- A: busy. Today: 2 added, 1 run, 1 saved, 1 worn. Rest of the week: more.
await item("acctA", at(0, 9));
await item("acctA", at(0, 13));
await item("acctA", at(3));
await item("acctA", at(6)); // last day of the 7-day window
await item("acctA", at(7)); // outside 7 days, inside 14
await item("acctA", at(14)); // day 15: outside the table entirely
await item("acctA", at(-1)); // tomorrow (clock skew): must not count
await ev("acctA", "session.start", at(0, 11));
await ev("acctA", "round.shown", at(0, 11)); // not a run
await ev("acctA", "look.saved", at(0, 11)); // not a run
await ev("acctA", "session.start", at(2));
await outfit("acctA", at(0, 12));
const lookA = `outfit${n}`;
await wear("acctA", lookA, at(0, 14)); // A's latest thing: 14:00 today
await signIn("acctA", at(1));

// --- B: quiet. One sign-in yesterday, one garment 5 days ago, one look 10 days ago.
await signIn("acctB", at(1, 20));
await item("acctB", at(5));
await outfit("acctB", at(10));
await ev("acctB", "session.start", at(5));
await ev("acctB", "session.abandon", at(5));

// --- C: nothing of its own — only the row migration 020 writes for every
// classic account at deploy time. That is the app's act, not C's.
await exec(
  `INSERT INTO stylist_events (account_id, session_id, version, event, created_at) VALUES ('acctC', 'switch-default', 'alpha', 'version.switch', ?)`,
  [at(0, 14)],
);

const s = await activitySummary(NOW);
const A = s.accounts.find((a) => a.id === "acctA")!;
const B = s.accounts.find((a) => a.id === "acctB")!;
const C = s.accounts.find((a) => a.id === "acctC")!;

check(
  "A today: 2 added, 1 run, 1 saved, 1 worn",
  JSON.stringify(A.today) ===
    JSON.stringify({ added: 2, runs: 1, saved: 1, worn: 1 }),
  JSON.stringify(A.today),
);
check(
  "A 7 days: 4 added (day 7 and day 15 out), 2 runs, 1 saved, 1 worn",
  JSON.stringify(A.week) ===
    JSON.stringify({ added: 4, runs: 2, saved: 1, worn: 1 }),
  JSON.stringify(A.week),
);
check(
  "A last active = the wear at 14:00 today",
  A.lastActive === at(0, 14),
  String(A.lastActive),
);
check(
  "items.updated_at is not activity (the label drain writes it)",
  A.lastActive !== NOW,
);
check(
  'a row stamped tomorrow does not make it "just now"',
  A.lastActive! < NOW,
);

check(
  "B today is all zero",
  JSON.stringify(B.today) ===
    JSON.stringify({ added: 0, runs: 0, saved: 0, worn: 0 }),
  JSON.stringify(B.today),
);
check(
  "B 7 days: 1 added, 1 run, 0 saved (10 days ago is outside)",
  JSON.stringify(B.week) ===
    JSON.stringify({ added: 1, runs: 1, saved: 0, worn: 0 }),
  JSON.stringify(B.week),
);
check(
  "B last active = its sign-in yesterday 20:00",
  B.lastActive === at(1, 20),
  String(B.lastActive),
);
check(
  "C has never done anything (020's switch-default row is not hers)",
  C.lastActive === null,
  String(C.lastActive),
);
// The migrations seed their own placeholder accounts; order is checked on ours.
const ours = s.accounts.map((a) => a.id).filter((id) => id.startsWith("acct"));
check(
  "most recently active first, never-active last",
  ours.join() === "acctA,acctB,acctC",
  ours.join(),
);

check(
  "14 days, newest first",
  s.days.length === 14 &&
    s.days[0].day === "2026-10-01" &&
    s.days[13].day === "2026-09-18",
);
const day = (d: number) => s.days.find((x) => x.day === utcDay(at(d)))!;
check(
  "today, all accounts",
  JSON.stringify({ ...day(0), day: 0 }) ===
    JSON.stringify({ day: 0, added: 2, runs: 1, saved: 1, worn: 1 }),
  JSON.stringify(day(0)),
);
check(
  "day 5 is B's garment and B's run",
  day(5).added === 1 && day(5).runs === 1,
);
check("day 7 is in the table though not in the week", day(7).added === 1);
check("day 10 carries B's look", day(10).saved === 1);
check(
  "an empty day is zeros, not missing",
  JSON.stringify(day(4)) ===
    JSON.stringify({
      day: utcDay(at(4)),
      added: 0,
      runs: 0,
      saved: 0,
      worn: 0,
    }),
);
const totalAdded = s.days.reduce((x, d) => x + d.added, 0);
check(
  "the table total excludes day 15 and tomorrow",
  totalAdded === 6,
  String(totalAdded),
);

// Isolation: no wardrobe text anywhere, in the data or on the screen.
const json = JSON.stringify(s);
const html = renderToStaticMarkup(
  createElement(ActivitySection, { summary: s }),
);
for (const secret of SECRETS) {
  check(
    `summary carries no "${secret.split("-")[1]}" text`,
    !json.includes(secret),
  );
  check(
    `rendered section carries no "${secret.split("-")[1]}" text`,
    !html.includes(secret),
  );
}
check(
  "the section prints the addresses",
  html.includes("a@example.com") && html.includes("b@example.com"),
);
check(
  "and A's relative + absolute time",
  html.includes("Last active 1h ago · 1 Oct, 14:00 UTC") ||
    html.includes("Last active 1h ago · 1 Oct 14:00 UTC"),
  html.match(/Last active[^<]*/)?.[0],
);
check("C reads as no activity", html.includes("No activity yet"));
check(
  "the day table has 14 rows",
  (html.match(/data-day=/g) ?? []).length === 14,
);
check("it scrolls in its own box, not the page", /overflow-x-auto/.test(html));

check(
  "ago(): minutes, hours, days",
  ago(NOW - 30, NOW) === "just now" &&
    ago(NOW - 600, NOW) === "10 min ago" &&
    ago(NOW - 7300, NOW) === "2h ago" &&
    ago(NOW - 3 * 86400, NOW) === "3d ago",
);

rmSync(DIR, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nall good");
process.exit(failures ? 1 : 0);
