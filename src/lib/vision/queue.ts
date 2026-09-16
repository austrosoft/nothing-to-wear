/**
 * Background cutouts.
 *
 * The cutout takes 3-4.5s per photo. Running it on the upload path made every
 * capture wait on it, which is the wrong trade when the job is photographing a
 * whole wardrobe. It now runs after the fact, against the retained original, so
 * capture stays instant and the cutout appears when it is ready.
 *
 * Deliberately in-process rather than a separate worker: one person
 * photographing a wardrobe generates a handful of jobs at a time, and a queue
 * that survives a restart would be more machinery than the problem needs. A
 * missed cutout is regenerated the next time the image is asked for.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { hasVariant, readVariant, writeVariant } from "@/lib/storage/images";
import { cutout } from "./cutout";

/** Images being worked on right now, so a burst of requests starts one job. */
const inFlight = new Map<string, Promise<boolean>>();
/** Images that produced no clean cut; retrying on every page view is waste. */
const declined = new Set<string>();

/** How many cutouts may run at once. Each pegs a core for several seconds. */
const MAX_CONCURRENT = 2;
let running = 0;
const waiting: (() => void)[] = [];

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  running++;
  try {
    return await work();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

export type CutoutState = "ready" | "working" | "unavailable";

/** Whether a cutout exists, is being made, or was not possible. */
export async function cutoutState(imageId: string): Promise<CutoutState> {
  if (await hasVariant(imageId, "cutout")) return "ready";
  if (inFlight.has(imageId)) return "working";
  return declined.has(imageId) ? "unavailable" : "working";
}

/**
 * Ensures a cutout exists, starting one if needed. Safe to call repeatedly and
 * from several requests at once. Resolves true when a cutout is on disk.
 */
export function ensureCutout(imageId: string): Promise<boolean> {
  const existing = inFlight.get(imageId);
  if (existing) return existing;
  if (declined.has(imageId)) return Promise.resolve(false);

  const job = slot(async () => {
    if (await hasVariant(imageId, "cutout")) return true;

    // From the original, never the rendition: the rendition is lossy and may
    // already carry a rotation, and both would be baked into the cut.
    const source = (await readVariant(imageId, "original")) ?? (await readVariant(imageId, "full"));
    if (!source) return false;

    const result = await cutout(source);
    if (!result) {
      declined.add(imageId);
      return false;
    }

    await writeVariant(imageId, "cutout", result.png);
    return true;
  })
    .catch((err) => {
      console.warn(`[cutout] ${imageId} failed:`, err);
      declined.add(imageId);
      return false;
    })
    .finally(() => {
      inFlight.delete(imageId);
    });

  inFlight.set(imageId, job);
  return job;
}

/** Queues every stored photo that has no cutout yet. */
export async function backfillCutouts(): Promise<number> {
  const db = await getDb();
  const rows = await db.select({ id: t.images.id }).from(t.images);
  let queued = 0;
  for (const row of rows) {
    if (await hasVariant(row.id, "cutout")) continue;
    void ensureCutout(row.id);
    queued++;
  }
  return queued;
}

/** Called after a rotation invalidates an existing cut. */
export function forgetDeclined(imageId: string) {
  declined.delete(imageId);
}

export { eq };
