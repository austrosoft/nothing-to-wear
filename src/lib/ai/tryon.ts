/**
 * Virtual try-on (tryon-01): a photo of the person plus the photos of one of
 * their own saved looks, sent to a Gemini image model, back comes a picture of
 * them wearing it. SERVER ONLY — sharp, the database, fetch.
 *
 * TEMPORARY EXPERIMENT. Open to any signed-in account by the owner's decision
 * on 2 Oct 2026 (he is testing it on the primary user's account as well as his own),
 * reachable by URL and from a quiet row on /account, never from the tab bar.
 * It exists to judge quality, speed and cost before any real feature; remove
 * it or gate it once that is decided.
 *
 * THE PERSON'S PHOTO IS KEPT; NOTHING ELSE IS. "I don't want to have to
 * continually upload a picture of myself every time. I just pick one."
 * (tryon-02.) It is an ordinary upload — `saveImage`, owned by the account,
 * files on disk, served by `/api/images/[id]` with its ownership check — and
 * `accounts.tryon_photo_id` points at it. Each generation reads the retained
 * original and downscales it in memory. The generated picture still goes back
 * in the response as a data URL and is never written, and the only other row
 * is the `model_calls` cost row, which is also what the daily caps count.
 */
import sharp from "sharp";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { AppError, NotFoundError, UnreadableImageError } from "@/lib/errors";
import { getOutfit } from "@/lib/outfits/repo";
import { ACCEPTED_MIME, accountOwnsImage, deleteImage, imageInUse, readVariant, saveImage } from "@/lib/storage/images";
import { CATEGORY_TO_SLOT, OUTFIT_SLOTS, tryOnGaps, type Category } from "@/lib/taxonomy";
import { priceOf } from "./client";
import { GEMINI_IMAGE_MODEL, GeminiNoImageError, generateImage, type GeminiImage } from "./gemini";
import { TRYON_FILLERS, type TryOnResult } from "./tryon-shared";
import { metered, type ModelFeature } from "./usage";

/** The person photo's longest edge. Enough for a face; small enough to send. */
const PERSON_PX = 1024;
/** Each garment's longest edge — a reference, not the subject. */
const GARMENT_PX = 768;
/**
 * At most this many garment photos per call. More references make the model
 * worse at keeping each one faithful, and a look rarely needs more; the
 * clothes that cover the body go first (see `orderPieces`).
 */
const MAX_GARMENTS = 6;

/* ------------------------------------------------------------------------ *
 * The prompt — exported so the lab can show it and vary it.
 * ------------------------------------------------------------------------ */

export interface PromptGarment {
  /** e.g. "Navy wool blazer (outerwear)". */
  description: string;
}

/**
 * The default try-on prompt. Image 1 is the person; images 2..n are the
 * garments, in the order given. `fillers` are the TRYON_FILLERS prompts for
 * slots the look leaves uncovered.
 */
export function buildTryOnPrompt({
  garments,
  fillers,
}: {
  garments: PromptGarment[];
  fillers: string[];
}): string {
  const lines = [
    "Virtual try-on. Image 1 is a photo of a person. " +
      (garments.length
        ? `Images 2 to ${garments.length + 1} are photos of garments, one garment per image.`
        : "No garment photos are attached."),
    "",
    "Make one photorealistic picture of THE SAME PERSON from image 1 wearing these clothes.",
    "Keep the person exactly as they are: the same face, identity, body shape, skin tone, hair, pose and expression. Do not slim, age, beautify or restyle them.",
  ];
  if (garments.length) {
    lines.push("", "Dress them in exactly these garments:");
    garments.forEach((g, i) => lines.push(`- Image ${i + 2}: ${g.description}`));
    lines.push(
      "Reproduce each garment faithfully — the same colour, pattern, texture, details and fit as in its photo. Do not invent logos, prints or extra pieces.",
      "Layer them the way a person would wear them: outerwear over the top, a top tucked or untucked as suits it.",
    );
  }
  if (fillers.length) {
    lines.push(
      "",
      `The look has nothing for these, so also dress them in: ${fillers.join("; ")}. Keep these plain and neutral.`,
    );
  }
  lines.push(
    "",
    "The person must be fully clothed. No nudity, no underwear-only, no see-through clothing.",
    "Full body, head to toe, standing, facing the camera, on a plain light-grey studio background with soft even light. One person only, no text.",
  );
  return lines.join("\n");
}

/* ------------------------------------------------------------------------ *
 * Daily caps — counted from model_calls, so they survive a restart.
 * ------------------------------------------------------------------------ */

