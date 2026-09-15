import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AINotConfiguredError } from "@/lib/ai/client";

export type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: string };

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json<ApiResponse<T>>({ ok: true, data }, init);
}

export function fail(error: string, status = 400) {
  return NextResponse.json<ApiResponse<never>>({ ok: false, error }, { status });
}

/** Maps thrown errors onto sensible status codes so routes stay uncluttered. */
export function handleError(err: unknown) {
  if (err instanceof ZodError) {
    const detail = err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
    return fail(`Invalid request — ${detail}`, 422);
  }
  if (err instanceof AINotConfiguredError) {
    return fail(err.message, 503);
  }
  console.error("[api]", err);
  return fail(err instanceof Error ? err.message : "Unexpected error", 500);
}
