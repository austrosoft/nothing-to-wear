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
import path from "node:path";
import { spawn } from "node:child_process";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { UPLOADS_DIR, hasVariant, readVariant, writeVariant } from "@/lib/storage/images";
import { cutout } from "./cutout";

/** Images being worked on right now, so a burst of requests starts one job. */
const inFlight = new Map<string, Promise<boolean>>();
/** Images that produced no clean cut; retrying on every page view is waste. */
const declined = new Set<string>();

/**
 * How many cutouts may run at once.
 *
 * One, not two, and the reason is memory rather than CPU. Each job spawns a
 * worker that loads ~149MB of matting weights plus an ONNX runtime, and the
 * production container has 1GB for everything including the Next server. Two
 * at once does not fit, and the way it does not fit is the OOM killer taking
 * the server down mid-upload — which surfaces to whoever is photographing
 * their wardrobe as a 502, and looks exactly like a failed deploy.
 *
 * Raise it only alongside the container's memory, and measure rather than
 * assume: the ceiling here is RSS, not cores.
 */
const MAX_CONCURRENT = 1;

const WORKER = path.join(process.cwd(), "scripts", "cutout-worker.mjs");

/**
 * Runs the model in a worker thread.
 *
 * In the server process this work blocks the event loop, and the symptom is not
 * a slow cutout: navigations fail with "Failed to fetch RSC payload", chunks
 * fail to load, and the app appears broken — during a bulk import, which is
 * exactly when a dozen of these are queued at once.
 *
 * Resolves false rather than throwing when the worker cannot run at all (no
 * model installed, no worker file), so the caller falls back in-process.
 */
function runInWorker(sourcePath: string, outPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      /*
       * spawn(node, [script]) rather than fork(script).
       *
       * fork() takes a module path, and Turbopack statically analyses that
       * argument and tries to pull the target into the build graph — the
       * production build failed with "Can't resolve './ROOT/scripts/
       * cutout-worker.mjs'", and it kept failing when the path was assembled at
       * runtime, because it then tried to resolve the whole directory. Passing
       * the script as an ordinary argv entry gives the bundler nothing that
       * looks like an import. "ipc" in stdio keeps the message channel fork()
       * would have set up.
       *
       * A worker thread was tried before either: Next registers
       * module-resolution hooks that a thread inherits, and the model import
       * came back "Failed to load external module". A separate process with no
       * inherited loader flags resolves it the ordinary Node way.
       */
      child = spawn(process.execPath, [WORKER, sourcePath, outPath], {
        stdio: ["ignore", "ignore", "pipe", "ipc"],
      });
    } catch {
      resolve(false);
      return;
    }

    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      child.kill();
      resolve(value);
    };

    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk).slice(0, 500);
    });

    child.on("message", (msg) => {
      const m = msg as { ok: boolean; coverage?: number; error?: string };
      if (!m.ok) console.warn(`[cutout] model declined: ${m.error}`);
      finish(Boolean(m.ok));
    });
    child.on("error", (err: Error) => {
      console.warn("[cutout] worker error:", err.message);
      finish(false);
    });
    child.on("exit", (code) => {
      if (!settled && code !== 0 && stderr) console.warn(`[cutout] worker exited ${code}: ${stderr}`);
      finish(false);
    });
  });
}

let running = 0;
const waiting: (() => void)[] = [];

