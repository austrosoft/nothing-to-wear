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
 * original and downscales it in memory. On the test page the generated
 * picture goes back in the response as a data URL and is never written; the
 * only other row is the `model_calls` cost row, which is also what the daily
 * caps count.
 *
 * "PREVIEW HOW I LOOK" KEEPS ITS PICTURE (preview-01). "Any outfit (either
 * saved or generated) has a button to 'preview how I look' which then saves
 * it for future (you can always regenerate)". `previewLook` saves the result
 * as an owned upload and points `look_previews` at it, keyed by the SET of
 * garments — see `lib/outfits/previews.ts`.
 */
import sharp from "sharp";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { AppError, NotFoundError, UnreadableImageError } from "@/lib/errors";
import { currentAccountId } from "@/lib/accounts";
import { imageUrl } from "@/lib/images/url";
import { getItem, type Item } from "@/lib/items/repo";
import { getOutfit } from "@/lib/outfits/repo";
import { findPreview, keepPreview, previewSignature, type StoredPreview } from "@/lib/outfits/previews";
import {
  ACCEPTED_MIME,
  accountOwnsImage,
  CHIP_PX,
  deleteImage,
  imageInUse,
  readVariant,
  saveImage,
  writeVariant,
} from "@/lib/storage/images";
import { CATEGORY_TO_SLOT, isLayer, OUTFIT_SLOTS, tryOnGaps, type Category, type TryOnCore } from "@/lib/taxonomy";
import { priceOf } from "./client";
import { ensureFaceBox, forgetFaceBox, type FaceBox } from "./face-box";
import {
  GEMINI_IMAGE_MODEL,
  GeminiNoImageError,
  GeminiNotConfiguredError,
  generateImage,
  isGeminiConfigured,
  type GeminiImage,
} from "./gemini";
import {
  formatCost,
  TRYON_FILLERS,
  type LookPreview,
  type LookPreviewState,
  type PreviewResult,
  type TryOnResult,
} from "./tryon-shared";
import { metered, type ModelFeature } from "./usage";

/**
 * The person photo's longest edge. 2048, up from 1024 (preview-01): a small
 * face in a head-to-toe photo is a few dozen pixels at 1024, which is where
 * "the face comes out a bit odd" started.
 */
const PERSON_PX = 2048;
/** The face close-up's width. */
const FACE_PX = 768;
/** Padding around the measured head box, per side, as a fraction of its size. */
const FACE_PAD = 0.15;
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
 * The default try-on prompt. Image 1 is the person; with `face`, image 2 is a
 * close-up of the same person's head and hair (preview-01); the garments
 * follow, in the order given. `fillers` are the TRYON_FILLERS prompts for
 * slots the look leaves uncovered. Pronouns stay they/their: the prompt does
 * not know, and must not guess, who it is dressing.
 *
 * IDENTITY FIRST. "The face comes out a bit odd" — the identity line leads,
 * names what drifted (smile, hair), and points at the face reference.
 */
