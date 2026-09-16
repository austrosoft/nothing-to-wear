import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { toApiError } from "@/lib/errors";

export type ApiResponse<T> =
  | { ok: true; data: T }
  /**
   * `error` is the sentence the user reads. `detail` is the raw upstream text
   * — sharp's complaint, Anthropic's JSON body, the SQLite constraint — kept
   * so the app can disclose it on demand. Nothing in `error` is machine text.
   */
  | { ok: false; error: string; detail?: string };

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json<ApiResponse<T>>({ ok: true, data }, init);
}

export function fail(error: string, status = 400, detail?: string) {
  return NextResponse.json<ApiResponse<never>>({ ok: false, error, detail }, { status });
}

/**
 * The single error-mapping layer: every route's catch block ends here, so a
 * failure is classified once and every route inherits the result.
 *
 * `@/lib/errors` owns the mapping itself. This function only turns it into a
 * response and logs the raw text for the operator.
 */
export function handleError(err: unknown) {
  if (err instanceof ZodError) {
    const detail = err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
    return fail(`Invalid request — ${detail}`, 422);
  }

  const mapped = toApiError(err);
  // A 5xx is ours and belongs in the log; a mapped 4xx is the user being told
  // something true about their request and does not need a stack trace.
  if (mapped.status >= 500) console.error("[api]", err);
  else if (mapped.detail) console.warn(`[api] ${mapped.status} — ${mapped.detail}`);

  return fail(mapped.message, mapped.status, mapped.detail);
}
