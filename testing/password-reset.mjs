/**
 * Getting somebody back into their own wardrobe, and the four ways that could
 * go wrong.
 *
 * "I screwed something up and the primary user can't log in anymore." An account with
 * a live password hash and a forgotten password was unrecoverable through the
 * app: no forgot-password flow, and `bootstrapOwner` only ever fills a BLANK.
 *
 * THE ASSERTIONS THAT MATTER ARE THE REFUSALS, not the happy path:
 *
 *   1. AN UNKNOWN ACCOUNT FAILS LOUDLY. A typo would otherwise do nothing
 *      while looking exactly like success — and he would delete the variables
 *      believing it had worked, leaving her still locked out. This is the one
 *      most likely to happen and the one with no other safety net.
 *   2. IT DOES NOTHING WITHOUT BOTH VARIABLES. Every boot of every deploy runs
 *      this function; if a half-configured environment could reset anything,
 *      the feature would be a liability rather than a tool.
 *   3. A SECOND BOOT WITH THE VARIABLES STILL SET IS A NO-OP, so a redeploy
 *      does not keep killing sessions.
 *   4. `bootstrapOwner` IS STILL "NEVER OVERWRITE". These two functions look
 *      alike and do opposite things; the moment somebody merges them, the
 *      property that makes it safe to leave CLOTHER_OWNER_* configured is gone.
 *
 * No server and no browser: this runs the real boot path against a scratch
 * data directory, which is also the only way to exercise something that only
 * ever happens at startup.
 *
 * Run:  node testing/password-reset.mjs
 */
import { execFileSync } from "node:child_process";
import { writeFileSync, unlinkSync, rmSync } from "node:fs";

const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

const DIR = "/tmp/clother-reset-test";
rmSync(DIR, { recursive: true, force: true });

/**
 * Boots the app's database layer with a given environment and reports what
 * happened. Each call is its own process, which is what makes it a boot.
 */
function boot(env, body = "") {
  const probe = `
import { getDb, sqlClient } from "@/lib/db";
import { verifyPassword, hashPassword, createSession } from "@/lib/auth";
const say = (k, v) => console.log("RESULT " + k + " " + JSON.stringify(v));
await getDb();
${body}
process.exit(0);
`;
  writeFileSync("scripts/_reset-probe.mts", probe);
  try {
    /*
     * BOTH STREAMS, and this is not a detail. The refusals here are
     * `console.warn` and `console.error`, so they land on stderr — and a
     * harness reading only stdout reported three of them missing while every
     * one was being printed correctly. A test that cannot see the output it
     * asserts on is wrong in both directions at once.
     */
    const out = execFileSync(
      "sh",
      ["-c", "npx tsx scripts/_reset-probe.mts 2>&1"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          CLOTHER_DATA_DIR: DIR,
          CLOTHER_ACCOUNT: "main",
          ...env,
        },
      },
    );
    const result = {};
    for (const line of out.split("\n")) {
      const m = line.match(/^RESULT (\w+) (.*)$/);
      if (m) result[m[1]] = JSON.parse(m[2]);
    }
    return { out, result };
  } finally {
    unlinkSync("scripts/_reset-probe.mts");
  }
}

/* ---------------------------------------------------------------- *
 * An account with a password nobody remembers
 * ---------------------------------------------------------------- */

const SEED = `
const db = sqlClient;
await db.execute({
  sql: "INSERT OR REPLACE INTO accounts (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
  args: ["locked", "Locked Out", "locked@example.com", await hashPassword("the-forgotten-one"), 1],
});
await createSession("locked");
await createSession("locked");
const n = await db.execute({ sql: "SELECT count(*) c FROM sessions WHERE account_id = ?", args: ["locked"] });
say("sessions", Number(n.rows[0].c));
`;
const seeded = boot({}, SEED);
check(
  "seeded an account with a password and two sessions",
  seeded.result.sessions === 2,
  `${seeded.result.sessions} sessions`,
);

/* ---------------------------------------------------------------- *
 * 2. Nothing happens without both variables
 * ---------------------------------------------------------------- */

const half = boot(
  { CLOTHER_RESET_ACCOUNT: "locked@example.com" },
  `
const r = await sqlClient.execute({ sql: "SELECT password_hash h FROM accounts WHERE id = ?", args: ["locked"] });
say("stillOld", await verifyPassword("the-forgotten-one", r.rows[0].h));
`,
);
check(
  "an account named with no password set changes nothing",
  half.result.stillOld === true,
  "every boot of every deploy runs this function",
);
check("and says nothing about it", !/reset the password/.test(half.out));