/** Caps how many cutouts run at once, so a bulk import does not fork twelve. */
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
 * Whether cutouts may run at all.
 *
 * OFF BY DEFAULT, and that is not caution — it is measured. On the production
 * container every upload produced this, four times in five minutes:
 *
 *   20:24:22  [cutout] ... AGPL-3.0 ...      (the worker starting)
 *   20:24:42  Killed                          (the OOM killer, 20s later)
 *   20:24:42  ✓ Ready in 182ms                (Next restarting)
 *
 * The matting model is ~149MB of weights and it does not fit alongside the
 * server in the memory this service has. The container died on every single
 * photo, and the upload the user was waiting on came back 502 — which looked
 * exactly like a deploy-swap failure and was misdiagnosed as one twice.
 *
 * The owner also asked for precisely this, hours before it broke anything:
 * "for now in the path, no — I just need to make sure that everything is
 * horizontal the way I took the image." Rotation is on the upload path;
 * cutouts are not.
 *
 * Set CLOTHER_CUTOUT to a strategy ("auto", "model", "floodfill") to re-enable,
 * once there is either a bigger container or a smaller model. Everything
 * downstream already copes: `/api/images` serves the thumb or full rendition
 * when no cutout exists, so the closet simply shows the photo instead of the
 * cut.
 *
 * ONE variable, the same one `cutout()` reads. A separate CLOTHER_CUTOUTS was
 * briefly added here and that was a mistake: two switches differing by one
 * letter, either of which silently wins, is how someone later spends an hour
 * wondering why the setting they changed did nothing.
 */
export function cutoutsEnabled(): boolean {
  const configured = process.env.CLOTHER_CUTOUT?.trim().toLowerCase() ?? "none";
  return configured !== "none" && configured !== "off" && configured !== "";
}

/**
 * Whether the configured strategy actually wants the matting model.
 *
 * The worker below is model-only — scripts/cutout-worker.mjs imports the
 * weights and does nothing else. It used to be spawned for every job whatever
 * CLOTHER_CUTOUT said, so setting "floodfill" — the cheap strategy chosen
 * precisely to keep the model out of a 1GB container — still loaded the model
 * anyway, in a child process, and could still be OOM-killed. Asking for the
 * flood fill has to mean the model never loads at all, or the setting is
 * decoration.
 */
export function modelWanted(): boolean {
  const configured = process.env.CLOTHER_CUTOUT?.trim().toLowerCase() ?? "none";
  return configured === "auto" || configured === "model";
}

/**
 * Ensures a cutout exists, starting one if needed. Safe to call repeatedly and
 * from several requests at once. Resolves true when a cutout is on disk.
 */
export function ensureCutout(imageId: string): Promise<boolean> {
  if (!cutoutsEnabled()) return Promise.resolve(false);
  const existing = inFlight.get(imageId);
  if (existing) return existing;
  if (declined.has(imageId)) return Promise.resolve(false);

  const job = slot(async () => {
    if (await hasVariant(imageId, "cutout")) return true;

    // From the original, never the rendition: the rendition is lossy and may
    // already carry a rotation, and both would be baked into the cut.
    const originalExt = await originalExtFor(imageId);
    const sourcePath = originalExt
      ? path.join(UPLOADS_DIR, `${imageId}.original.${originalExt}`)
      : path.join(UPLOADS_DIR, `${imageId}.full.webp`);
    const outPath = path.join(UPLOADS_DIR, `${imageId}.cutout.png`);

    if (modelWanted() && (await runInWorker(sourcePath, outPath))) return true;

    // The worker could not run, or the model declined. Fall back in-process:
    // the flood fill is fast enough that blocking briefly does not matter.
    //
    // "floodfill" is passed explicitly, and that word is the whole point. This
    // call used to pass nothing, which let cutout() re-read CLOTHER_CUTOUT,
    // find "auto", and load the matting model into the SERVER process — the
    // one thing the worker above exists to prevent. So the worker would be
    // OOM-killed for being too large, and the fallback would then pull the
    // same weights in here and take the server with it. The isolation was
    // defeated by its own fallback path. Never let this line run the model.
    const source = (await readVariant(imageId, "original")) ?? (await readVariant(imageId, "full"));
    if (!source) return false;

    const result = await cutout(source, { strategy: "floodfill" });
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

async function originalExtFor(imageId: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db
    .select({ ext: t.images.originalExt })
    .from(t.images)
    .where(eq(t.images.id, imageId))
    .limit(1);
  return row?.ext ?? null;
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
