import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { geminiKeyError } from "./gemini-keys";
import { GarmentAnalysisSchema, type GarmentAnalysis } from "./schemas";
import { SYSTEM_PROMPT, type LabelInput } from "./tagging";

/** Tied with Opus over 15 real garments (label-eval.ts, 27 Dec 2026) at under half the price. */
export const GEMINI_LABEL_MODEL = "gemini-helium";

export interface LabelAnswer {
  analysis: GarmentAnalysis;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
  };
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The same prompt, photos and schema as Claude gets, at the same low effort. */
export async function labelWithGemini(model: string, input: LabelInput, key: string): Promise<LabelAnswer> {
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
  if (!res.ok) {
    const detail = `${res.status} ${raw?.error?.status ?? ""} ${raw?.error?.message ?? ""}`.slice(0, 300);
    throw geminiKeyError(res.status, raw?.error?.message, detail) ?? new Error(detail);
  }
  const text = (raw?.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
  const parsed = GarmentAnalysisSchema.safeParse(parse(text));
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
