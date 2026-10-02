import { AppError } from "@/lib/errors";

/**
 * Google Gemini, for image generation (tryon-01). SERVER ONLY.
 *
 * Plain `fetch` against the REST endpoint rather than an SDK: one call shape,
 * no new dependency, and `GEMINI_BASE_URL` lets the tests point it at a local
 * stub so no test ever spends money or needs a key.
 *
 *   POST {base}/v1beta/models/{model}:generateContent
 *   x-goog-api-key: GEMINI_API_KEY
 *
 * Request and response field names are the camelCase forms from the
 * GenerateContent reference (ai.google.dev/api/generate-content): `contents[]
 * .parts[]` of `{ text }` or `{ inlineData: { mimeType, data } }`,
 * `generationConfig.responseModalities: ["IMAGE"]`; back come `candidates[]
 * .content.parts[]`, `candidates[].finishReason`, `promptFeedback
 * .blockReason` and `usageMetadata.{promptTokenCount,candidatesTokenCount}`.
 * The parser also accepts snake_case `inline_data`, which the REST surface
 * has been seen to echo.
 *
 * The key is read here and only here, and never appears in an error.
 */

/**
 * The image models the app knows a price for (see PRICES in client.ts).
 * `gemini-2.5-flash-image` was shut down on 2 Oct 2026 and is deliberately
 * absent. The lab route accepts only these.
 */
export const GEMINI_IMAGE_MODELS = [
  "gemini-3.1-flash-lite-image",
  "gemini-3.1-flash-image",
  "gemini-3-pro-image",
] as const;
export type GeminiImageModel = (typeof GEMINI_IMAGE_MODELS)[number];

/** Cheapest by default: this is an experiment in whether it is good enough. */
export const GEMINI_IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL?.trim() || "gemini-3.1-flash-lite-image";

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

export class GeminiNotConfiguredError extends AppError {
  constructor() {
    super("Gemini key not set — add GEMINI_API_KEY to the server's environment to try this.", 503);
  }
}

/** Gemini answered, but with no picture in it (a safety block, usually). */
export class GeminiNoImageError extends AppError {
  constructor(reason: string, detail?: string) {
    super(
      `Gemini sent back no picture (reason: ${reason}). Try another photo or another look.`,
      422,
      detail,
    );
  }
}

export interface GeminiImage {
  mimeType: string;
  /** base64 */
  data: string;
}

/**
 * The shape `metered()` reads — Anthropic's names, because `model_calls` was
 * built for those. Gemini's prompt tokens are input, candidate tokens output.
 */
export interface GeminiUsage {
  input_tokens: number;
  output_tokens: number;
}

export interface GeminiImageResponse {
  image: GeminiImage | null;
  /** The first candidate's finishReason, as Google sent it. */
  finishReason: string | null;
  /** Why there is no image, when there is none. */
  reason: string | null;
  /** Any text the model wrote alongside (or instead of) the picture. */
  text: string | null;
  usage: GeminiUsage;
}

interface Part {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; mimeType?: string; data?: string };
}
interface RawResponse {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string; finishMessage?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  error?: { message?: string; status?: string };
}

/**
 * One generateContent call asking for an IMAGE back. Returns the image or the
 * reason there is none — never throws for "no image", so the caller can meter
 * a call Google billed for even when the answer was a refusal. Throws an
 * AppError for transport and HTTP failures.
 */
export async function generateImage({
  prompt,
  images,
  model = GEMINI_IMAGE_MODEL,
  aspectRatio,
}: {
  prompt: string;
  images: GeminiImage[];
  model?: string;
  /** e.g. "3:4" — sent as `generationConfig.imageConfig.aspectRatio`. */
  aspectRatio?: string;
}): Promise<GeminiImageResponse> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new GeminiNotConfiguredError();

  const base = (process.env.GEMINI_BASE_URL?.trim() || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const body = {
    contents: [
      {
        role: "user",
        parts: [
          { text: prompt },
          ...images.map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.data } })),
        ],
      },
    ],
    generationConfig: {
      responseModalities: ["IMAGE"],
      ...(aspectRatio ? { imageConfig: { aspectRatio } } : {}),
    },
  };

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new AppError(
      timedOut ? "Gemini took too long to answer. Try again." : "Could not reach Gemini. Try again.",
      timedOut ? 504 : 502,
      err instanceof Error ? err.message : String(err),
    );
  }

  const raw = (await res.json().catch(() => null)) as RawResponse | null;
  if (!res.ok) {
    // Google's own sentence goes to `detail` only; the person reads ours.
    const detail = `${res.status} ${raw?.error?.status ?? ""} ${raw?.error?.message ?? ""}`.trim();
    if (res.status === 400 && /api key/i.test(raw?.error?.message ?? "")) {
      throw new AppError("The Gemini key was rejected — check GEMINI_API_KEY.", 503, detail);
    }
    if (res.status === 401 || res.status === 403) {
      throw new AppError("The Gemini key was rejected — check GEMINI_API_KEY.", 503, detail);
    }
    if (res.status === 429) throw new AppError("Gemini is rate-limiting us. Give it a minute.", 429, detail);
    if (res.status === 404) throw new AppError(`Gemini does not know the model "${model}" — check GEMINI_IMAGE_MODEL.`, 502, detail);
    throw new AppError("Gemini could not make that picture. Try again.", 502, detail);
  }

  const usage: GeminiUsage = {
    input_tokens: raw?.usageMetadata?.promptTokenCount ?? 0,
    output_tokens: raw?.usageMetadata?.candidatesTokenCount ?? 0,
  };
  const candidate = raw?.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];
  let image: GeminiImage | null = null;
  const texts: string[] = [];
  for (const part of parts) {
    const inline = part.inlineData ?? part.inline_data;
    const mimeType = part.inlineData?.mimeType ?? part.inline_data?.mime_type ?? part.inline_data?.mimeType;
    if (!image && inline?.data) image = { mimeType: mimeType || "image/png", data: inline.data };
    if (part.text) texts.push(part.text);
  }

  const reason = image
    ? null
    : raw?.promptFeedback?.blockReason ??
      candidate?.finishReason ??
      (raw?.candidates?.length ? "no image in the answer" : "no answer");

  return { image, reason, finishReason: candidate?.finishReason ?? null, text: texts.join(" ").trim() || null, usage };
}