export function buildTryOnPrompt({
  garments,
  fillers,
  face = false,
}: {
  garments: PromptGarment[];
  fillers: string[];
  /** Whether image 2 is the face close-up. */
  face?: boolean;
}): string {
  const first = face ? 3 : 2;
  const last = first + garments.length - 1;
  const lines = [
    "Virtual try-on. Image 1 is a real photo of a person." +
      (face
        ? " Image 2 is a close-up crop of that SAME person's face, taken from image 1. It is a reference for detail only, not a second person and not a second face to add."
        : "") +
      " " +
      (garments.length
        ? garments.length === 1
          ? `Image ${first} is a photo of a garment.`
          : `Images ${first} to ${last} are photos of garments, one garment per image.`
        : "No garment photos are attached."),
    "",
    "Make one picture of THE SAME PERSON from image 1 wearing these clothes. It must look like an ordinary, unretouched photograph of a real person: not an illustration, not a fashion-model shoot, not an AI portrait.",
    "",
    "Keep the person exactly as they are in image 1. This matters more than anything else:",
    "- Body: the same build, weight and proportions. Not slimmer and not heavier — do not widen the face, neck, arms, waist or hips. Keep the head the same size relative to the shoulders.",
    "- Face: the same face shape, features, skin tone and expression." +
      (face ? " Check the details against image 2." : "") +
      " Do not redraw, widen or exaggerate the smile.",
    "- Anatomy: natural and correct. Exactly one mouth with one set of teeth, two eyes, two ears, two arms, five fingers on each hand.",
    "- Hair: the same colour, length, texture and parting.",
    "Do not beautify, age, retouch or restyle them. Keep their pose.",
  ];
  if (garments.length) {
    lines.push("", "Dress them in exactly these garments:");
    garments.forEach((g, i) => lines.push(`- Image ${i + first}: ${g.description}`));
    lines.push(
      "Reproduce each garment faithfully — the same colour, pattern, texture, details and fit as in its photo. Do not invent logos, prints or extra pieces.",
      "Layer them the way a person would wear them: outerwear over the top, a piece marked as an open layer worn open over the top or dress so both show, a top tucked or untucked as suits it.",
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
    "Remove any bag or accessory they are holding that is not listed.",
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

/** The person's photo, upright, at most 2048px, as JPEG. Never written to disk. */
export async function preparePerson(input: Buffer): Promise<GeminiImage> {
  try {
    const data = await sharp(input, { failOn: "none" })
      .rotate()
      .resize(PERSON_PX, PERSON_PX, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    return { mimeType: "image/jpeg", data: data.toString("base64") };
  } catch (err) {
    throw new UnreadableImageError(err instanceof Error ? err.message : String(err));
  }
}

/**
 * The face reference: `box` (fractions of the UPRIGHT image) padded 15% a
 * side, clamped to the picture, 768px wide. Null on any failure — a missing
 * face reference is never a reason not to make the picture.
 */
export async function prepareFace(input: Buffer, box: FaceBox): Promise<GeminiImage | null> {
  try {
    const upright = await sharp(input, { failOn: "none" }).rotate().toBuffer({ resolveWithObject: true });
    const W = upright.info.width;
    const H = upright.info.height;
    const padX = box.w * FACE_PAD;
    const padY = box.h * FACE_PAD;
    const left = Math.max(0, Math.floor((box.x - padX) * W));
    const top = Math.max(0, Math.floor((box.y - padY) * H));
    const right = Math.min(W, Math.ceil((box.x + box.w + padX) * W));
    const bottom = Math.min(H, Math.ceil((box.y + box.h + padY) * H));
    if (right - left < 8 || bottom - top < 8) return null;
    const data = await sharp(upright.data)
      .extract({ left, top, width: right - left, height: bottom - top })
      .resize({ width: FACE_PX })
      .jpeg({ quality: 88 })
      .toBuffer();
    return { mimeType: "image/jpeg", data: data.toString("base64") };
  } catch (err) {
    console.warn("[tryon] face crop skipped:", err instanceof Error ? err.message : err);
    return null;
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
  // Measure the face once, now, so the first try-on usually finds it done.
  // Not awaited: keeping a photo must not wait on a model, and a try-on that
  // starts first awaits this same measurement rather than starting another.
  if (previous !== saved.id) {
    await forgetFaceBox(accountId);
    void ensureFaceBox(accountId, saved.id);
  }
  return saved.id;
}

/** Forgets the kept photo: the pointer, and the image itself if nothing else uses it. */
export async function removeTryOnPhoto(accountId: string): Promise<boolean> {
  const previous = await keptTryOnPhotoId(accountId);
  const db = await getDb();
  await db.update(t.accounts).set({ tryonPhotoId: null }).where(eq(t.accounts.id, accountId));
  await forgetFaceBox(accountId);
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

/** What the try-on needs to know about a garment — an `Item` satisfies it. */
type Garment = Pick<Item, "name" | "category" | "subcategory" | "colors" | "primaryImageId" | "imageIds">;
type Piece = { item: Garment };

/** Body-covering slots first, in OUTFIT_SLOTS order; pieces with no slot dropped. */
function orderPieces<P extends Piece>(pieces: P[]): P[] {
  const rank = (p: Piece) => {
    const slot = CATEGORY_TO_SLOT[p.item.category as Category] ?? null;
    return slot === null ? -1 : OUTFIT_SLOTS.indexOf(slot);
  };
  return pieces.filter((p) => rank(p) >= 0).sort((a, b) => rank(a) - rank(b));
}

interface Dressed {
  image: GeminiImage;
  gaps: TryOnCore[];
  model: string;
  /** Image preparation plus the round trip — what she waited, server side. */
  totalMs: number;
  dollars: number | null;
}

/**
 * The one Gemini call both the test page and the kept preview make: the
 * person photo, the pieces' photos, gap fillers, the caps, the cost row.
 * Throws a readable AppError for every way it can fail, including a 422 when
 * Gemini answers with no picture.
 */
async function dress({
  accountId,
  photoId,
  pieces: input,
}: {
  accountId: string;
  /** An image id the caller has already checked belongs to `accountId`. */
  photoId: string;
  pieces: Piece[];
}): Promise<Dressed> {
  const t0 = Date.now();
  // The retained original, not a rendition: `full` is WebP at 1400 and the
  // original is what the phone sent (already ~1600 JPEG). Either way it goes
  // to 1024 here.
  const photo = (await readVariant(photoId, "original")) ?? (await readVariant(photoId, "full"));
  if (!photo) throw new AppError("Your photo is missing on the server. Add it again.", 400);
  const person = await preparePerson(photo);
  // Image 2, when the kept photo has a measured head box. Never blocks.
  const box = await ensureFaceBox(accountId, photoId);
  const face = box ? await prepareFace(photo, box) : null;
  const pieces = orderPieces(input).slice(0, MAX_GARMENTS);

  const garments: PromptGarment[] = [];
  const sent: Garment[] = [];
  const images: GeminiImage[] = face ? [person, face] : [person];
  for (const piece of pieces) {
    const id = piece.item.primaryImageId ?? piece.item.imageIds[0];
    const img = id ? await garmentImage(id) : null;
    if (!img) continue;
    const colours = piece.item.colors.map((c) => c.name).join(", ");
    garments.push({
      description: `${piece.item.name} (${isLayer(piece.item) ? "open layer" : piece.item.category}${colours ? `, ${colours}` : ""})`,
    });
    sent.push(piece.item);
    images.push(img);
  }

  // Gaps are read off the garments actually SENT: a piece whose photo is gone
  // cannot be drawn, so its slot needs a filler like any other.
  const gaps = tryOnGaps(sent);
  const prompt = buildTryOnPrompt({ garments, fillers: gaps.map((g) => TRYON_FILLERS[g].prompt), face: Boolean(face) });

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

  console.warn(
    `[tryon] account=${accountId} model=${model} garments=${garments.length} face=${face ? 1 : 0} filled=${gaps.join(",") || "-"} ` +
      `ms=${ms} in=${response.usage.input_tokens} out=${response.usage.output_tokens} ` +
      `result=${response.image ? "image" : `none:${response.reason}`}`,
  );

  if (!response.image) throw new GeminiNoImageError(response.reason ?? "unknown", response.text ?? undefined);

  return {
    image: response.image,
    gaps,
    model,
    totalMs: Date.now() - t0,
    dollars: priceOf(model, {
      input: response.usage.input_tokens,
      output: response.usage.output_tokens,
      cacheRead: 0,
      cacheWrite: 0,
    }),
  };
}

/**
 * One try-on for the signed-in account, dressing its kept photo. The outfit is read through
 * `getOutfit`, which scopes to `currentAccountId()` — somebody else's look is
 * a 404, the same as one that does not exist. The picture is returned, not
 * kept: this is the test page's path. The kept one is `previewLook`.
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
  const outfit = await getOutfit(outfitId);
  if (!outfit) throw new NotFoundError("That look is not in your closet.");
  const done = await dress({ accountId, photoId, pieces: outfit.pieces });
  return {
    image: `data:${done.image.mimeType};base64,${done.image.data}`,
    outfitId: outfit.id,
    outfitName: outfit.name,
    filled: done.gaps.map((g) => TRYON_FILLERS[g].label),
    seconds: Math.round(done.totalMs / 100) / 10,
    dollars: done.dollars,
    model: done.model,
  };
}

/* ------------------------------------------------------------------------ *
 * The kept preview (preview-01): "Preview how I look" on any look
 * ------------------------------------------------------------------------ */

function toPreview(stored: StoredPreview, keptPhotoId: string | null): LookPreview {
  return {
    imageId: stored.imageId,
    url: imageUrl(stored.imageId, "full"),
    filled: stored.filled.map((g) => TRYON_FILLERS[g].label),
    fromCurrentPhoto: stored.personImageId !== null && stored.personImageId === keptPhotoId,
  };
}

/**
 * What a screen needs to draw the control for one set of garments, with no
 * model call: the kept preview if there is one, whether a photo is kept, the
 * cost estimate. Pages call this server-side; the stylist fetches it.
 *
 * Foreign or unknown ids simply find nothing — the lookup is by this
 * account's own signatures, so it cannot say anything about another closet.
 */
export async function lookPreviewState(accountId: string, itemIds: string[]): Promise<LookPreviewState> {
  const [stored, photoId] = await Promise.all([
    itemIds.length ? findPreview(accountId, previewSignature(itemIds)) : Promise.resolve(null),
    keptTryOnPhotoId(accountId),
  ]);
  return {
    preview: stored ? toPreview(stored, photoId) : null,
    hasPhoto: photoId !== null,
    estimate: formatCost(estimateTryOnDollars()),
    configured: isGeminiConfigured(),
  };
}

/**
 * "Preview how I look": a picture of the signed-in account's kept photo
 * wearing exactly these garments, KEPT under the set's signature.
 *
 * - The garments are read through `getItem`, which scopes to the session —
 *   one id that is not in this closet is a 404 before anything is spent.
 * - A kept preview is returned as it is, with NO model call, unless
 *   `regenerate`. Then the new picture replaces it and the old one is deleted
 *   unless something else uses it.
 * - No key: 503. No kept photo: 400 "Add a photo of yourself first." Caps,
 *   metering and the safety-block 422 are `dress`'s, shared with the test page.
 */
export async function previewLook(
  itemIds: string[],
  { regenerate = false }: { regenerate?: boolean } = {},
): Promise<PreviewResult> {
  const accountId = await currentAccountId();
  const ids = [...new Set(itemIds)];
  if (!ids.length) throw new AppError("Pick at least one piece.", 400);

  const items: Item[] = [];
  for (const id of ids) {
    const item = await getItem(id);
    if (!item) throw new NotFoundError("That piece is not in your closet.");
    items.push(item);
  }

  const signature = previewSignature(ids);
  const existing = await findPreview(accountId, signature);
  if (existing && !regenerate) {
    const photoId = await keptTryOnPhotoId(accountId);
    return { ...toPreview(existing, photoId), cached: true, seconds: 0, dollars: null };
  }

  if (!isGeminiConfigured()) throw new GeminiNotConfiguredError();
  const photoId = await keptTryOnPhotoId(accountId);
  if (!photoId) throw new AppError("Add a photo of yourself first.", 400);

  const done = await dress({ accountId, photoId, pieces: items.map((item) => ({ item })) });

  let saved;
  try {
    saved = await saveImage(Buffer.from(done.image.data, "base64"), done.image.mimeType);
  } catch (err) {
    throw new AppError("Gemini sent back a picture that could not be read. Try again.", 502, err instanceof Error ? err.message : String(err));
  }
  // A `chip` rendition cut here, from the picture itself: the outfit cards
  // draw it in a 48x64 box, and asking the image route for a chip it does
  // not have would start a CUTOUT of a person. 192px wide is that box at 3x.
  try {
    const full = await readVariant(saved.id, "full");
    if (full) {
      await writeVariant(saved.id, "chip", await sharp(full).resize({ width: CHIP_PX, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer());
    }
  } catch (err) {
    console.warn("[tryon] preview chip not written:", err instanceof Error ? err.message : err);
  }
  const stored = await keepPreview(accountId, signature, {
    imageId: saved.id,
    personImageId: photoId,
    model: done.model,
    filled: done.gaps,
  });
  console.warn(`[tryon] preview kept account=${accountId} image=${saved.id} regenerate=${regenerate ? 1 : 0}`);
  return {
    ...toPreview(stored, photoId),
    cached: false,
    seconds: Math.round(done.totalMs / 100) / 10,
    dollars: done.dollars,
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
