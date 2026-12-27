/**
 * Which model labels garments best? SERVER ONLY, and off by default.
 *
 * Set `CLOTHER_LABEL_EVAL` to a run name and the server that holds the photos
 * reads ~15 garments with each candidate at boot, scores them against what a
 * person settled on, and logs the totals. Once per name: a marker file is
 * written before the first call, so a restart never spends twice.
 *
 * It lives here rather than in a script because the photos and the keys are
 * only on the server, and neither should leave it to be tested.
 *
 * Two scores, because one would mislead. A field somebody CORRECTED is one the
 * first model got wrong: a hard case with a human answer. A field LEFT ALONE
 * still holds the first model's own answer, so agreeing with it is partly
 * agreeing with Claude.
 *
 * Only counts are logged: no names, brands or photos.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { asc, desc, inArray, isNotNull } from "drizzle-orm";
import { DATA_DIR, getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { guardCategory } from "@/lib/items/category-check";
import { fitForCategory } from "@/lib/taxonomy";
import { priceOf } from "./client";
import { measure, sanitiseBox, type FaceBox } from "./face-box";
import { GarmentAnalysisSchema, type GarmentAnalysis } from "./schemas";
import { labelWithClaude, prepareLabel, SYSTEM_PROMPT, type LabelInput } from "./tagging";
import { metered } from "./usage";

const CAP_USD = 1;
const GARMENTS = 15;
/** Of those, how many should be ones a person corrected. */
const CORRECTED = 10;

const CANDIDATES = ["claude-opus-5-6", "claude-haiku-5-5", "gemini-4-hydrogen", "gemini-helium"] as const;

const FIELDS = ["category", "brand", "pattern", "fit", "color", "formality", "warmth", "seasons"] as const;
type Field = (typeof FIELDS)[number];
export type Comparable = Record<Field, string>;

function norm(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/&/g, "and").replace(/[^\p{L}\p{N}]+/gu, "");
}

function json<T>(value: string | null, fallback: T): T {
  try {
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** One garment's fields in a form two answers can be compared in. */
export function comparable(g: {
  name: string;
  subcategory?: string | null;
  category: string;
  brand?: string | null;
  pattern?: string | null;
  fit?: string | null;
  colors?: { name: string }[];
  formality: number;
  warmth: number;
  seasons?: string[];
}): Comparable {
  // What the app would file it under, so its own correction is nobody's mistake.
  const { category } = guardCategory({ ...g, subcategory: g.subcategory ?? null, brand: g.brand ?? null });
  return {
    category: norm(category),
    brand: norm(g.brand),
    pattern: norm(g.pattern),
    fit: norm(fitForCategory(category, g.fit)),
    color: norm(g.colors?.[0]?.name),
    formality: String(g.formality),
    warmth: String(g.warmth),
    seasons: [...(g.seasons ?? [])].sort().join(","),
  };
}

interface Case {
  itemId: string;
  accountId: string;
  imageIds: string[];
  truth: Comparable;
  corrected: Set<Field>;
}

/**
 * Garments a person endorsed, from the closet with the most of them: the most
 * corrected first, then ones left as they were, interleaved so that stopping
 * early still leaves both kinds.
 */
export async function pickCases(): Promise<Case[]> {
  const db = await getDb();
  const items = await db
    .select()
    .from(t.items)
    .where(inArray(t.items.reviewedVia, ["edited", "confirmed"]))
    .orderBy(asc(t.items.id));
  const analyses = await db
    .select()
    .from(t.itemAnalyses)
    .orderBy(desc(t.itemAnalyses.createdAt));
  const photos = await db.select().from(t.itemImages).orderBy(asc(t.itemImages.sortOrder));

  const cases: Case[] = [];
  for (const item of items) {
    const imageIds = photos.filter((p) => p.itemId === item.id).map((p) => p.imageId);
    // By photo, not by item_id: an answer from the capture path never gets one.
    const answer = analyses.find((a) => {
      if (a.accountId !== item.accountId) return false;
      const ids = json<string[]>(a.imageIds, []);
      return ids.length > 0 && ids.every((id) => imageIds.includes(id));
    });
    const said = json<GarmentAnalysis | null>(answer?.analysis ?? null, null);
    if (!said || !imageIds.length) continue;
    const truth = comparable({ ...item, colors: json(item.colors, []), seasons: json(item.seasons, []) });
    const before = comparable(said);
    cases.push({
      itemId: item.id,
      accountId: item.accountId,
      imageIds,
      truth,
      corrected: new Set(FIELDS.filter((f) => truth[f] !== before[f])),
    });
  }

  const byAccount = new Map<string, Case[]>();
  for (const c of cases) byAccount.set(c.accountId, [...(byAccount.get(c.accountId) ?? []), c]);
  const closet = [...byAccount.values()].sort((a, b) => b.length - a.length)[0] ?? [];

  const hard = closet.filter((c) => c.corrected.size).sort((a, b) => b.corrected.size - a.corrected.size);
  const easy = closet.filter((c) => !c.corrected.size);
  const nEasy = Math.min(easy.length, Math.max(GARMENTS - CORRECTED, GARMENTS - hard.length));
  const a = hard.slice(0, GARMENTS - nEasy);
  const b = easy.slice(0, nEasy);
  console.warn(`[label-eval] reviewed=${items.length} answers=${analyses.length} closet=${closet.length} corrected=${hard.length} using=${a.length}+${b.length}`);
  const out: Case[] = [];
  while (a.length || b.length) out.push(...a.splice(0, 2), ...b.splice(0, 1));
  return out;
}

interface Answer {
  analysis: GarmentAnalysis;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
  };
}

/** The same prompt, photos and schema as Claude gets, at the same low effort. */
async function labelWithGemini(model: string, input: LabelInput): Promise<Answer> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error("no GEMINI_API_KEY");
  const base = (process.env.GEMINI_BASE_URL?.trim() || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
  const res = await fetch(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [
        {
          role: "user",
          parts: [
            ...input.sources.map((s) => ({ inlineData: { mimeType: s.media_type, data: s.data } })),
            { text: input.text },
          ],
        },
      ],
      generationConfig: {
        maxOutputTokens: 4000,
        thinkingConfig: { thinkingLevel: "low" },
        responseFormat: {
          text: { mimeType: "APPLICATION_JSON", schema: zodOutputFormat(GarmentAnalysisSchema).schema },
        },
      },
    }),
    signal: AbortSignal.timeout(90_000),
  });
  const raw = (await res.json().catch(() => null)) as {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
    error?: { status?: string; message?: string };
  } | null;
  if (!res.ok) throw new Error(`${res.status} ${raw?.error?.status ?? ""} ${raw?.error?.message ?? ""}`.slice(0, 300));
  const text = (raw?.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
  const parsed = GarmentAnalysisSchema.safeParse(json<unknown>(text, null));
  if (!parsed.success) throw new Error(`unusable answer (${raw?.candidates?.[0]?.finishReason ?? "no answer"})`);
  const u = raw?.usageMetadata;
  return {
    analysis: parsed.data,
    usage: {
      input_tokens: u?.promptTokenCount ?? 0,
      output_tokens: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
    },
  };
}

