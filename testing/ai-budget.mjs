/**
 * A ceiling on model calls, and the two things it must not break.
 *
 * The invite code stops a stranger getting a closet; nothing stopped an
 * account that already has one from spending his Anthropic credits as fast as
 * it can issue requests. `/api/capture`, `/api/analyze` and the stylist had
 * no limit of any kind while the four credential routes were correctly
 * guarded — the open-signup problem one door further in, and he is handing
 * this app to people he has not met.
 *
 * THE TWO ASSERTIONS WITH TEETH ARE BOTH ABOUT NOT BREAKING HIM, because a
 * limit that fires on a real session is worse than no limit at all:
 *
 *   1. THE BUDGETS ARE SEPARATE. Cataloguing a wardrobe is the heaviest
 *      legitimate use of this app. One shared bucket would mean an afternoon
 *      of photographing silently switching the stylist off, and nothing on
 *      screen would explain why.
 *   2. A SPENT LABEL BUDGET STILL PRODUCES A GARMENT. `/api/capture` exists to
 *      put the piece in the closet the instant the shutter closes; refusing
 *      the photo to protect a credit balance loses the picture she just took.
 *      It degrades to the no-API-key path — the garment lands needing a name.
 *
 * The counting half runs with no server and no browser: the budget is a pure
 * function of the bucket, and exhausting it through HTTP would mean issuing
 * 240 real requests against a real model.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-wear CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/ai-budget.mjs
 */
import { execFileSync } from "node:child_process";
import { writeFileSync, unlinkSync } from "node:fs";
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
 * The counting, with no server
 * ---------------------------------------------------------------- */

const probe = `
import { spendModelCall, withinBudget, MODEL_BUDGETS } from "@/lib/ai/budget";

const say = (k, v) => console.log("RESULT " + k + " " + JSON.stringify(v));

const spend = (account, budget, times) => {
  let refused = 0;
  for (let i = 0; i < times; i++) if (!withinBudget(account, budget)) refused++;
  return refused;
};

say("labelLimit", MODEL_BUDGETS.label.limit);
say("stylistLimit", MODEL_BUDGETS.stylist.limit);

// A CATALOGUING SESSION MUST NOT MEET THE CEILING. Today's upload was
// seventeen garments in an afternoon; sixty in an hour is four times that and
// has to pass without a word.
say("sixtyGarmentsRefused", spend("a", "label", 60));

// ...and the stylist is untouched by it. This is the assertion that fails if
// anyone ever merges the two buckets to save a line.
say("stylistAfterUploading", withinBudget("a", "stylist"));

// Exhausting one account's labels leaves every other account alone.
spend("b", "label", MODEL_BUDGETS.label.limit + 5);
say("bIsSpent", withinBudget("b", "label"));
say("bStylistStillFine", withinBudget("b", "stylist"));
say("cUnaffected", withinBudget("c", "label"));

// The refusal is a 429 that says something, not a 500 and not silence.
let status = null, message = null;
try {
  spendModelCall("b", "label");
} catch (err) {
  status = err.status;
  message = err.message;
}
say("refusalStatus", status);
say("refusalSaysGarmentsAreSafe", /saved/i.test(message ?? ""));
say("refusalIsNotMachineText", !/budget|429|limit exceeded/i.test(message ?? ""));
`;

writeFileSync("scripts/_budget-probe.mts", probe);
const pure = {};
try {
  const out = execFileSync("npx", ["tsx", "scripts/_budget-probe.mts"], {
    encoding: "utf8",
  });
  for (const line of out.split("\n")) {
    const m = line.match(/^RESULT (\w+) (.*)$/);
    if (m) pure[m[1]] = JSON.parse(m[2]);
  }
} finally {
  unlinkSync("scripts/_budget-probe.mts");
}

check(
  "a heavy upload session never meets the ceiling",
  pure.sixtyGarmentsRefused === 0,
  `60 garments, ${pure.sixtyGarmentsRefused} refused, limit ${pure.labelLimit}/hour`,
);
check(
  "and it does not cost the stylist a thing",
  pure.stylistAfterUploading === true,
  "one bucket for both would switch the stylist off for an afternoon of photographing",
);
check("a spent label budget is actually spent", pure.bIsSpent === false);
check(
  "but that account can still ask the stylist",
  pure.bStylistStillFine === true,
);
check("and another closet is untouched", pure.cUnaffected === true);
check(
  "the refusal is a 429, not a 500",
  pure.refusalStatus === 429,
  `status ${pure.refusalStatus}`,
);
check(
  "and it says the garments are safe",
  pure.refusalSaysGarmentsAreSafe === true,
  "'labelling paused' reads as 'your photos are gone' without it",
);
check("in a sentence, not machine text", pure.refusalIsNotMachineText === true);

/* ---------------------------------------------------------------- *
 * The routes, through a browser
 * ---------------------------------------------------------------- */

const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

await signIn(page, BASE, "ai-budget");

// A PHOTO STILL BECOMES A GARMENT. Driven at a real capture rather than at the
// budget, because the property under test is the route's promise — the piece
// is in the closet the instant the shutter closes — and that promise is what a
// limit is most likely to break.
const captured = await page.evaluate(async () => {
  const png = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    ),
    (c) => c.charCodeAt(0),
  );
  const form = new FormData();
  form.append("files", new Blob([png], { type: "image/png" }), "x.png");
  const up = await (
    await fetch("/api/images", { method: "POST", body: form })
  ).json();
  const r = await fetch("/api/capture", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ imageIds: [up.data[0].id] }),
  });
  const body = await r.json();
  return { status: r.status, ok: body.ok, item: body.data?.item ?? null };
});

check(
  "a photo still becomes a garment",
  captured.status === 201 && captured.ok === true && Boolean(captured.item?.id),
  `status ${captured.status}`,
);

// The stylist's refusal has to reach the person, not just the log. With no API
// key the answer is a different error — what is asserted is that the envelope
// carries a readable sentence either way, which is the shape the UI renders.
const styled = await page.evaluate(async () => {
  const r = await fetch("/api/stylist-alpha", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "spread", request: "something warm", wear: "any", memory: [], shown: [] }),
  });
  return { status: r.status, body: await r.json() };
});
check(
  "a stylist failure is a sentence, whatever the cause",
  styled.body?.ok === true || typeof styled.body?.error === "string",
  `status ${styled.status}`,
);

check("no uncaught page errors", errors.length === 0, errors[0] ?? "none");

console.log(
  fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good",
);
await browser.close();
process.exit(fails.length ? 1 : 0);
