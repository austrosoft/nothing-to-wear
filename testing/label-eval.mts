/**
 * The model comparison: fair, once, and never past its cap. Nothing here costs
 * money — both APIs are a local stub.
 *
 * Run:
 *   npx tsx testing/label-eval.mts
 */
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";

const DIR = "/tmp/clother-label-eval";
rmSync(DIR, { recursive: true, force: true });
process.env.CLOTHER_DATA_DIR = DIR;
process.env.CLOTHER_ACCOUNT = "main";
process.env.ANTHROPIC_API_KEY = "stub";
process.env.GEMINI_API_KEY = "stub";

const ANSWER = {
  name: "Placeholder shirt", category: "top", subcategory: "shirt", brand: null,
  colors: [{ name: "navy", hex: "#1f2a4a" }], pattern: "solid", material: null,
  formality: 2, warmth: 2, seasons: ["summer", "spring"], fit: null, size: null, care: null,
  styleDescription: "Plain.", uprightRotation: "0", confidence: 0.9,
};
const calls: { model: string; body: Record<string, unknown> }[] = [];
let opusOutput = 500;

const stub = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    const body = JSON.parse(raw);
    const gemini = /models\/([^:]+):generateContent/.exec(req.url ?? "")?.[1];
    const model = gemini ?? body.model;
    calls.push({ model, body });
    res.setHeader("content-type", "application/json");
    // Hydrogen alone reads the brand; Helium breaks.
    if (gemini === "gemini-helium") {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "stub says no" } }));
    }
    if (gemini) {
      return res.end(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ ...ANSWER, brand: "MADE-UP Co" }) }] } }],
          usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 100 },
        }),
      );
    }
    res.end(
      JSON.stringify({
        id: "msg_1", type: "message", role: "assistant", model, stop_reason: "end_turn", stop_sequence: null,
        content: [{ type: "text", text: JSON.stringify(ANSWER) }],
        usage: { input_tokens: 1000, output_tokens: model.includes("opus") ? opusOutput : 100 },
      }),
    );
  });
});
await new Promise<void>((r) => stub.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
process.env.ANTHROPIC_BASE_URL = base;
process.env.GEMINI_BASE_URL = base;

const lines: string[] = [];
const warn = console.warn;
console.warn = (...a: unknown[]) => void lines.push(a.join(" "));

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
};

const { getDb } = await import("@/lib/db");
const t = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
const { saveImage } = await import("@/lib/storage/images");
const { createItemFromAnalysis, updateItem } = await import("@/lib/items/repo");
const { recordAnalysis, linkAnalysesToItem } = await import("@/lib/items/analyses");
const { runLabelEval, pickCases } = await import("@/lib/ai/label-eval");
const db = await getDb();

async function garment(i: number, patch: Record<string, unknown> | null, via: string) {
  const photo = await sharp({ create: { width: 300, height: 400, channels: 3, background: { r: i * 9, g: 40, b: 90 } } })
    .jpeg()
    .toBuffer();
  const image = (await saveImage(photo)) as { id: string };
  await recordAnalysis({ accountId: "main", model: "stub", variant: "full", imageIds: [image.id] } as never, ANSWER as never);
  const item = await createItemFromAnalysis(ANSWER as never, [image.id]);
  // Half are linked, half are as the capture path leaves them: item_id null.
  if (i % 2) await linkAnalysesToItem(item.id, [image.id]);
  if (patch) await updateItem(item.id, patch as never);
  await db.update(t.items).set({ reviewedVia: via }).where(eq(t.items.id, item.id));
  return item.id;
}
for (let i = 0; i < 12; i++) await garment(i, { brand: "Made-up Co" }, "edited");
for (let i = 12; i < 20; i++) await garment(i, null, "confirmed");
const glanced = await garment(20, { brand: "Glance" }, "opened");

const cases = await pickCases();
check("15 garments: 10 corrected, 5 left alone", cases.length === 15 && cases.filter((c) => c.corrected.size).length === 10, `${cases.length}`);
check("only the corrected field counts as corrected", cases.every((c) => [...c.corrected].every((f) => f === "brand")), JSON.stringify(cases.map((c) => [...c.corrected])));
check("a garment somebody only glanced at is not evidence", !cases.some((c) => c.itemId === glanced));

await runLabelEval("one");
const result = (m: string) => lines.find((l) => l.includes(`result model=${m} `)) ?? "";
check("Opus misses every corrected brand", result("claude-opus-5-6").includes("corrected=0/10"), result("claude-opus-5-6"));
check("the model that reads the brand gets them all", result("gemini-4-hydrogen").includes("corrected=10/10"), result("gemini-4-hydrogen"));
check("…and is marked down for inventing five", result("gemini-4-hydrogen").includes('"invented":5'), result("gemini-4-hydrogen"));
check("a model that fails is reported, not scored", result("gemini-helium").includes("answered=0 failed=15"), result("gemini-helium"));
check("the total is on the record", lines.some((l) => /done run=one garments=15 spent=\$/.test(l)), lines.at(-1));
check("nothing of the closet is logged", !lines.some((l) => /made-up|placeholder shirt/i.test(l)));

const opus = calls.find((c) => c.model === "claude-opus-5-6")!.body as { system: { text: string }[]; output_config: { format: { schema: unknown } } };
const gem = calls.find((c) => c.model === "gemini-4-hydrogen")!.body as {
  systemInstruction: { parts: { text: string }[] };
  generationConfig: { responseFormat: { text: { schema: unknown } } };
};
check("both get the same prompt", opus.system[0].text === gem.systemInstruction.parts[0].text);
check("both get the same schema", JSON.stringify(opus.output_config.format.schema) === JSON.stringify(gem.generationConfig.responseFormat.text.schema));

const rows = await db.select().from(t.modelCalls).where(eq(t.modelCalls.feature, "label_eval"));
check("every call is a cost row under its own feature", rows.length === 60, `${rows.length}`);
check("Gemini's thinking is billed as output", rows.some((r) => r.model === "gemini-4-hydrogen" && r.outputTokens === 200));

const before = calls.length;
await runLabelEval("one");
check("the same run name never spends twice", calls.length === before);

opusOutput = 10_000; // $0.20 a garment
await runLabelEval("two");
const spent = Number(/spent=\$([\d.]+)/.exec(lines.filter((l) => l.includes("done run=two")).at(-1) ?? "")?.[1]);
check("a dear model stops at the cap", spent > 0.5 && spent <= 1, `${spent}`);

console.warn = warn;
stub.close();
console.log(failures ? `\n${failures} failed` : "\nall good");
process.exit(failures ? 1 : 0);
