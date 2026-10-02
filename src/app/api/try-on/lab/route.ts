import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { notFound } from "next/navigation";
import { handleError, ok } from "@/lib/api";
import { currentAccount } from "@/lib/accounts";
import { GEMINI_IMAGE_MODELS, GeminiNotConfiguredError, isGeminiConfigured } from "@/lib/ai/gemini";
import { LAB_TOKEN_ACCOUNT, runLab, tryOnLabEnabled } from "@/lib/ai/tryon";
import { NotFoundError, UnauthorizedError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** ~7.5MB of image as base64 per field — a phone photo, not a dump. */
const B64 = z.string().min(1).max(10_000_000);

const Input = z.object({
  model: z.enum(GEMINI_IMAGE_MODELS),
  prompt: z.string().min(1).max(8000).optional(),
  person: B64.optional(),
  garments: z.array(B64).max(10).default([]),
  aspectRatio: z
    .string()
    .regex(/^\d{1,2}:\d{1,2}$/, "aspectRatio looks like 3:4")
    .optional(),
});

/** Accepts `data:image/...;base64,` too, because that is what a browser makes. */
const decode = (b64: string) => Buffer.from(b64.replace(/^data:[^,]*,/, ""), "base64");

/**
 * Compared in constant time. Unset or empty means the token door is SHUT —
 * never "any token works", the same fail-closed shape as the invite code.
 */
function tokenMatches(given: string | null): boolean {
  const want = process.env.CLOTHER_TRYON_LAB_TOKEN?.trim();
  if (!want || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The try-on LAB (tryon-01): one raw Gemini call with whatever the
 * experimenter sends — a model, an optional prompt override (else the default
 * try-on prompt, which is returned so it can be read and varied), an optional
 * person, 0..10 garments. Reads nothing from any closet.
 *
 * DOES NOT EXIST unless `CLOTHER_TRYON_LAB=1` — Next's own 404, so on the
 * production service there is nothing to find. Meant for a separate Railway
 * test service where the key stays.
 *
 * Auth: a signed-in session, OR an `x-lab-token` header matching
 * `CLOTHER_TRYON_LAB_TOKEN` when that is set. A token call has no account, so
 * it is metered under LAB_TOKEN_ACCOUNT, never a guessed real one. Metered as
 * `tryon_lab`, with its own daily cap (CLOTHER_TRYON_LAB_DAILY), and counted
 * towards the global try-on cap.
 */
export async function POST(req: Request) {
  if (!tryOnLabEnabled()) notFound();
  try {
    const user = await currentAccount();
    const viaToken = !user && tokenMatches(req.headers.get("x-lab-token"));
    if (!user && !viaToken) {
      // A wrong token is the same answer as no session at all.
      if (req.headers.get("x-lab-token")) throw new NotFoundError("Not found");
      throw new UnauthorizedError();
    }
    if (!isGeminiConfigured()) throw new GeminiNotConfiguredError();

    const input = Input.parse(await req.json());
    const result = await runLab({
      accountId: user?.accountId ?? LAB_TOKEN_ACCOUNT,
      model: input.model,
      prompt: input.prompt,
      person: input.person ? decode(input.person) : undefined,
      garments: input.garments.map(decode),
      aspectRatio: input.aspectRatio,
    });
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
