/**
 * The gate on signup, and whether it is a gate or decoration.
 *
 * Signup was open to anyone who found the URL: a stranger got a closet and
 * spent his Anthropic credits. His call — "let's gate the sign up... invite
 * code is required, and we'll just have one invite code" — one shared code, no
 * per-invite tracking.
 *
 * THE CODE IS NOT THE SECURITY; THE RATE LIMIT IS. Four digits is 10,000
 * possibilities and falls to a script in minutes unless something stops the
 * guessing, and the limiter that was already here is keyed on the email — so
 * an attacker varying the email gets a fresh bucket every request and it
 * constrains code guessing NOT AT ALL. The assertions that matter here are
 * about the IP bucket, and about which x-forwarded-for entry is trusted: key
 * on the leftmost and an attacker sets it themselves.
 *
 * Half of this needs no browser and no server — signupOpen(), inviteMatches()
 * and guesserKey() are pure and are run directly, which is the only way to
 * test "no variable set means CLOSED" without a second dev server.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-inv CLOTHER_INVITE_CODE=test-invite TRUST_PROXY=1 npx next dev -p 3100
 *   node testing/invite.mjs
 */
import { chromium } from "playwright";
import { TEST_INVITE } from "./session.mjs";

const BASE = "http://localhost:3100";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

/* ---------------------------------------------------------------- *
 * The pure half: no server, no browser
 * ---------------------------------------------------------------- */

const { execFileSync } = await import("node:child_process");
const probe = `
import { inviteMatches, signupOpen, guesserKey } from "@/lib/invite";
import { outOfAttempts, tooManyAttempts } from "@/lib/rate-limit";

const say = (k, v) => console.log("RESULT " + k + " " + JSON.stringify(v));

// FAILS CLOSED. The negative control for the whole feature: a missing secret
// must never be the same thing as no gate.
delete process.env.CLOTHER_INVITE_CODE;
say("openWithoutCode", signupOpen());
say("emptyMatchesWithoutCode", inviteMatches(""));
say("anythingMatchesWithoutCode", inviteMatches("1234"));

process.env.CLOTHER_INVITE_CODE = "1234";
say("openWithCode", signupOpen());
say("rightCode", inviteMatches("1234"));
say("rightCodePadded", inviteMatches("  1234  "));
say("wrongCode", inviteMatches("1235"));
say("prefixOfCode", inviteMatches("123"));
say("emptyCode", inviteMatches(""));

// x-forwarded-for is a header the CLIENT controls. Anything it sends is
// prepended to what the proxy adds, so keying on the leftmost value hands an
// attacker a fresh bucket per request.
const req = (xff) => new Request("http://x/", { headers: xff ? { "x-forwarded-for": xff } : {} });
say("spoofedIsIgnored", guesserKey(req("9.9.9.9, 203.0.113.7")));
say("singleHop", guesserKey(req("203.0.113.7")));
say("noHeader", guesserKey(req(null)));

// Ten guesses, then blocked — and outOfAttempts must not itself consume one.
const key = "invite:probe";
say("blockedBeforeAnyGuess", outOfAttempts(key));
for (let i = 0; i < 10; i++) tooManyAttempts(key);
say("blockedAfterTen", outOfAttempts(key));
say("peekingDidNotSpend", outOfAttempts(key));
`;
import { writeFileSync, unlinkSync } from "node:fs";
writeFileSync("scripts/_invite-probe.mts", probe);
let pure = {};
try {
  const out = execFileSync("npx", ["tsx", "scripts/_invite-probe.mts"], {
    encoding: "utf8",
    // The x-forwarded-for half asserts how a trusted proxy's header is read;
    // off a proxy it is not read at all (sec-02, asserted in security.mjs).
    env: { ...process.env, TRUST_PROXY: "1" },
  });
  for (const line of out.split("\n")) {
    const m = line.match(/^RESULT (\w+) (.*)$/);
    if (m) pure[m[1]] = JSON.parse(m[2]);
  }
} finally {
  unlinkSync("scripts/_invite-probe.mts");
}

check("no code configured means signup is CLOSED", pure.openWithoutCode === false);
check("and nothing matches, not even the right code", pure.emptyMatchesWithoutCode === false && pure.anythingMatchesWithoutCode === false);
check("a configured code opens signup", pure.openWithCode === true);
check("the right code matches", pure.rightCode === true);
check("with whitespace around it too", pure.rightCodePadded === true);
check("a wrong code does not", pure.wrongCode === false);
check("nor does a prefix of it", pure.prefixOfCode === false && pure.emptyCode === false);
check("a spoofed x-forwarded-for entry is ignored", pure.spoofedIsIgnored === "invite:203.0.113.7", pure.spoofedIsIgnored);
check("one hop is read the same way", pure.singleHop === "invite:203.0.113.7", pure.singleHop);
check("no header at all shares one bucket", pure.noHeader === "invite:local", pure.noHeader);
check("nobody is blocked before guessing", pure.blockedBeforeAnyGuess === false);
check("ten wrong guesses is the limit", pure.blockedAfterTen === true);
check("checking does not itself spend an attempt", pure.peekingDidNotSpend === true);