async function ask(model: string, input: LabelInput): Promise<Answer> {
  if (model.startsWith("gemini-")) return labelWithGemini(model, input);
  const r = await labelWithClaude(model, input);
  if (!r.parsed_output) throw new Error(`no structured answer (${r.stop_reason})`);
  return { analysis: r.parsed_output, usage: r.usage };
}

interface Tally {
  answered: number;
  failed: number;
  dollars: number;
  ms: number[];
  corrected: [number, number];
  left: [number, number];
  fields: Record<Field, [number, number]>;
  near: [number, number];
  brand: { right: number; missed: number; wrong: number; invented: number };
}

export function score(tally: Tally, c: Pick<Case, "truth" | "corrected">, answer: Comparable) {
  tally.answered++;
  for (const f of FIELDS) {
    const right = answer[f] === c.truth[f] ? 1 : 0;
    const bucket = c.corrected.has(f) ? tally.corrected : tally.left;
    bucket[0] += right;
    bucket[1]++;
    tally.fields[f][0] += right;
    tally.fields[f][1]++;
    if (f === "formality" || f === "warmth") {
      tally.near[0] += Math.abs(Number(answer[f]) - Number(c.truth[f])) <= 1 ? 1 : 0;
      tally.near[1]++;
    }
  }
  if (c.truth.brand) {
    if (answer.brand === c.truth.brand) tally.brand.right++;
    else if (!answer.brand) tally.brand.missed++;
    else tally.brand.wrong++;
  } else if (answer.brand) tally.brand.invented++;
}

export function emptyTally(): Tally {
  return {
    answered: 0,
    failed: 0,
    dollars: 0,
    ms: [],
    corrected: [0, 0],
    left: [0, 0],
    fields: Object.fromEntries(FIELDS.map((f) => [f, [0, 0]])) as unknown as Tally["fields"],
    near: [0, 0],
    brand: { right: 0, missed: 0, wrong: 0, invented: 0 },
  };
}

/** Overlap of two boxes, 0 to 1. */
function overlap(a: FaceBox, b: FaceBox): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
}

