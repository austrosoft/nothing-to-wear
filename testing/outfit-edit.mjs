/**
 * Editing, deleting and putting away a saved outfit (outfit-edit-01).
 *
 * Dominik, 9 Oct: outfits need a delete, a clear meaning for the archive,
 * in-place piece editing, and an "AI inspired" state with a refreshed
 * description. Against a LOCAL STUB of Anthropic — no real model is called and
 * no key is needed: the dev server gets ANTHROPIC_API_KEY=stub and
 * ANTHROPIC_BASE_URL pointing at a server this file runs.
 *
 * What it asserts, and why each has teeth:
 *   - SAME ID after add, remove and swap, and no new outfit row. A builder
 *     that POSTed instead of PATCHing would pass every "the pieces are right"
 *     check while leaving the old look behind.
 *   - ai -> ai_inspired on a PIECE change, never on a rename; manual stays
 *     manual however much it changes.
 *   - the description is regenerated, and the stub was handed the NEW pieces
 *     only: the removed garment's id and name appear nowhere in the request.
 *   - the name is replaced only while the model owns it (name_by 'ai'); once
 *     she renames it, a later refresh keeps hers.
 *   - a failed call CLEARS the stale rationale and the save still succeeds.
 *   - delete takes the outfit, its pieces list, its wears and its suitcase
 *     membership, then 404s; another closet gets 404 for delete and patch AND
 *     the outfit is unchanged afterwards (isolation.mjs's pairing rule).
 *   - put away keeps the wear history.
 *   - ON SCREEN at 430x932: the AI created label, Edit pieces / Put away for later /
 *     Get rid of with Put away's line, the in-page delete sheet (no
 *     window.confirm anywhere), and a builder edit that lands back on the
 *     SAME outfit reading "AI inspired" with the new description.
 *
 * Starts its own stub and dev server on 3795 — stop any other `next dev`.
 *   node testing/outfit-edit.mjs
 *   SHOTS=1 node testing/outfit-edit.mjs   # 430x932 light+dark into coordination/ux/outfit-edit-01/
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, rmSync } from "node:fs";
import { createClient } from "@libsql/client";
import sharp from "sharp";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const DIR = "/tmp/clother-outfit-edit";
const PORT = 3795;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.SHOTS === "1";
const SHOT_DIR = process.env.SHOT_DIR ?? "coordination/ux/outfit-edit-01";

const fails = [];
let passed = 0;
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (ok) passed++;
  else fails.push(n);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ *
 * Synthetic garments
 * ------------------------------------------------------------------ */
const svg = (w, h, body) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);
const SHAPES = {
  top: "M120 80 h160 l70 70 -40 40 -30 -30 v260 h-160 v-260 l-30 30 -40 -40 z",
  outerwear: "M110 60 h180 l80 90 -40 40 -30 -30 v300 h-80 l-20 -200 -20 200 h-80 v-300 l-30 30 -40 -40 z",
  bottom: "M130 60 h140 l20 380 h-70 l-20 -280 -20 280 h-70 z",
  shoes: "M60 300 h120 l40 60 v40 h-160 z M220 300 h120 l40 60 v40 h-160 z",
};
const garment = (colour, shape) =>
  sharp(svg(400, 500, `<rect width="400" height="500" fill="#f5f3ef"/><path d="${shape}" fill="${colour}"/>`)).png().toBuffer();

/* ------------------------------------------------------------------ *
 * Stub Anthropic
 * ------------------------------------------------------------------ */
