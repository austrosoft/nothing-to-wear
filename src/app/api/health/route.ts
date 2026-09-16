import { ok, fail } from "@/lib/api";
import { VERSION } from "@/lib/version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The deploy gate. `/api/version` only proves that Next booted — it touches
 * nothing. This opens the database, which on a fresh volume is also what runs
 * the migrations, and reads one row count back.
 *
 * That distinction is the whole point: if the volume is not mounted where
 * CLOTHER_DATA_DIR says, or a migration fails against it, `/api/version` still
 * answers 200 while every real page 500s. Railway's healthcheck points here
 * (`railway.json`), so a deploy that cannot reach its own data is never
 * promoted over a working one.
 *
 * The database module is imported INSIDE the try on purpose. It creates the
 * data directory and opens the file at module scope, so a bad CLOTHER_DATA_DIR
 * throws during import — a top-level import would make this route a blank 500
 * that says nothing, which was the actual observed behaviour. Importing it here
 * puts that failure in reach of the catch, so the response names the cause.
 *
 * It answers on a public URL, so it reports whether things are configured and
 * never what they are: no key material and no wardrobe contents.
 */
/**
 * A healthcheck must never hang. A deploy that gets no answer sits in
 * DEPLOYING until the platform's timeout, and because nothing is logged it
 * looks identical to a check that was never run — which is exactly how an hour
 * went missing once, with production serving nothing the whole time.
 *
 * Whatever the cause, a slow database becomes a fast, logged 503 here.
 */
const PROBE_TIMEOUT_MS = 8_000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`health probe exceeded ${ms}ms`)), ms).unref?.(),
    ),
  ]);
}

export async function GET() {
  try {
    const { count } = await import("drizzle-orm");
    const { getDb, schema, DATA_DIR } = await import("@/lib/db");

    // A count over items is the cheapest query that proves the schema applied;
    // the number itself is the owner's business and is not reported.
    await withTimeout(
      (async () => {
        const db = await getDb();
        await db.select({ n: count() }).from(schema.items);
      })(),
      PROBE_TIMEOUT_MS,
    );

    return ok({
      status: "ok",
      version: VERSION,
      database: "ok",
      dataDir: DATA_DIR,
      anthropicKey: process.env.ANTHROPIC_API_KEY ? "set" : "missing",
    });
  } catch (err) {
    // Deliberately not handleError(): a healthcheck must fail loudly with a 5xx
    // rather than be mapped into a tidy 4xx that Railway would read as alive.
    console.error("[health]", err);
    return fail(
      "Database unreachable",
      503,
      err instanceof Error ? err.message : String(err),
    );
  }
}