/** Which Haiku finds the head? Each twice, against Opus and against the box in use. Under 2 cents. */
async function checkFaceBox() {
  const db = await getDb();
  const rows = await db
    .select({ id: t.accounts.id, raw: t.accounts.tryonFaceBox })
    .from(t.accounts)
    .where(isNotNull(t.accounts.tryonFaceBox));
  for (const row of rows.slice(0, 3)) {
    const stored = json<{ photoId?: string; box?: FaceBox | null } | null>(row.raw, null);
    const old = stored?.box ? sanitiseBox(stored.box) : null;
    const photoId = stored?.photoId;
    if (!photoId || !old) continue;
    const models = ["claude-opus-5-6", "claude-haiku-4-5", "claude-haiku-4-5", "claude-haiku-5-5", "claude-haiku-5-5"];
    const boxes = await Promise.all(
      models.map((model) =>
        measure(row.id, photoId, model).catch((err) => {
          console.warn(`[label-eval] face-box ${model} failed:`, err instanceof Error ? err.message.slice(0, 200) : err);
          return null;
        }),
      ),
    );
    const vs = (a: FaceBox | null, b: FaceBox | null) => (a && b ? overlap(a, b).toFixed(2) : "none");
    models.forEach((model, i) =>
      console.warn(`[label-eval] face-box model=${model} vsOpus=${vs(boxes[i], boxes[0])} vsStored=${vs(boxes[i], old)}`),
    );
  }
}

export async function runLabelEval(run: string): Promise<void> {
  try {
    if (!/^[\w-]{1,40}$/.test(run)) return console.warn("[label-eval] bad run name, not running");
    try {
      await fs.writeFile(path.join(DATA_DIR, `label-eval-${run}.started`), new Date().toISOString(), { flag: "wx" });
    } catch {
      return console.warn(`[label-eval] run=${run} already ran (or no marker could be written), not running`);
    }

    const cases = await pickCases();
    const tallies = new Map<string, Tally>(CANDIDATES.map((m) => [m, emptyTally()]));
    let spent = 0;
    let dearest = 0;
    let done = 0;

    for (const c of cases) {
      // Room for a garment half again as dear as the dearest yet, or stop.
      if (spent + Math.max(0.12, dearest * 1.5) > CAP_USD) {
        console.warn(`[label-eval] stopping at the cap spent=$${spent.toFixed(3)}`);
        break;
      }
      const input = await prepareLabel(c.imageIds);
      const costs = await Promise.all(
        CANDIDATES.map(async (model) => {
          const tally = tallies.get(model)!;
          const started = Date.now();
          try {
            const { analysis, usage } = await metered(c.accountId, "label_eval", model, () => ask(model, input));
            tally.ms.push(Date.now() - started);
            const dollars =
              priceOf(model, {
                input: usage.input_tokens,
                output: usage.output_tokens,
                cacheRead: usage.cache_read_input_tokens ?? 0,
                cacheWrite: usage.cache_creation_input_tokens ?? 0,
              }) ?? 0;
            tally.dollars += dollars;
            score(tally, c, comparable(analysis));
            return dollars;
          } catch (err) {
            tally.failed++;
            console.warn(`[label-eval] ${model} failed:`, err instanceof Error ? err.message.slice(0, 300) : err);
            // It may have been billed. Assume a dear one.
            return 0.03;
          }
        }),
      );
      const total = costs.reduce((a, b) => a + b, 0);
      spent += total;
      dearest = Math.max(dearest, total);
      done++;
      // Every call failing twice over is a broken setup, not a result.
      if (done === 2 && [...tallies.values()].every((x) => !x.answered)) break;
    }

    await checkFaceBox();

    for (const [model, x] of tallies) {
      const ms = [...x.ms].sort((a, b) => a - b)[Math.floor(x.ms.length / 2)] ?? 0;
      console.warn(
        `[label-eval] result model=${model} answered=${x.answered} failed=${x.failed}` +
          ` corrected=${x.corrected.join("/")} left=${x.left.join("/")} near=${x.near.join("/")}` +
          ` brand=${JSON.stringify(x.brand)} fields=${FIELDS.map((f) => `${f}:${x.fields[f].join("/")}`).join(",")}` +
          ` medianMs=${ms} perGarment=$${x.answered ? (x.dollars / x.answered).toFixed(4) : "?"} total=$${x.dollars.toFixed(3)}`,
      );
    }
    console.warn(`[label-eval] done run=${run} garments=${done} spent=$${spent.toFixed(3)}`);
  } catch (err) {
    console.warn("[label-eval] stopped:", err instanceof Error ? err.message : err);
  }
}
