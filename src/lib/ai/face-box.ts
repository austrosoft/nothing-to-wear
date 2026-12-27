/**
 * The try-on FACE REFERENCE (preview-01). SERVER ONLY — the database and the SDK.
 *
 * "The face comes out a bit odd." Measured on a stand-in with a small face: a
 * close-up of the head and hair, sent as image 2 beside the full photo, kept
 * the smile, nose and brows closer — same speed (~6s), same cost (~4¢).
 *
 * The box is found ONCE per kept photo, by the cheapest Claude vision model,
 * and stored on the account naming the photo it was measured on. It NEVER
 * blocks a picture: no key, a failed call, or "no face found" all mean the
 * try-on goes ahead without a face reference.
 */
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { toClaudeImageSource } from "@/lib/storage/images";
import { getClient, isAIConfigured } from "./client";
import { metered } from "./usage";

/**
 * Cheapest vision model: this is a bounding box, not judgement. On a real photo
 * (27 Dec 2026, label-eval.ts) 5.5 drew the box Opus drew, overlap 0.83 and 0.84,
 * and 4.5 did not, 0.25 and 0.22.
 */
export const FACE_MODEL = "claude-haiku-5-5";

export interface FaceBox {
  /** Fractions 0..1 of the upright image: left, top, width, height. */
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Stored {
  photoId: string;
  box: FaceBox | null;
  /** Who measured it. A box from any model but FACE_MODEL is measured again. */
  model?: string;
}

const Frac = z.number().describe("A fraction of the image's width or height, from 0 to 1.");
const FaceBoxSchema = z.object({
  found: z.boolean().describe("False when there is no person's face in the photo."),
  x: Frac.describe("Left edge of the box, as a fraction of the image width (0 = left edge)."),
  y: Frac.describe("Top edge of the box, as a fraction of the image height (0 = top edge)."),
  w: Frac.describe("Width of the box, as a fraction of the image width."),
  h: Frac.describe("Height of the box, as a fraction of the image height."),
});

const PROMPT =
  "This is a photo of one person. Give the bounding box that covers their whole head and all of their hair, " +
  "from the top of the hair down to the shoulders, as fractions of the image's width and height. " +
  "If there is no person's face in the photo, set found to false.";

function clamp01(n: number) {
  return Math.min(1, Math.max(0, n));
}

/** A box the crop can use, or null for nonsense (zero size, off the image). */
export function sanitiseBox(raw: { x: number; y: number; w: number; h: number }): FaceBox | null {
  const x = clamp01(raw.x);
  const y = clamp01(raw.y);
  const w = Math.min(clamp01(raw.w), 1 - x);
  const h = Math.min(clamp01(raw.h), 1 - y);
  if (!(w > 0.02 && h > 0.02)) return null;
  return { x, y, w, h };
}

function parseStored(raw: string | null | undefined): Stored | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Stored;
    if (typeof v?.photoId !== "string") return null;
    return { photoId: v.photoId, box: v.box ? sanitiseBox(v.box) : null, model: v.model };
  } catch {
    return null;
  }
}

async function readStored(accountId: string): Promise<Stored | null> {
  const db = await getDb();
  const [row] = await db
    .select({ raw: t.accounts.tryonFaceBox })
    .from(t.accounts)
    .where(eq(t.accounts.id, accountId))
    .limit(1);
  return parseStored(row?.raw);
}

async function writeStored(accountId: string, value: Stored | null) {
  const db = await getDb();
  await db
    .update(t.accounts)
    .set({ tryonFaceBox: value ? JSON.stringify(value) : null })
    .where(eq(t.accounts.id, accountId));
}

/** One measurement per photo at a time: the upload kicks it off, the try-on awaits the same one. */
const inflight = new Map<string, Promise<FaceBox | null>>();

export async function measure(accountId: string, photoId: string, model = FACE_MODEL): Promise<FaceBox | null> {
  const client = getClient();
  const source = await toClaudeImageSource(photoId, "full");
  const call = () =>
    client.messages.parse(
      {
        model,
        // The 5.x models think by default and thinking counts against the cap: at
        // the old 300 it could be spent before the box was written.
        max_tokens: 2000,
        // Haiku 4.5 rejects an effort.
        output_config: { ...(model === "claude-haiku-4-5" ? {} : { effort: "low" as const }), format: zodOutputFormat(FaceBoxSchema) },
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source },
              { type: "text", text: PROMPT },
            ],
          },
        ],
      },
      { timeout: 20_000, maxRetries: 1 },
    );
  const response = await metered(accountId, "tryon_face", model, call);
  const out = response.parsed_output;
  return out?.found ? sanitiseBox(out) : null;
}

/**
 * The head-and-hair box of `photoId`, measuring it if it has not been. Never
 * throws: every failure is "no face reference this time". A clean "no face"
 * answer is stored so it is not asked again; a failed call is not, so the
 * next try-on asks again.
 */
export async function ensureFaceBox(accountId: string, photoId: string): Promise<FaceBox | null> {
  try {
    const stored = await readStored(accountId);
    const same = stored?.photoId === photoId ? stored : null;
    if (same?.model === FACE_MODEL) return same.box;
    // An older model's box still beats none when it cannot be measured again.
    if (!isAIConfigured()) return same?.box ?? null;

    const key = `${accountId}:${photoId}`;
    let pending = inflight.get(key);
    if (!pending) {
      pending = (async () => {
        try {
          const box = await measure(accountId, photoId);
          await writeStored(accountId, { photoId, box, model: FACE_MODEL });
          console.warn(`[tryon] face box account=${accountId} photo=${photoId} ${box ? "found" : "none"}`);
          return box;
        } catch (err) {
          console.warn(
            `[tryon] face box failed account=${accountId} photo=${photoId}:`,
            err instanceof Error ? err.message : err,
          );
          return same?.box ?? null;
        } finally {
          inflight.delete(key);
        }
      })();
      inflight.set(key, pending);
    }
    return await pending;
  } catch (err) {
    console.warn("[tryon] face box skipped:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** The photo changed: forget the old box (it names the old photo anyway). */
export async function forgetFaceBox(accountId: string): Promise<void> {
  try {
    await writeStored(accountId, null);
  } catch {
    /* harmless: a stale box names a photo that is no longer kept */
  }
}