function envInt(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * GLOBAL across every account — it protects one small prepaid balance, so it
 * is the whole app's spend that matters, not one person's. Lab calls count
 * towards it too.
 */
export const tryOnDailyCap = () => envInt("CLOTHER_TRYON_DAILY", 20);
/** Per account per UTC day, so one person cannot use up everybody's tries. */
export const tryOnAccountDailyCap = () => envInt("CLOTHER_TRYON_ACCOUNT_DAILY", 10);
/** The lab's own ceiling (feature `tryon_lab`). */
export const tryOnLabDailyCap = () => envInt("CLOTHER_TRYON_LAB_DAILY", 60);

function utcMidnight(): number {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

/**
 * Calls started but not yet recorded, per feature and account. The count is
 * read from the table, which only gets a row once the call returns — without
 * this, five taps in the same second would all see the same count and all go
 * through. In-process, which is the same caveat `rate-limit.ts` carries.
 */
const inflight = new Map<string, number>();
const flightKey = (feature: ModelFeature, accountId: string) => `${feature}:${accountId}`;
function inflightCount(match: (key: string) => boolean): number {
  let n = 0;
  for (const [k, v] of inflight) if (match(k)) n += v;
  return n;
}

async function countSince(features: ModelFeature[], accountId?: string): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(t.modelCalls)
    .where(
      and(
        inArray(t.modelCalls.feature, features),
        gte(t.modelCalls.createdAt, utcMidnight()),
        accountId ? eq(t.modelCalls.accountId, accountId) : undefined,
      ),
    );
  return Number(row?.n ?? 0);
}

/** Throws a 429 with a sentence when a cap is reached; otherwise reserves a slot. */
async function reserve(feature: ModelFeature, accountId: string): Promise<() => void> {
  const all = inflightCount(() => true);
  const global = (await countSince(["tryon", "tryon_lab"])) + all;

  if (feature === "tryon_lab") {
    const lab = (await countSince(["tryon_lab"])) + inflightCount((k) => k.startsWith("tryon_lab:"));
    if (lab >= tryOnLabDailyCap()) {
      throw new AppError(`The try-on lab has used today's ${tryOnLabDailyCap()} generations. It resets at midnight UTC.`, 429);
    }
  } else {
    if (global >= tryOnDailyCap()) {
      throw new AppError(
        `Try-on has used today's ${tryOnDailyCap()} pictures across everyone. It resets at midnight UTC.`,
        429,
      );
    }
    const mine = (await countSince(["tryon"], accountId)) + (inflight.get(flightKey("tryon", accountId)) ?? 0);
    if (mine >= tryOnAccountDailyCap()) {
      throw new AppError(
        `You have had today's ${tryOnAccountDailyCap()} try-ons. More tomorrow (midnight UTC).`,
        429,
      );
    }
  }

  const key = flightKey(feature, accountId);
  inflight.set(key, (inflight.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (inflight.get(key) ?? 1) - 1;
    if (left > 0) inflight.set(key, left);
    else inflight.delete(key);
  };
}

/* ------------------------------------------------------------------------ *
 * Images
 * ------------------------------------------------------------------------ */

/** The person's photo, upright, at most 1024px, as JPEG. Never written to disk. */
export async function preparePerson(input: Buffer): Promise<GeminiImage> {
  try {
    const data = await sharp(input, { failOn: "none" })
      .rotate()
      .resize(PERSON_PX, PERSON_PX, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    return { mimeType: "image/jpeg", data: data.toString("base64") };
  } catch (err) {
    throw new UnreadableImageError(err instanceof Error ? err.message : String(err));
  }
}

async function garmentImage(imageId: string): Promise<GeminiImage | null> {
  // `full` is the 1400px WebP every photo has; `detail` exists only where a
  // cutout does, and nothing writes cutouts today.
  const buf = await readVariant(imageId, "full");
  if (!buf) return null;
  const data = await sharp(buf)
    .flatten({ background: "#ffffff" })
    .resize(GARMENT_PX, GARMENT_PX, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  return { mimeType: "image/jpeg", data: data.toString("base64") };
}

/* ------------------------------------------------------------------------ *
 * The kept photo (tryon-02)
 * ------------------------------------------------------------------------ */

/** The id of this account's kept try-on photo, or null. Ownership re-checked. */
export async function keptTryOnPhotoId(accountId: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db
    .select({ id: t.accounts.tryonPhotoId })
    .from(t.accounts)
    .where(eq(t.accounts.id, accountId))
    .limit(1);
  const id = row?.id ?? null;
  // Belt and braces: the pointer is only ever written with this account's own
  // upload, but a photo that is not theirs must never be dressed.
  if (!id || !(await accountOwnsImage(id, accountId))) return null;
  return id;
}

/** Lets go of a photo that is no longer the kept one — unless something else uses it. */
async function letGo(imageId: string | null) {
  if (imageId && !(await imageInUse(imageId))) await deleteImage(imageId);
}

/**
 * Keeps a new photo as this account's try-on photo and returns its id. The old
 * one is deleted unless anything else still points at it — photos are deduped
 * within a closet, so it may also be a garment's photo.
 */
export async function keepTryOnPhoto(accountId: string, photo: Buffer, mimeType: string): Promise<string> {
  let saved;
  try {
    saved = await saveImage(photo, ACCEPTED_MIME.has(mimeType) ? mimeType : "image/jpeg");
  } catch (err) {
    throw new UnreadableImageError(err instanceof Error ? err.message : String(err));
  }
  const previous = await keptTryOnPhotoId(accountId);
  const db = await getDb();
  await db.update(t.accounts).set({ tryonPhotoId: saved.id }).where(eq(t.accounts.id, accountId));
  if (previous && previous !== saved.id) await letGo(previous);
  return saved.id;
}

/** Forgets the kept photo: the pointer, and the image itself if nothing else uses it. */
export async function removeTryOnPhoto(accountId: string): Promise<boolean> {
  const previous = await keptTryOnPhotoId(accountId);
  const db = await getDb();
  await db.update(t.accounts).set({ tryonPhotoId: null }).where(eq(t.accounts.id, accountId));
  await letGo(previous);
  return previous !== null;
}

/** A rough cost for the button, BEFORE the tap: ~3k input tokens, one 1K image out. */
export function estimateTryOnDollars(model = GEMINI_IMAGE_MODEL): number | null {
  return priceOf(model, { input: 3000, output: 1290, cacheRead: 0, cacheWrite: 0 });
}

/* ------------------------------------------------------------------------ *
 * The try-on
 * ------------------------------------------------------------------------ */

type Piece = NonNullable<Awaited<ReturnType<typeof getOutfit>>>["pieces"][number];

/** Body-covering slots first, in OUTFIT_SLOTS order; pieces with no slot dropped. */
function orderPieces(pieces: Piece[]): Piece[] {
  const rank = (p: Piece) => {
    const slot = CATEGORY_TO_SLOT[p.item.category as Category] ?? null;
    return slot === null ? -1 : OUTFIT_SLOTS.indexOf(slot);
  };
  return pieces.filter((p) => rank(p) >= 0).sort((a, b) => rank(a) - rank(b));
}

/**
 * One try-on for the signed-in account, dressing its kept photo. The outfit is read through
 * `getOutfit`, which scopes to `currentAccountId()` — somebody else's look is
 * a 404, the same as one that does not exist.
 */
export async function runTryOn({
  accountId,
  photoId,
  outfitId,
}: {
  accountId: string;
  /** An image id the caller has already checked belongs to `accountId`. */
  photoId: string;
  outfitId: string;
}): Promise<TryOnResult> {
  const t0 = Date.now();
  const outfit = await getOutfit(outfitId);
  if (!outfit) throw new NotFoundError("That look is not in your closet.");

  // The retained original, not a rendition: `full` is WebP at 1400 and the
  // original is what the phone sent (already ~1600 JPEG). Either way it goes
  // to 1024 here.
  const photo = (await readVariant(photoId, "original")) ?? (await readVariant(photoId, "full"));
  if (!photo) throw new AppError("Your photo is missing on the server. Add it again.", 400);
  const person = await preparePerson(photo);
  const pieces = orderPieces(outfit.pieces).slice(0, MAX_GARMENTS);

  const garments: PromptGarment[] = [];
  const sentCategories: Category[] = [];
  const images: GeminiImage[] = [person];
  for (const piece of pieces) {
    const id = piece.item.primaryImageId ?? piece.item.imageIds[0];
    const img = id ? await garmentImage(id) : null;
    if (!img) continue;
    const colours = piece.item.colors.map((c) => c.name).join(", ");
    garments.push({
      description: `${piece.item.name} (${piece.item.category}${colours ? `, ${colours}` : ""})`,
    });
    sentCategories.push(piece.item.category as Category);
    images.push(img);
  }

  // Gaps are read off the garments actually SENT: a piece whose photo is gone
  // cannot be drawn, so its slot needs a filler like any other.
  const gaps = tryOnGaps(sentCategories);
  const prompt = buildTryOnPrompt({ garments, fillers: gaps.map((g) => TRYON_FILLERS[g].prompt) });

  const model = GEMINI_IMAGE_MODEL;
  const release = await reserve("tryon", accountId);
  const started = Date.now();
  let response;
  try {
    response = await metered(accountId, "tryon", model, () =>
      generateImage({ prompt, images, model, aspectRatio: "3:4" }),
    );
  } finally {
    release();
  }
  const ms = Date.now() - started;
  // What he waited, server side: image preparation plus the round trip.
  const totalMs = Date.now() - t0;

  console.warn(
    `[tryon] account=${accountId} model=${model} garments=${garments.length} filled=${gaps.join(",") || "-"} ` +
      `ms=${ms} in=${response.usage.input_tokens} out=${response.usage.output_tokens} ` +
      `result=${response.image ? "image" : `none:${response.reason}`}`,
  );

  if (!response.image) throw new GeminiNoImageError(response.reason ?? "unknown", response.text ?? undefined);

  return {
    image: `data:${response.image.mimeType};base64,${response.image.data}`,
    outfitId: outfit.id,
    outfitName: outfit.name,
    filled: gaps.map((g) => TRYON_FILLERS[g].label),
    seconds: Math.round(totalMs / 100) / 10,
    dollars: priceOf(model, {
      input: response.usage.input_tokens,
      output: response.usage.output_tokens,
      cacheRead: 0,
      cacheWrite: 0,
    }),
    model,
  };
}

/* ------------------------------------------------------------------------ *
 * The lab — raw experiments, CLOTHER_TRYON_LAB=1 only
 * ------------------------------------------------------------------------ */

export function tryOnLabEnabled(): boolean {
  return process.env.CLOTHER_TRYON_LAB?.trim() === "1";
}

/**
 * What a token-authenticated lab call is metered under. `model_calls`
 * requires an account and a token call has none; this is a label that can
 * never be a real account id (those are nanoids), so the cost shows up on
 * /admin as its own line rather than charged to somebody's closet.
 */
export const LAB_TOKEN_ACCOUNT = "lab:token";

export interface LabResult {
  image: string | null;
  /** Everything: image preparation plus the Gemini round trip. */
  ms: number;
  /** The Gemini round trip alone. */
  requestMs: number;
  usage: { in: number; out: number };
  costUsd: number | null;
  finishReason: string | null;
  text?: string;
  prompt: string;
}

/**
 * One raw call with whatever the experimenter sends: a model, an optional
 * prompt (else the default try-on prompt), an optional person, 0..10
 * garments. No outfit, no closet — nothing of anybody's wardrobe is read.
 */
export async function runLab({
  accountId,
  model,
  prompt,
  person,
  garments,
  aspectRatio,
}: {
  accountId: string;
  model: string;
  prompt?: string;
  person?: Buffer;
  garments: Buffer[];
  aspectRatio?: string;
}): Promise<LabResult> {
  const started = Date.now();
  const images: GeminiImage[] = [];
  if (person) images.push(await preparePerson(person));
  for (const g of garments) {
    try {
      const data = await sharp(g, { failOn: "none" })
        .rotate()
        .resize(GARMENT_PX, GARMENT_PX, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toBuffer();
      images.push({ mimeType: "image/jpeg", data: data.toString("base64") });
    } catch (err) {
      throw new UnreadableImageError(err instanceof Error ? err.message : String(err));
    }
  }
  const text =
    prompt ??
    buildTryOnPrompt({
      garments: garments.map((_, i) => ({ description: `garment ${i + 1}` })),
      fillers: [],
    });

  const release = await reserve("tryon_lab", accountId);
  const requestStarted = Date.now();
  let response;
  try {
    response = await metered(accountId, "tryon_lab", model, () =>
      generateImage({ prompt: text, images, model, aspectRatio }),
    );
  } finally {
    release();
  }
  const requestMs = Date.now() - requestStarted;
  return {
    image: response.image ? `data:${response.image.mimeType};base64,${response.image.data}` : null,
    ms: Date.now() - started,
    requestMs,
    usage: { in: response.usage.input_tokens, out: response.usage.output_tokens },
    costUsd: priceOf(model, {
      input: response.usage.input_tokens,
      output: response.usage.output_tokens,
      cacheRead: 0,
      cacheWrite: 0,
    }),
    finishReason: response.finishReason ?? response.reason,
    ...(response.text ? { text: response.text } : {}),
    prompt: text,
  };
}