const calls = [];
let mode = "ok"; // "ok" | "fail"
let reply = { name: "Ecru Knit, Grey Wool", why: "STUB-WHY-1: soft ecru against grey wool keeps it calm." };
function startAnthropic() {
  return new Promise((resolve) => {
    const srv = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw || "{}");
        calls.push(body);
        res.setHeader("content-type", "application/json");
        if (mode === "fail") {
          res.statusCode = 400;
          res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "stubbed failure" } }));
          return;
        }
        res.end(
          JSON.stringify({
            id: "msg_stub",
            type: "message",
            role: "assistant",
            model: body.model,
            content: [{ type: "text", text: JSON.stringify(reply) }],
            stop_reason: "end_turn",
            stop_sequence: null,
            usage: { input_tokens: 900, output_tokens: 60 },
          }),
        );
      });
    });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, port: srv.address().port }));
  });
}
const userText = (body) => {
  const c = body?.messages?.[0]?.content;
  return Array.isArray(c) ? c.map((x) => x.text ?? "").join("\n") : String(c ?? "");
};

/* ------------------------------------------------------------------ *
 * The dev server
 * ------------------------------------------------------------------ */
let server = null;
async function startServer(env) {
  const stamp = `oe-boot-${Date.now()}`;
  const full = { ...process.env, CLOTHER_DATA_DIR: DIR, CLOTHER_INVITE_CODE: TEST_INVITE, CLOTHER_VERSION: stamp, ...env };
  delete full.ANTHROPIC_AUTH_TOKEN;
  server = spawn("npx", ["next", "dev", "-p", String(PORT)], { env: full, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const log = [];
  server.stdout.on("data", (d) => log.push(String(d)));
  server.stderr.on("data", (d) => log.push(String(d)));
  for (let i = 0; i < 120; i++) {
    try {
      if ((await (await fetch(`${BASE}/api/version`)).json())?.data?.version === stamp) return log;
    } catch {}
    await sleep(1000);
  }
  throw new Error(`server never came up:\n${log.join("").slice(-1500)}`);
}
function stopServer() {
  if (!server) return;
  try {
    process.kill(-server.pid, "SIGKILL");
  } catch {
    server.kill("SIGKILL");
  }
}

/* ------------------------------------------------------------------ *
 * Accounts
 * ------------------------------------------------------------------ */
let browser;
async function account(label) {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await ctx.newPage();
  await signIn(page, BASE, label);
  const api = (path, init) =>
    page.evaluate(
      async ([p, i]) => {
        const r = await fetch(p, i);
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      [path, init],
    );
  const send = (method) => (path, body) =>
    api(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { ctx, page, api, post: send("POST"), patch: send("PATCH"), put: send("PUT"), del: send("DELETE") };
}
async function makeItem(who, name, category, colour) {
  const png = await garment(colour, SHAPES[category]);
  const imageId = await who.page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append("files", new Blob([bytes], { type: "image/png" }), "g.png");
    return (await (await fetch("/api/images", { method: "POST", body: form })).json()).data[0].id;
  }, png.toString("base64"));
  const r = await who.post("/api/items", { name, category, imageIds: [imageId] });
  if (!r.body?.ok) throw new Error(JSON.stringify(r.body));
  return r.body.data.id;
}
async function saveAiLook(who, name, rationale, pieces) {
  const r = await who.post("/api/stylist-alpha", {
    action: "save",
    name,
    request: "something calm for a gallery afternoon",
    rationale,
    pieces,
    ours: pieces.length,
    rounds: 1,
    seconds: 4,
  });
  if (!r.body?.ok) throw new Error(JSON.stringify(r.body));
  return r.body.data.id;
}

async function shoot(page, name) {
  if (!SHOTS) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  for (const s of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: s });
    await sleep(600);
    await page.screenshot({ path: `${SHOT_DIR}/${name}-${s}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
async function onScreen(locator) {
  try {
    await locator.first().waitFor({ state: "visible", timeout: 15000 });
  } catch {
    return false;
  }
  const box = await locator.first().boundingBox();
  return Boolean(box && box.y >= 0 && box.y + box.height <= 932 && box.x >= 0 && box.x + box.width <= 430);
}

/* ================================================================== */
rmSync(DIR, { recursive: true, force: true });
const stub = await startAnthropic();
browser = await chromium.launch({ executablePath: EXE });
const db = () => createClient({ url: `file:${DIR}/clother.db` });

try {
  await startServer({ ANTHROPIC_API_KEY: "stub", ANTHROPIC_BASE_URL: `http://127.0.0.1:${stub.port}` });

  const A = await account("oedit-a");
  const ids = {
    knit: await makeItem(A, "Ecru knit", "top", "#e9e0cf"),
    tee: await makeItem(A, "White tee", "top", "#fafafa"),
    trousers: await makeItem(A, "Grey wool trousers", "bottom", "#8a8d91"),
    blazer: await makeItem(A, "Navy blazer", "outerwear", "#27324a"),
    loafers: await makeItem(A, "Oxblood loafers", "shoes", "#5a1f1f"),
  };
  const pc = (key, slot) => ({ itemId: ids[key], slot });

  /* ---------------- the AI look, as the stylist saves it ---------------- */
  const ORIGINAL_WHY = "The blazer sharpens the knit without making it stiff.";
  const aiId = await saveAiLook(A, "Navy Blazer, Ecru Knit", ORIGINAL_WHY, [
    pc("blazer", "outerwear"),
    pc("knit", "top"),
    pc("trousers", "bottom"),
  ]);
  const manualRes = await A.post("/api/outfits", { name: "Weekend tee", pieces: [pc("tee", "top"), pc("trousers", "bottom")] });
  const manualId = manualRes.body?.data?.id;
  check("seeded an AI look and a manual one", Boolean(aiId && manualId));
  const count = async () => Number((await db().execute("select count(*) n from outfits")).rows[0].n);
  const outfitsBefore = await count();

  /* ---------------- the outfit page: label and actions ---------------- */
  await A.page.goto(`${BASE}/outfits/${aiId}`, { waitUntil: "networkidle" });
  const label = A.page.getByTestId("outfit-source");
  check("the AI look reads ✦ AI created", /✦\s*AI created/.test(await label.innerText().catch(() => "")));
  check("Edit pieces is on screen, under the board", await onScreen(A.page.getByTestId("edit-pieces")));
  // outfit-actions-02: Edit pieces (and Add to suitcase) under the board; the other two
  // are rows at the very END of the page, after the pieces and the wear log.
  check(
    "only Edit pieces and Add to suitcase sit under the board",
    await A.page
      .getByTestId("edit-pieces")
      .evaluate((a) => [...a.parentElement.querySelectorAll("a, button")].map((e) => e.dataset.testid).join() === "edit-pieces,add-to-suitcase"),
  );
  check(
    "Put away and Get rid of are the last thing on the page",
    await A.page.evaluate(() => {
      const end = document.querySelector('[data-testid="outfit-actions"]');
      // Only Screen's build stamp may follow it.
      const next = end?.nextElementSibling;
      return Boolean(end) && (!next || (next === end.parentElement.lastElementChild && next.tagName === "P" && !next.nextElementSibling));
    }),
  );
  await A.page.getByTestId("outfit-actions").scrollIntoViewIfNeeded();
  check("Put away for later is on screen once scrolled to", await onScreen(A.page.getByTestId("archive-outfit")));
  check(
    "the actions use the closet words",
    (await A.page.getByTestId("archive-outfit-label").innerText()).trim() === "Put away for later" &&
      (await A.page.getByTestId("delete-outfit-label").innerText()).trim() === "Get rid of",
  );
  check("Get rid of is on screen once scrolled to", await onScreen(A.page.getByTestId("delete-outfit")));
  check(
    "Put away says what it means, in its own row",
    /^Not right for now\. Keeps its wear history; bring it back any time\.$/.test(
      (await A.page.getByTestId("put-away-means").innerText()).trim(),
    ),
  );
  check(
    "Get rid of says what it means, in its own row",
    (await A.page.getByTestId("get-rid-of-means").innerText()).trim() ===
      "Deletes the look and its wear history. The clothes stay in your closet.",
  );
  check(
    "the two rows are full width",
    await A.page.evaluate(() => {
      const w = (id) => document.querySelector(`[data-testid="${id}"]`).getBoundingClientRect().width;
      return w("archive-outfit") === w("delete-outfit") && w("delete-outfit") >= 430 - 2 * 16 - 1;
    }),
  );
  const colours = await A.page.evaluate(() => {
    const c = (id) => getComputedStyle(document.querySelector(`[data-testid="${id}"]`)).color;
    const bg = (id) => getComputedStyle(document.querySelector(`[data-testid="${id}"]`)).backgroundColor;
    return {
      del: c("delete-outfit-label"),
      away: c("archive-outfit-label"),
      delBg: bg("delete-outfit"),
      awayBg: bg("archive-outfit"),
    };
  });
  check("Get rid of looks different from Put away (colour)", colours.del !== colours.away, JSON.stringify(colours));
  check("Get rid of is not a solid fill", /rgba\(0, 0, 0, 0\)|transparent/.test(colours.delBg), colours.delBg);
  check("Put away is not a solid fill", /rgba\(0, 0, 0, 0\)|transparent/.test(colours.awayBg), colours.awayBg);
  await A.page.evaluate(() => window.scrollTo(0, 0));
  await shoot(A.page, "1-outfit-page");
  await A.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await shoot(A.page, "1b-outfit-page-end");

  await A.page.goto(`${BASE}/outfits/${manualId}`, { waitUntil: "networkidle" });
  check("a manual look shows no source label", (await A.page.getByTestId("outfit-source").count()) === 0);

  /* ---------------- edits through the API: add, remove, swap ---------------- */
  calls.length = 0;
  reply = { name: "Ecru and Oxblood", why: "STUB-WHY-ADD: oxblood loafers ground the soft ecru." };
  const add = await A.patch(`/api/outfits/${aiId}`, {
    pieces: [pc("blazer", "outerwear"), pc("knit", "top"), pc("trousers", "bottom"), pc("loafers", "shoes")],
  });
  check("adding shoes keeps the SAME id", add.body?.data?.id === aiId, `status ${add.status}`);
  check("…and creates no outfit", (await count()) === outfitsBefore);
  check("…makes it ai_inspired", add.body?.data?.source === "ai_inspired", add.body?.data?.source);
  check("…and the description is the new one", add.body?.data?.rationale === reply.why, add.body?.data?.rationale);
  check("…and the AI-written name is refreshed too", add.body?.data?.name === reply.name, add.body?.data?.name);
  check("one redescribe call", calls.length === 1, `${calls.length}`);
  check("…on the stylist's quick model", /sonnet/.test(calls[0]?.model ?? ""), calls[0]?.model);
  check("…at low effort", calls[0]?.output_config?.effort === "low", JSON.stringify(calls[0]?.output_config?.effort));
  check("…with the original request as context", userText(calls[0]).includes("something calm for a gallery afternoon"));
  check("…and menswear/womenswear", /dressing a woman/.test(userText(calls[0])));

  calls.length = 0;
  reply = { name: "Ecru Knit, Grey Wool", why: "STUB-WHY-REMOVE: an easy knit over grey wool." };
  const remove = await A.patch(`/api/outfits/${aiId}`, {
    pieces: [pc("knit", "top"), pc("trousers", "bottom"), pc("loafers", "shoes")],
  });
  const handed = userText(calls[0]);
  check("removing the blazer keeps the SAME id", remove.body?.data?.id === aiId);
  check("…pieces saved without it", !remove.body?.data?.pieces?.some((p) => p.itemId === ids.blazer));
  check("the stub was handed every NEW piece", [ids.knit, ids.trousers, ids.loafers].every((id) => handed.includes(id)));
  check("…and nothing of the removed blazer (id or name)", !handed.includes(ids.blazer) && !/navy blazer/i.test(handed), handed.slice(0, 200));
  check("…and the description is the new one", remove.body?.data?.rationale === reply.why);

  calls.length = 0;
  reply = { name: "White and Grey", why: "STUB-WHY-SWAP: a crisp tee keeps the grey wool light." };
  const swap = await A.patch(`/api/outfits/${aiId}`, {
    pieces: [pc("tee", "top"), pc("trousers", "bottom"), pc("loafers", "shoes")],
  });
  check("swapping the top keeps the SAME id", swap.body?.data?.id === aiId);
  check("…handed the tee, not the knit", userText(calls[0]).includes(ids.tee) && !userText(calls[0]).includes(ids.knit));
  check("…still ai_inspired (one way)", swap.body?.data?.source === "ai_inspired");
  check("no outfit was created by any edit", (await count()) === outfitsBefore);

  /* ---------------- a re-sort is not a change; a rename is not either ---------------- */
  calls.length = 0;
  const resort = await A.patch(`/api/outfits/${aiId}`, {
    pieces: [pc("loafers", "shoes"), pc("trousers", "bottom"), pc("tee", "top")],
  });
  check("the same set in another order calls nothing", calls.length === 0 && resort.body?.data?.rationale === reply.why);

  // A fresh AI look for the rename rule, untouched by the edits above.
  const renameId = await saveAiLook(A, "Navy Blazer, Grey Wool", ORIGINAL_WHY, [pc("blazer", "outerwear"), pc("tee", "top"), pc("trousers", "bottom")]);
  calls.length = 0;
  const renamed = await A.patch(`/api/outfits/${renameId}`, { name: "Friday thing" });
  check("a rename alone keeps source ai", renamed.body?.data?.source === "ai", renamed.body?.data?.source);
  check("…and calls nothing", calls.length === 0);
  reply = { name: "MODEL-NAME-SHOULD-NOT-LAND", why: "STUB-WHY-HERS: the tee lightens the grey." };
  const afterRename = await A.patch(`/api/outfits/${renameId}`, { name: "Friday thing", pieces: [pc("tee", "top"), pc("trousers", "bottom")] });
  check("after her rename, a refresh keeps HER name", afterRename.body?.data?.name === "Friday thing", afterRename.body?.data?.name);
  check("…while the description is still refreshed", afterRename.body?.data?.rationale === reply.why);

  /* ---------------- manual stays manual ---------------- */
  calls.length = 0;
  const manualEdit = await A.patch(`/api/outfits/${manualId}`, { pieces: [pc("tee", "top"), pc("trousers", "bottom"), pc("loafers", "shoes")] });
  check("a manual look stays manual after a piece change", manualEdit.body?.data?.source === "manual");
  check("…and with no description, nothing is called", calls.length === 0);

  /* ---------------- a failed call clears, and the save stands ---------------- */
  mode = "fail";
  calls.length = 0;
  const failed = await A.patch(`/api/outfits/${aiId}`, { pieces: [pc("knit", "top"), pc("trousers", "bottom")] });
  check("a failed refresh still saves (200)", failed.status === 200, `status ${failed.status}`);
  check("…the pieces landed", failed.body?.data?.pieces?.length === 2);
  check("…and the stale description is cleared", failed.body?.data?.rationale === null, String(failed.body?.data?.rationale));
  check("…the stub was asked", calls.length >= 1);
  mode = "ok";
  // add, remove, swap, the refresh after her rename, and the failure: five.
  const cost = (await db().execute("select ok from model_calls where feature = 'outfit_redescribe'")).rows;
  check(
    "every refresh is a cost row (outfit_redescribe), the failure too",
    cost.length === 5 && cost.filter((r) => Number(r.ok) === 0).length === 1,
    `${cost.length} rows, ${cost.filter((r) => Number(r.ok) === 0).length} failed`,
  );

  /* ---------------- another closet: 404, and nothing changed ---------------- */
  const B = await account("oedit-b");
  const before = (await A.api(`/api/outfits/${aiId}`)).body?.data;
  const bPatch = await B.patch(`/api/outfits/${aiId}`, { name: "Mine now", pieces: [] });
  const bDelete = await B.del(`/api/outfits/${aiId}`);
  check("B's PATCH of A's outfit is 404", bPatch.status === 404, `status ${bPatch.status}`);
  check("B's DELETE of A's outfit is 404", bDelete.status === 404, `status ${bDelete.status}`);
  const afterB = (await A.api(`/api/outfits/${aiId}`)).body?.data;
  check(
    "…and A's outfit is unchanged",
    afterB?.name === before?.name && afterB?.pieces?.length === before?.pieces?.length,
  );

  /* ---------------- put away keeps the wear history ---------------- */
  const wornM = await A.patch(`/api/outfits/${manualId}`, { worn: true, wornOn: "2026-10-01", wearNote: "zz-oe-note" });
  check("logged a wearing on the manual look", wornM.body?.data?.wearCount === 1);
  await A.patch(`/api/outfits/${manualId}`, { archived: true });
  const wearsKept = Number((await db().execute({ sql: "select count(*) n from wears where outfit_id = ?", args: [manualId] })).rows[0].n);
  const archived = (await A.api(`/api/outfits/${manualId}`)).body?.data;
  check("put away keeps its wears", wearsKept === 1 && archived?.wearCount === 1 && Boolean(archived?.archivedAt));
  await A.page.goto(`${BASE}/outfits/archive`, { waitUntil: "networkidle" });
  check("the Put away page is titled Put away", /Put away/.test(await A.page.locator("header").first().innerText()));
  check(
    "…and says what it means",
    /bring it back any time/i.test(await A.page.getByTestId("put-away-means").innerText().catch(() => "")),
  );
  await shoot(A.page, "5-put-away");

  /* ---------------- the builder, on screen ---------------- */
  // A fresh AI look so the label starts at "AI created".
  reply = { name: "Ecru Knit, Grey Wool", why: "STUB-WHY-UI: soft ecru over grey wool, nothing to fuss with." };
  const uiId = await saveAiLook(A, "Navy Blazer, Ecru Knit", ORIGINAL_WHY, [
    pc("blazer", "outerwear"),
    pc("knit", "top"),
    pc("trousers", "bottom"),
    pc("loafers", "shoes"),
  ]);
  let dialogs = 0;
  A.page.on("dialog", (d) => {
    dialogs++;
    void d.dismiss();
  });
  await A.page.goto(`${BASE}/outfits/${uiId}`, { waitUntil: "networkidle" });
  await A.page.getByTestId("edit-pieces").click();
  await A.page.waitForURL((u) => u.pathname === "/build" && u.searchParams.get("outfit") === uiId, { timeout: 15000 });
  check("Edit pieces opens the builder on THIS outfit", true);
  await A.page.getByRole("button", { name: "Remove Navy blazer" }).waitFor({ timeout: 15000 });
  await A.page.getByRole("button", { name: "Remove Navy blazer" }).click();
  await shoot(A.page, "3-builder-edit");
  calls.length = 0;
  const countBeforeUi = await count();
  await A.page.getByRole("button", { name: "Save", exact: true }).click();
  await A.page.getByRole("button", { name: /Save changes/ }).click();
  await A.page.waitForURL((u) => u.pathname === `/outfits/${uiId}`, { timeout: 30000 });
  await A.page.getByTestId("outfit-brief").waitFor({ timeout: 15000 });
  check("Save lands back on the SAME outfit", new URL(A.page.url()).pathname === `/outfits/${uiId}`);
  check("…with no new outfit", (await count()) === countBeforeUi);
  check("…reading ✦ AI inspired", /✦\s*AI inspired/.test(await A.page.getByTestId("outfit-source").innerText().catch(() => "")));
  const brief = await A.page.getByTestId("outfit-brief").innerText();
  check("…with the refreshed description", brief.includes("STUB-WHY-UI"), brief.slice(0, 200));
  check("…and You asked kept as it was", brief.includes("something calm for a gallery afternoon"));
  check("…the stub never saw the blazer", calls.length === 1 && !userText(calls[0]).includes(ids.blazer));
  // The refreshed sentence is what this shot is for: bring it above the tab bar.
  await A.page.getByTestId("outfit-brief").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shoot(A.page, "4-after-edit");
  await A.page.evaluate(() => window.scrollTo(0, 0));

  /* ---------------- delete, on screen ---------------- */
  await A.page.getByTestId("delete-outfit").click();
  const sheet = A.page.getByTestId("delete-sheet");
  check("Get rid of opens an in-page sheet", await onScreen(sheet));
  const sheetText = await A.page.locator('[role="dialog"]').innerText();
  check(
    "…titled Get rid of this look?, saying the wear history goes and it can't be undone",
    /Get rid of this look\?/.test(sheetText) && /wear history goes too/i.test(sheetText) && /can.t be undone/i.test(sheetText),
  );
  await shoot(A.page, "2-delete-confirm");
  await A.page.getByTestId("delete-cancel").click();
  await A.page.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 });
  check("Cancel closes it and deletes nothing", (await A.api(`/api/outfits/${uiId}`)).status === 200);

  // Give it a wearing and a suitcase so the cascade has something to take.
  await A.patch(`/api/outfits/${uiId}`, { worn: true, wornOn: "2026-10-02" });
  const suit = await A.post("/api/suitcases", { name: "zz trip" });
  const suitId = suit.body?.data?.id;
  if (suitId) await A.put(`/api/outfits/${uiId}/suitcases`, { suitcaseIds: [suitId] });
  const rowsOf = async (table) =>
    Number((await db().execute({ sql: `select count(*) n from ${table} where outfit_id = ?`, args: [uiId] })).rows[0].n);
  const before3 = { items: await rowsOf("outfit_items"), wears: await rowsOf("wears"), suit: await rowsOf("suitcase_outfits") };
  check("(fixture) the look has pieces, a wearing and a suitcase", before3.items > 0 && before3.wears === 1 && before3.suit === 1, JSON.stringify(before3));

  await A.page.reload({ waitUntil: "networkidle" });
  await A.page.getByTestId("delete-outfit").click();
  await A.page.getByTestId("delete-confirm").click();
  await A.page.waitForURL((u) => u.pathname.startsWith("/outfits") && !u.pathname.includes(uiId), { timeout: 15000 });
  check("Get rid of lands on Outfits", /^\/outfits(\/beta)?$/.test(new URL(A.page.url()).pathname), A.page.url());
  check("…and the outfit 404s", (await A.api(`/api/outfits/${uiId}`)).status === 404);
  const after3 = { items: await rowsOf("outfit_items"), wears: await rowsOf("wears"), suit: await rowsOf("suitcase_outfits") };
  check("…with its pieces list, wears and suitcase membership gone", after3.items === 0 && after3.wears === 0 && after3.suit === 0, JSON.stringify(after3));
  check("…the garments stay in the closet", (await A.api(`/api/items/${ids.blazer}`)).status === 200);
  check("no window.confirm was ever raised", dialogs === 0, `${dialogs}`);
  check("a second DELETE is 404", (await A.del(`/api/outfits/${uiId}`)).status === 404);
} catch (err) {
  check("ran to the end", false, err instanceof Error ? err.stack : String(err));
} finally {
  await browser.close().catch(() => {});
  stopServer();
  stub.srv.close();
}

console.log(`\n${passed} passed, ${fails.length} failed`);
if (fails.length) {
  console.log(fails.map((f) => `  - ${f}`).join("\n"));
  process.exit(1);
}
process.exit(0);