/* ---------------------------------------------------------------- *
 * The route, through a browser
 * ---------------------------------------------------------------- */

const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

await page.goto(`${BASE}/signup`, { waitUntil: "domcontentloaded" });
check("the screen asks for a code", (await page.locator("#invite").count()) === 1);
check("and it comes first, before the password is chosen", await page.evaluate(() => {
  const order = [...document.querySelectorAll("input")].map((i) => i.id);
  return order.indexOf("invite") === 0;
}));

const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

async function attempt(code, suffix, headers) {
  return page.evaluate(
    async ([c, s, h]) => {
      const body = new URLSearchParams({
        invite: c,
        name: "ZZ invite",
        email: `zz-inv-${s}@example.com`,
        password: `password-${s}`,
        styleFor: "women",
      });
      const r = await fetch("/api/signup", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...(h ?? {}) },
        body,
        redirect: "manual",
      });
      return { status: r.status, type: r.type };
    },
    [code, suffix, headers],
  );
}

/*
 * Followed rather than opaque, so the error message itself can be read. Every
 * wrong guess below spends one of the ten attempts on the "local" bucket —
 * there is no x-forwarded-for from a local dev server — so this file makes
 * exactly ONE ungated wrong guess and does the exhaustion run under a fake
 * address instead. Otherwise running it twice would lock the suite out.
 */
const wrongNav = await page.evaluate(
  async ([s]) => {
    const body = new URLSearchParams({
      invite: "definitely-not-it",
      name: "ZZ invite",
      email: `zz-inv-${s}@example.com`,
      password: `password-${s}`,
      styleFor: "women",
    });
    const r = await fetch("/api/signup", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    return r.url;
  },
  [`${stamp}-b`],
);
check(
  "a wrong code says so plainly",
  /invite\+code\+is\+not\+right|invite%20code%20is%20not%20right/i.test(decodeURI(wrongNav)) ||
    /not right/i.test(decodeURIComponent(wrongNav)),
  wrongNav,
);

/*
 * The gate must not be skippable by a body that fails some OTHER field. It was
 * for a few minutes: `styleFor` became required, the schema rejected first,
 * and every request without it got a validation error instead of ever reaching
 * the invite check.
 */
const malformed = await page.evaluate(
  async ([s]) => {
    const body = new URLSearchParams({
      invite: "definitely-not-it",
      name: "ZZ invite",
      email: `zz-inv-${s}@example.com`,
      password: `password-${s}`,
      // styleFor deliberately missing
    });
    const r = await fetch("/api/signup", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    return decodeURIComponent(r.url);
  },
  [`${stamp}-m`],
);
check(
  "a malformed request still meets the gate first",
  /invite code is not right/i.test(malformed),
  malformed,
);

const right = await attempt(TEST_INVITE, `${stamp}-c`);
check("the right code makes a closet", right.status === 303 || right.type === "opaqueredirect", `status ${right.status}`);
await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
check("and signs them in", !page.url().includes("/login"), page.url());

/* ---------------------------------------------------------------- *
 * Guessing, from one address
 * ---------------------------------------------------------------- */

/*
 * A fake rightmost hop, so exhausting the bucket cannot lock out the rest of
 * the suite — and so this doubles as proof that the rightmost entry is the one
 * the route keys on.
 */
const GUESSER = { "x-forwarded-for": "198.51.100.42" };
for (let i = 0; i < 10; i++) await attempt(`wrong-${i}`, `${stamp}-g${i}`, GUESSER);

const afterExhaustion = await page.evaluate(
  async ([s, code, h]) => {
    const body = new URLSearchParams({
      invite: code,
      name: "ZZ invite",
      email: `zz-inv-${s}@example.com`,
      password: `password-${s}`,
      styleFor: "women",
    });
    const r = await fetch("/api/signup", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...h },
      body,
    });
    return decodeURIComponent(r.url);
  },
  [`${stamp}-h`, TEST_INVITE, GUESSER],
);
// THE assertion. Keyed on the email, this would have sailed through: every
// attempt above used a different address, so the email bucket is untouched.
check("ten wrong guesses close the door", /Too many attempts/i.test(afterExhaustion), afterExhaustion);

const elsewhere = await attempt(TEST_INVITE, `${stamp}-i`, { "x-forwarded-for": "198.51.100.43" });
check(
  "and only for the address that was guessing",
  elsewhere.status === 303 || elsewhere.type === "opaqueredirect",
  `status ${elsewhere.status}`,
);

check("no uncaught page errors", errors.length === 0, errors.join(" | "));

console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
await browser.close();
process.exit(fails.length ? 1 : 0);
