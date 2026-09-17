/**
 * Gets the labelled pairs back out.
 *
 * `item_analyses` records what the model said; `items` holds what the owner
 * decided. The disagreement between them is the only training data this app
 * produces that could not be bought, and it is worth nothing while it sits in
 * a table nobody can read.
 *
 *   npx tsx scripts/analyses.ts                 # a summary: how many, how often wrong
 *   npx tsx scripts/analyses.ts export > x.jsonl
 *   CLOTHER_ACCOUNT=test npx tsx scripts/analyses.ts   # the tester's closet instead
 *
 * One JSON object per line: the photos, the conditions, the model's answer, and
 * the owner's. Lines where the garment was never saved are included — a draft
 * the owner abandoned is itself a judgement — and marked `saved: false`.
 */
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { currentAccountId } from "@/lib/accounts";
import * as t from "@/lib/db/schema";

/** The fields worth comparing. Free text and ids are not judgements. */
const COMPARED = ["name", "category", "subcategory", "brand", "pattern", "material", "fit", "size"] as const;

function parse<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function main() {
  const mode = process.argv[2] ?? "summary";
  const db = await getDb();
  const accountId = await currentAccountId();

  const rows = await db
    .select()
    .from(t.itemAnalyses)
    .where(eq(t.itemAnalyses.accountId, accountId))
    .orderBy(desc(t.itemAnalyses.createdAt));

  const items = new Map(
    (await db.select().from(t.items).where(eq(t.items.accountId, accountId))).map((i) => [i.id, i]),
  );

  const pairs = rows.map((row) => {
    const said = parse<Record<string, unknown>>(row.analysis, {});
    const item = row.itemId ? items.get(row.itemId) : undefined;
    const corrections = item
      ? COMPARED.filter((field) => {
          const a = said[field] ?? null;
          const b = (item as unknown as Record<string, unknown>)[field] ?? null;
          return String(a ?? "").trim().toLowerCase() !== String(b ?? "").trim().toLowerCase();
        })
      : [];

    return {
      id: row.id,
      recordedAt: new Date(row.createdAt * 1000).toISOString(),
      model: row.model,
      variant: row.variant,
      imageIds: parse<string[]>(row.imageIds, []),
      hint: row.hint,
      saved: Boolean(item),
      modelSaid: said,
      ownerKept: item
        ? Object.fromEntries(COMPARED.map((f) => [f, (item as unknown as Record<string, unknown>)[f] ?? null]))
        : null,
      corrections,
    };
  });

  if (mode === "export") {
    for (const pair of pairs) console.log(JSON.stringify(pair));
    return;
  }

  const saved = pairs.filter((p) => p.saved);
  const corrected = saved.filter((p) => p.corrections.length > 0);
  const byField = new Map<string, number>();
  for (const pair of saved) {
    for (const field of pair.corrections) byField.set(field, (byField.get(field) ?? 0) + 1);
  }

  console.log(`closet: ${accountId}`);
  console.log(`answers on record: ${pairs.length}  (${saved.length} on garments that were saved)`);
  if (!saved.length) {
    console.log("\nNothing to compare yet — label a garment and the pair appears here.");
    return;
  }
  const pct = Math.round((corrected.length / saved.length) * 100);
  console.log(`corrected by hand: ${corrected.length}/${saved.length} (${pct}%)`);
  if (byField.size) {
    console.log("\nwhat gets corrected:");
    for (const [field, n] of [...byField].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${field.padEnd(12)} ${n}`);
    }
  }
  console.log("\n`npx tsx scripts/analyses.ts export` writes the pairs as JSONL.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