/* ---------------------------------------------------------------- *
 * 1. An unknown account fails LOUDLY
 * ---------------------------------------------------------------- */

const typo = boot(
  {
    CLOTHER_RESET_ACCOUNT: "someone-b@example.com",
    CLOTHER_RESET_PASSWORD: "a-new-password",
  },
  `
const r = await sqlClient.execute({ sql: "SELECT password_hash h FROM accounts WHERE id = ?", args: ["locked"] });
say("stillOld", await verifyPassword("the-forgotten-one", r.rows[0].h));
`,
);
check("a typo'd address changes no password", typo.result.stillOld === true);
check(
  "and SAYS SO — silence here reads exactly like success",
  /does not match any account/i.test(typo.out),
  "he would delete the variables believing it worked",
);

// A short password is refused rather than quietly set.
const weak = boot({
  CLOTHER_RESET_ACCOUNT: "locked@example.com",
  CLOTHER_RESET_PASSWORD: "short",
});
check(
  "a password under 8 characters is refused, out loud",
  /Refusing/i.test(weak.out),
);

/* ---------------------------------------------------------------- *
 * The happy path
 * ---------------------------------------------------------------- */

const done = boot(
  {
    CLOTHER_RESET_ACCOUNT: "locked@example.com",
    CLOTHER_RESET_PASSWORD: "a-new-password",
  },
  `
const r = await sqlClient.execute({ sql: "SELECT password_hash h FROM accounts WHERE id = ?", args: ["locked"] });
say("newWorks", await verifyPassword("a-new-password", r.rows[0].h));
say("oldDead", await verifyPassword("the-forgotten-one", r.rows[0].h));
const n = await sqlClient.execute({ sql: "SELECT count(*) c FROM sessions WHERE account_id = ?", args: ["locked"] });
say("sessions", Number(n.rows[0].c));
`,
);
check("the new password works", done.result.newWorks === true);
check("the old one does not", done.result.oldDead === false);
check(
  "and every session died with it",
  done.result.sessions === 0,
  "a password is reset when access is in doubt — the same rule /api/password lives by",
);
check(
  "the password itself is never printed",
  !/a-new-password/.test(done.out),
  "it goes to a log store",
);
check(
  "the account is named so he can confirm which one",
  /account "locked"/.test(done.out),
);

// The variables are the hazard, so the warning is not conditional on acting.
check(
  "it nags about the variables on every boot",
  /Delete it and CLOTHER_RESET_PASSWORD/.test(done.out),
  "left set, a later deploy reverts a password she chose herself",
);

/* ---------------------------------------------------------------- *
 * 3. A redeploy with the variables still set is a no-op
 * ---------------------------------------------------------------- */

const again = boot(
  {
    CLOTHER_RESET_ACCOUNT: "locked@example.com",
    CLOTHER_RESET_PASSWORD: "a-new-password",
  },
  `
await createSession("locked");
const n = await sqlClient.execute({ sql: "SELECT count(*) c FROM sessions WHERE account_id = ?", args: ["locked"] });
say("sessions", Number(n.rows[0].c));
`,
);
check(
  "a second boot says there is nothing to do",
  /nothing to do/.test(again.out),
);
check(
  "and does not kill the session she just made",
  again.result.sessions === 1,
  `${again.result.sessions}`,
);

/* ---------------------------------------------------------------- *
 * 4. bootstrapOwner still refuses to overwrite
 * ---------------------------------------------------------------- */

const owner = boot(
  {
    CLOTHER_OWNER_ACCOUNT: "locked",
    CLOTHER_OWNER_EMAIL: "someone-else@example.com",
    CLOTHER_OWNER_PASSWORD: "takeover-attempt",
  },
  `
const r = await sqlClient.execute({ sql: "SELECT password_hash h, email e FROM accounts WHERE id = ?", args: ["locked"] });
say("stillHers", await verifyPassword("a-new-password", r.rows[0].h));
say("takenOver", await verifyPassword("takeover-attempt", r.rows[0].h));
say("email", r.rows[0].e);
`,
);
check(
  "CLOTHER_OWNER_* still cannot overwrite an existing password",
  owner.result.stillHers === true && owner.result.takenOver === false,
  "that rule is what makes it safe to leave those variables set",
);
check(
  "nor move the address out from under it",
  owner.result.email === "locked@example.com",
);

rmSync(DIR, { recursive: true, force: true });
console.log(
  fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good",
);
process.exit(fails.length ? 1 : 0);
