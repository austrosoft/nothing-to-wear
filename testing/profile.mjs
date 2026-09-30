/**
 * Who the stylist is dressing, the steer, and the rules it may not break.
 *
 * The app had been assuming its user was a woman: the prompt said "dress them"
 * with no idea who they were. He is going to use it himself, so these are per
 * ACCOUNT — his answers and hers differ.
 *
 * THE ASSERTION THIS FILE EXISTS FOR is that "about me" and the dislike list
 * reach the model as TWO BLOCKS IN DIFFERENT LANGUAGE. They are different
 * kinds of instruction — "about me is more of a suggestion, where things I
 * don't like, the model should take into deep consideration" — and blended
 * into one paragraph the hard rules quietly become preferences. That is a
 * thing you can only check by looking at the string that is built, which is
 * what the pure half below does.
 *
 * WHAT IT DOES NOT CHECK: that the two values of style_for actually produce
 * different outfits. That is an eval against a real model over a real closet,
 * the way the outerwear rule was measured — a benchmark, not a browser
 * assertion, and it needs an API key this file deliberately does not want.
 * A field that influences nothing is worse than no field, so somebody has to
 * run it; this proves only that the instruction is in the prompt and correct.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-prof CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/profile.mjs
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";

const BASE = "http://localhost:3100";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

/* ---------------------------------------------------------------- *
 * What the model is handed — the real function, not a copy
 * ---------------------------------------------------------------- */

const src = readFileSync("src/lib/ai/stylist.ts", "utf8");
const start = src.indexOf("function serialiseProfile(");
if (start < 0) throw new Error("stylist.ts no longer defines serialiseProfile()");
let depth = 0;
let i = src.indexOf("{", start);
for (; i < src.length; i++) {
  if (src[i] === "{") depth++;
  else if (src[i] === "}" && --depth === 0) break;
}
const lifted = src
  .slice(start, i + 1)
  .replace(/: StyleProfile/g, "")
  .replace(/: string\[\]/g, "")
  .replace(/: string\b/g, "");
const { serialiseProfile } = await import(
  `data:text/javascript,${encodeURIComponent(`${lifted}\nexport { serialiseProfile };`)}`
);

const empty = serialiseProfile({ styleFor: null, aboutMe: null, dislikes: [] });
check("an account that has answered nothing changes the prompt not at all", empty === "");

const men = serialiseProfile({ styleFor: "men", aboutMe: null, dislikes: [] });
const women = serialiseProfile({ styleFor: "women", aboutMe: null, dislikes: [] });
check("menswear says so plainly", /menswear/i.test(men) && !/womenswear/i.test(men), men.trim());
check("womenswear says so plainly", /womenswear/i.test(women), women.trim());
check("and the two are not the same instruction", men !== women);

const both = serialiseProfile({
  styleFor: "men",
  aboutMe: "I like preppy things, nothing fussy",
  dislikes: [{ id: "a", text: "green and blue together" }, { id: "b", text: "skinny jeans" }],
});

// THE assertion. Two blocks, two headings, two kinds of instruction.
check("the steer is labelled as a steer", /Steer towards: I like preppy/.test(both));
check(
  "the constraints are labelled as constraints",
  /Never do these\. These are not preferences:/.test(both),
);
check(
  "and they are separate blocks, not one paragraph",
  both.indexOf("Steer towards") < both.indexOf("Never do these") &&
    /I like preppy things, nothing fussy\n\nNever do these/.test(both),
  "a blank line between them",
);
check(
  "each rule is its own line",
  /- green and blue together\n- skinny jeans/.test(both),
  "one per row, the way they were added",
);
check(
  "a steer with no rules does not print an empty rule block",
  !/Never do these/.test(
    serialiseProfile({ styleFor: null, aboutMe: "preppy", dislikes: [] }),
  ),
);
check(
  "and rules with no steer do not print an empty steer",
  !/Steer towards/.test(
    serialiseProfile({ styleFor: null, aboutMe: null, dislikes: [{ id: "a", text: "heels" }] }),
  ),
);

// The prompt body has to say what those two headings MEAN, or they are just
// two paragraphs the model may weigh however it likes.
// Half of the promise: the MODEL is told these are not preferences, in the
// firmest language the prompt has. The other half — what the PERSON is told —
// is asserted against the rendered screen further down, because the two
// audiences are allowed to differ and only one of them softens.
check("the prompt does not soften", /These are not preferences/.test(src));

// The stylist's system prompt — stylist-alpha.ts, the only stylist since
// classic was deleted.
const stylistSrc = readFileSync("src/lib/ai/stylist-alpha.ts", "utf8");
const system = stylistSrc.slice(stylistSrc.indexOf("const SYSTEM = `"), stylistSrc.indexOf("`;", stylistSrc.indexOf("const SYSTEM = `")));
check(
  "the system prompt says the two are different kinds of instruction",
  /"Steer towards" is taste/.test(system) && /"Never do these" are constraints/.test(system) && /wrong however good it is/.test(system),
);
check(
  "and tells it to style within the convention rather than hedge",
  /man in menswear or a woman in womenswear/.test(system) && /never hedge between the two/i.test(system),
);
check("and the profile block reaches the model", /serialiseProfile\(profile\)/.test(stylistSrc));

/* ---------------------------------------------------------------- *
 * Nothing the stylist switches off may unset who you are
 * ---------------------------------------------------------------- */

check(
  "the profile is read on every ask, outside the wear-notes setting's branch",
  /^\s*styleProfile\(\),$/m.test(stylistSrc) && !/wearNotesEnabled[^\n]*styleProfile/.test(stylistSrc),
  "ignoring past outfits is not permission to dress a man in womenswear",
);

