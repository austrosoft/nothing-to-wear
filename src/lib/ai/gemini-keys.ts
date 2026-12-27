import { createHash } from "node:crypto";
import { getDb, sqlClient } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { noteGeminiKeyRejected, noteGeminiPrimarySpent } from "@/lib/alerts";

/**
 * Two Gemini keys, spent in order. SERVER ONLY.
 *
 * `GEMINI_API_KEY_PRIMARY` holds prepaid credit bought on the wrong project:
 * "we just use that for any image stuff until it runs out, and then you let me
 * know. And then we go back to the original Gemini key." So try-on takes the
 * primary first and `GEMINI_API_KEY` after it, and labels take the primary
 * first and Claude after it. Labels never touch the original key.
 *
 * WHEN IT IS "OUT" is Google's word, not a sum of ours: the documented 402, or
 * the 429 that says the prepayment credits are depleted. A plain 429 is a rate
 * limit and a 5xx is an outage; neither means the money is gone.
 *
 * Being out is remembered in `label_alerts` (it has to survive a deploy), under
 * a fingerprint of the key, so a different key starts clean. It is asked once
 * more a day later: Google has reported empty balances that were not, and a
 * wrong one must not strand the rest of the credit. One alert per episode.
 */

const RECHECK_SECONDS = 24 * 3600;

const originalKey = () => process.env.GEMINI_API_KEY?.trim() || null;
const primaryKey = () => process.env.GEMINI_API_KEY_PRIMARY?.trim() || null;
const causeFor = (key: string) =>
  `gemini-primary:${createHash("sha256").update(key).digest("hex").slice(0, 12)}`;

export const isGeminiConfigured = () => Boolean(primaryKey() || originalKey());

export class GeminiNotConfiguredError extends AppError {
  constructor() {
    super("Gemini key not set — add GEMINI_API_KEY to the server's environment to try this.", 503);
  }
}

/** The key's prepaid credit is gone, or its spending cap is reached. */
export class GeminiOutOfCreditError extends AppError {
  constructor(detail?: string) {
    super("Pictures are paused: the Gemini credit has run out.", 503, detail);
  }
}

export class GeminiKeyRejectedError extends AppError {
  constructor(detail?: string) {
    super("The Gemini key was rejected — check GEMINI_API_KEY.", 503, detail);
  }
}

/** The two failures that are about the KEY. Null for everything else. */
export function geminiKeyError(status: number, message = "", detail?: string): AppError | null {
  if (status === 402) return new GeminiOutOfCreditError(detail);
  if (status === 429 && /pre-?pay(ment)?\s+credits?|credits?\s+(are|is)\s+depleted|spend(ing)?\s+(cap|limit)/i.test(message)) {
    return new GeminiOutOfCreditError(detail);
  }
  if (status === 401 || status === 403 || (status === 400 && /api key/i.test(message))) {
    return new GeminiKeyRejectedError(detail);
  }
  return null;
}

/** The primary key, or null when there is none or its credit is gone. */
export async function usablePrimaryKey(): Promise<string | null> {
  const key = primaryKey();
  if (!key) return null;
  try {
    await getDb();
    const r = await sqlClient.execute({
      sql: "SELECT sent_at FROM label_alerts WHERE cause = ?",
      args: [causeFor(key)],
    });
    const at = r.rows[0]?.sent_at;
    if (at !== undefined && Number(at) > Math.floor(Date.now() / 1000) - RECHECK_SECONDS) return null;
  } catch (err) {
    // Not knowing costs one refused request, which falls back anyway.
    console.warn("[gemini] could not read the primary key's state:", err instanceof Error ? err.message : err);
  }
  return key;
}

/** One call on the primary key, keeping the record of whether it has credit. */
export async function withPrimaryKey<T>(key: string, call: (key: string) => Promise<T>): Promise<T> {
  try {
    const result = await call(key);
    // A recheck that worked. Only an old row: a call that was already running
    // when another one found the credit gone must not wipe that out.
    await sqlClient
      .execute({
        sql: "DELETE FROM label_alerts WHERE cause = ? AND sent_at <= ?",
        args: [causeFor(key), Math.floor(Date.now() / 1000) - RECHECK_SECONDS],
      })
      .catch(() => {});
    return result;
  } catch (err) {
    if (err instanceof GeminiOutOfCreditError) {
      console.warn(`[gemini] primary key is out of credit: ${err.detail ?? ""}`);
      await noteGeminiPrimarySpent(causeFor(key));
    } else if (err instanceof GeminiKeyRejectedError) {
      console.warn(`[gemini] primary key was rejected: ${err.detail ?? ""}`);
      await noteGeminiKeyRejected();
    }
    throw err;
  }
}

/** Primary key first; the original only when the primary itself is the problem. */
export async function withGeminiKey<T>(call: (key: string) => Promise<T>): Promise<T> {
  const primary = await usablePrimaryKey();
  const original = originalKey();
  if (primary) {
    try {
      return await withPrimaryKey(primary, call);
    } catch (err) {
      const aboutTheKey = err instanceof GeminiOutOfCreditError || err instanceof GeminiKeyRejectedError;
      if (!aboutTheKey || !original) throw err;
    }
  }
  if (!original) {
    if (primaryKey()) throw new GeminiOutOfCreditError();
    throw new GeminiNotConfiguredError();
  }
  return call(original);
}

/** Boot line: which keys this server has, never what they are. */
export async function logGeminiKeys(): Promise<void> {
  const primary = !primaryKey() ? "none" : (await usablePrimaryKey()) ? "in use" : "out of credit";
  console.log(`[gemini] primary=${primary} original=${originalKey() ? "set" : "none"}`);
}
