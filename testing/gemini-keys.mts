/**
 * Two Gemini keys, spent in order. Costs nothing: Google, Anthropic and the
 * alert channel are one local stub.
 *
 * Run:
 *   npx tsx testing/gemini-keys.mts
 */
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";

const DIR = "/tmp/clother-gemini-keys";
rmSync(DIR, { recursive: true, force: true });
process.env.CLOTHER_DATA_DIR = DIR;
process.env.CLOTHER_ACCOUNT = "main";
process.env.ANTHROPIC_API_KEY = "stub";

const ANSWER = {
  name: "Placeholder shirt", category: "top", subcategory: "shirt", brand: null,
  colors: [{ name: "navy", hex: "#1f2a4a" }], pattern: "solid", material: null,
  formality: 2, warmth: 2, seasons: ["summer"], fit: null, size: null, care: null,
  styleDescription: "Plain.", uprightRotation: "0", confidence: 0.9,
};
const DEPLETED = "Your prepayment credits are depleted. Please go to AI Studio to manage your billing.";

/** What Google says to the primary key next. Null: it works. */
let primarySays: [number, string] | null = null;
let calls: string[] = [];
const alerts: string[] = [];

const stub = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    if (req.url === "/alert") {
      alerts.push(raw);
      return res.end("ok");
    }
    res.setHeader("content-type", "application/json");
    const gemini = /models\/([^:]+):generateContent/.exec(req.url ?? "")?.[1];
    if (!gemini) {
      calls.push("claude");
      return res.end(
        JSON.stringify({
          id: "msg_1", type: "message", role: "assistant", model: "claude", stop_reason: "end_turn", stop_sequence: null,
          content: [{ type: "text", text: JSON.stringify(ANSWER) }],
          usage: { input_tokens: 10, output_tokens: 10 },
        }),
      );
    }
    const key = String(req.headers["x-goog-api-key"]);
    calls.push(key);
    if (key.startsWith("primary") && primarySays) {
      res.statusCode = primarySays[0];
      return res.end(JSON.stringify({ error: { status: "STUB", message: primarySays[1] } }));
    }
    const part = gemini.includes("image") ? { inlineData: { mimeType: "image/png", data: "AAAA" } } : { text: JSON.stringify(ANSWER) };
    res.end(
      JSON.stringify({
        candidates: [{ finishReason: "STOP", content: { parts: [part] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 },
      }),
    );
  });
});
await new Promise<void>((r) => stub.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
process.env.ANTHROPIC_BASE_URL = base;
process.env.GEMINI_BASE_URL = base;
process.env.CLOTHER_ALERT_URL = `${base}/alert`;

const logged: string[] = [];
for (const level of ["log", "warn"] as const) {
  const real = console[level];
  console[level] = (...a: unknown[]) => {
    const line = a.join(" ");
    logged.push(line);
    if (/^(ok  |FAIL|\n)/.test(line)) real(line);
  };
}
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
};

const { sqlClient, getDb } = await import("@/lib/db");
const { saveImage } = await import("@/lib/storage/images");
const { generateImage } = await import("@/lib/ai/gemini");
const { analyzeGarment } = await import("@/lib/ai/tagging");
await getDb();
const jpeg = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#204080" } }).jpeg().toBuffer();
const photo = (await saveImage(jpeg)) as { id: string };

/** Who was asked, in order, and what came of it. */
async function picture() {
  calls = [];
  const outcome = await generateImage({ prompt: "x", images: [] }).then((r) => (r.image ? "image" : "none"), (e) => `error ${e.status}`);
  return `${calls.join(">")} ${outcome}`;
}
async function label() {
  calls = [];
  const r = await analyzeGarment([photo.id], { accountId: "main" });
  return `${calls.join(">")} ${r.model}`;
}
const is = (name: string, got: string, want: string) => check(name, got === want, got);

process.env.GEMINI_API_KEY = "original";
is("no primary key: try-on on the original", await picture(), "original image");
is("no primary key: labels on Claude", await label(), "claude claude-opus-5-6");

process.env.GEMINI_API_KEY_PRIMARY = "primary-1";
is("primary key: try-on uses it alone", await picture(), "primary-1 image");
is("primary key: labels move to Helium", await label(), "primary-1 gemini-helium");

primarySays = [429, "You exceeded your current quota, please try again later."];
is("a rate limit is not empty: try-on says so", await picture(), "primary-1 error 429");
is("…and Claude reads that label", await label(), "primary-1>claude claude-opus-5-6");
primarySays = [503, "The model is overloaded."];
is("an outage is not empty either", await label(), "primary-1>claude claude-opus-5-6");
check("neither is an alert", alerts.length === 0, alerts.join("|"));
primarySays = null;
is("and the primary is used again at once", await picture(), "primary-1 image");

primarySays = [429, DEPLETED];
const both = await Promise.all([label(), label()]);
check("credit gone mid-label: Claude reads both", both.every((r) => r.endsWith("claude-opus-5-6")), both.join("|"));
check("one alert, though two found out together", alerts.length === 1 && /primary Gemini credit has run out/.test(alerts[0]), alerts.join("|"));
is("after that the primary is not even asked: try-on", await picture(), "original image");
is("…or labels, which never use the original key", await label(), "claude claude-opus-5-6");

const age = () => sqlClient.execute("UPDATE label_alerts SET sent_at = sent_at - 90000 WHERE cause LIKE 'gemini-primary:%'");
await age();
is("a day later it is asked once, and still empty", await picture(), "primary-1>original image");
is("…then left alone again", await picture(), "original image");
check("still one alert", alerts.length === 1, alerts.join("|"));
await age();
primarySays = null;
is("topped up: the next recheck puts it back to work", await picture(), "primary-1 image");
is("…for labels too", await label(), "primary-1 gemini-helium");

primarySays = [402, "Payment Required"];
is("a 402 is empty: the same try-on still gets its picture", await picture(), "primary-1>original image");
check("a new episode is a new alert", alerts.length === 2, alerts.join("|"));
process.env.GEMINI_API_KEY_PRIMARY = "primary-2";
primarySays = null;
is("a different key starts clean", await picture(), "primary-2 image");

primarySays = [400, "API key not valid. Please pass a valid API key."];
is("a mistyped key falls back too", await picture(), "primary-2>original image");
await label();
check("…and says so once", alerts.length === 3 && /rejected GEMINI_API_KEY_PRIMARY/.test(alerts[2]), alerts.join("|"));

delete process.env.GEMINI_API_KEY;
primarySays = [402, "Payment Required"];
is("no original key: the person gets a sentence", await picture(), "primary-2 error 503");
is("…and the same one while it stays empty", await picture(), " error 503");

const rows = (await sqlClient.execute("SELECT model, ok FROM model_calls WHERE feature = 'label'")).rows;
check("Gemini labels are cost rows under label", rows.some((r) => r.model === "gemini-helium" && Number(r.ok) === 1));
const { labelsStatus } = await import("@/lib/alerts");
check("/admin does not call this a label outage", (await labelsStatus()).failing.length === 0);
const said = [...logged, ...alerts].join("\n");
check("no key in a log or an alert", !/primary-[12]\b/.test(said.replace(/^(ok  |FAIL).*$/gm, "")));

stub.close();
console.log(failures ? `\n${failures} failed` : "\nall good");
process.exit(failures ? 1 : 0);