/* ---------------------------------------------------------------- *
 * The screens
 * ---------------------------------------------------------------- */

const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

await page.goto(`${BASE}/signup`, { waitUntil: "domcontentloaded" });
check(
  "signup asks who, before the first request rather than after it",
  (await page.locator('input[name="styleFor"]').count()) === 2,
);
check(
  "with no third option and nothing preselected",
  (await page.locator('input[name="styleFor"]:checked').count()) === 0,
  "a pre-selected value nobody looked at is indistinguishable from a wrong one",
);

// Required: the form must not submit without an answer. Driven through the
// real form, because `required` is the browser's enforcement and a fetch
// would sail straight past it.
const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
await page.locator("#invite").fill("test-invite");
await page.locator("#name").fill("ZZ profile");
await page.locator("#email").fill(`zz-prof-${stamp}@example.com`);
await page.locator("#password").fill(`password-${stamp}`);
await page.getByRole("button", { name: /make my closet/i }).click();
await page.waitForTimeout(800);
check("and it will not submit unanswered", page.url().includes("/signup"), page.url());

await page.getByText("Menswear", { exact: true }).click();
await Promise.all([
  page.waitForURL((u) => !u.pathname.startsWith("/signup"), { timeout: 30000 }),
  page.getByRole("button", { name: /make my closet/i }).click(),
]);
check("answering it lets the signup through", !page.url().includes("/signup"), page.url());

const api = (path, init) =>
  page.evaluate(
    async ([p, i]) => {
      const r = await fetch(p, i);
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [path, init],
  );

const saved = await api("/api/profile", { method: "PATCH", headers: { "content-type": "application/json" }, body: "{}" });
check("a no-op change is refused rather than pretended", saved.status === 400, `status ${saved.status}`);

const bogus = await api("/api/profile", {
  method: "PATCH",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ styleFor: "unisex" }),
});
check("a third value is refused", bogus.body?.ok === false, `status ${bogus.status}`);

await page.goto(`${BASE}/account`, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: "Menswear", exact: true }).waitFor({ timeout: 20000 });
check(
  "the answer given at signup is what settings shows",
  (await page.getByRole("button", { name: "Menswear", exact: true }).getAttribute("aria-pressed")) === "true",
);

/*
 * Read off the RENDERED page rather than the source, because what matters is
 * the sentence a person sees and because prettier rewraps JSX text — a regex
 * over the file failed on a line break that changed nothing.
 */
const accountText = await page.locator("body").innerText();
check(
  "the screen promises best effort, not a guarantee",
  /do its best to follow these/i.test(accountText) && /sometimes it gets creative/i.test(accountText),
  "a rule presented as a guarantee turns every miss into a bug report",
);
check(
  "and points a disliked GARMENT at delete instead",
  /delete it from your closet/i.test(accountText),
  "a filter would be a second way of saying 'not this'",
);
check(
  "the steer is labelled as taste, not as a rule",
  /Taste, not rules/i.test(accountText),
);

// Wait for the server to have heard it rather than for a duration — the
// reload used to race the PATCH, which fails on a slow machine and passes on a
// fast one.
const savedStyleFor = page.waitForResponse(
  (r) => r.url().includes("/api/profile") && r.request().method() === "PATCH",
  { timeout: 20000 },
);
await page.getByRole("button", { name: "Womenswear", exact: true }).click();
await savedStyleFor;
await page.reload({ waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: "Womenswear", exact: true }).waitFor({ timeout: 20000 });
check(
  "changing it sticks",
  (await page.getByRole("button", { name: "Womenswear", exact: true }).getAttribute("aria-pressed")) === "true",
);

// One at a time, and gone when removed.
const added = await api("/api/dislikes", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text: "green and blue together" }),
});
check("a rule is added one at a time", added.body?.data?.dislikes?.length === 1, `status ${added.status}`);
const second = await api("/api/dislikes", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text: "skinny jeans" }),
});
check("and the second does not replace the first", second.body?.data?.dislikes?.length === 2);

const id = second.body?.data?.dislikes?.[0]?.id;
const removed = await api("/api/dislikes", {
  method: "DELETE",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ id }),
});
check("removing one leaves the other", removed.body?.data?.dislikes?.length === 1);

/* ---------------------------------------------------------------- *
 * One closet's rules are not another's
 * ---------------------------------------------------------------- */

const other = await browser.newContext({ viewport: { width: 430, height: 932 } });
const stranger = await other.newPage();
await signIn(stranger, BASE, "profile-b");
const theirs = await stranger.evaluate(async () => {
  const r = await fetch("/api/dislikes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "their own rule" }),
  });
  return (await r.json()).data;
});
check("a second closet starts with no rules of its own", theirs.dislikes.length === 1, `${theirs.dislikes.length}`);
check("and does not see the first's", !theirs.dislikes.some((d) => /skinny jeans/.test(d.text)));

const stolen = await stranger.evaluate(
  async (victim) => {
    const r = await fetch("/api/dislikes", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: victim }),
    });
    return (await r.json()).data;
  },
  removed.body?.data?.dislikes?.[0]?.id,
);
check("nor can it delete one", stolen.dislikes.length === 1, "B's list is untouched");
const mineStill = await api("/api/dislikes", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text: "still here" }),
});
check(
  "and A still has the rule B tried to delete",
  mineStill.body?.data?.dislikes?.some((d) => /skinny jeans|green and blue/.test(d.text)),
);

check("no uncaught page errors", errors.length === 0, errors.join(" | "));

console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
await other.close();
await browser.close();
process.exit(fails.length ? 1 : 0);
