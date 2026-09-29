import { z } from "zod";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import {
  STYLIST_VERSIONS,
  type StylistEvent,
  type StylistVersion,
} from "./stylist-events-shared";

/**
 * What happens in the stylist, per version — so the classic stylist and the
 * alpha can be compared on the same numbers (alpha-01). Written for BOTH from
 * the day it ships, so classic has a baseline before the alpha has users.
 *
 * NO GARMENT NAMES AND NO FREE TEXT. Event names, counts and times only. This
 * answers "how many rounds until she saves", never "what did she ask for".
 *
 * Recording NEVER throws into the request it rides on: a stylist that fails
 * because its bookkeeping did is the wrong trade, every time.
 */

export const StylistSessionSchema = z.object({
  id: z.string().regex(/^[\w-]{6,40}$/),
  round: z.number().int().min(0).max(1000),
  ms: z.number().int().min(0).max(24 * 3600 * 1000),
  version: z.enum(STYLIST_VERSIONS).default("classic"),
});

export async function recordStylistEvent(
  accountId: string,
  session: z.infer<typeof StylistSessionSchema> | undefined,
  event: StylistEvent,
  counts: { looks?: number; keep?: number; reject?: number } = {},
): Promise<void> {
  if (!session) return;
  try {
    const db = await getDb();
    await db.insert(t.stylistEvents).values({
      accountId,
      sessionId: session.id,
      version: session.version,
      event,
      round: session.round,
      looks: counts.looks ?? 0,
      keep: counts.keep ?? 0,
      reject: counts.reject ?? 0,
      ms: session.ms,
      createdAt: Math.floor(Date.now() / 1000),
    });
  } catch (err) {
    console.warn(`[style] event not recorded (${event}):`, err instanceof Error ? err.message : err);
  }
}

export interface VersionSummary {
  version: StylistVersion;
  sessions: number;
  /** Sessions that ended in at least one saved look. */
  saved: number;
  /** Median round of the first save, among sessions that saved. */
  medianRoundsToSave: number | null;
  /** Median ms from session start to the first save. */
  medianMsToSave: number | null;
  /** alpha-04: "Adjust this one" against "Something new", per version. */
  adjusts: number;
  news: number;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** For /admin: per version, how often a session ends in a saved look, and how fast. */
export async function stylistSummary(): Promise<VersionSummary[]> {
  const db = await getDb();
  const rows = await db
    .select({
      sessionId: t.stylistEvents.sessionId,
      version: t.stylistEvents.version,
      event: t.stylistEvents.event,
      round: t.stylistEvents.round,
      ms: t.stylistEvents.ms,
    })
    .from(t.stylistEvents);

  return STYLIST_VERSIONS.map((version) => {
    const mine = rows.filter((r) => r.version === version);
    const sessions = new Set(mine.filter((r) => r.event === "session.start").map((r) => r.sessionId));
    const firstSave = new Map<string, { round: number; ms: number }>();
    for (const r of mine) {
      if (r.event !== "look.saved" || !sessions.has(r.sessionId)) continue;
      const prev = firstSave.get(r.sessionId);
      if (!prev || r.ms < prev.ms) firstSave.set(r.sessionId, { round: r.round, ms: r.ms });
    }
    return {
      version,
      sessions: sessions.size,
      saved: firstSave.size,
      medianRoundsToSave: median([...firstSave.values()].map((s) => s.round)),
      medianMsToSave: median([...firstSave.values()].map((s) => s.ms)),
      adjusts: mine.filter((r) => r.event === "round.adjust").length,
      news: mine.filter((r) => r.event === "round.new").length,
    };
  });
}
