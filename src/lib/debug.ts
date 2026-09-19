"use client";

import { useSyncExternalStore } from "react";

/**
 * Client-side diagnostics for the capture flow.
 *
 * Capture bugs are hard to chase because they happen on someone else's phone:
 * the camera opens, a photo is taken, and the page either never hears about it
 * or fails somewhere you cannot see. Every step logs here, and every entry is
 * also posted to the server so it lands in the terminal running `npm run dev`
 * as copyable text rather than a screenshot.
 *
 * The first entry of a page's life is a `mount`. If a capture produces a fresh
 * `mount` and no `change` event, the tab was discarded while the camera had the
 * screen — the photo was never delivered to this page because this page is not
 * the page that asked for it.
 */

export interface LogEntry {
  at: number;
  msg: string;
  data?: Record<string, unknown>;
}

const entries: LogEntry[] = [];
const listeners = new Set<() => void>();
let snapshot: readonly LogEntry[] = [];

/** Distinguishes a reloaded page from the one that opened the camera. */
export const PAGE_ID = Math.random().toString(36).slice(2, 8);

function emit() {
  snapshot = [...entries];
  listeners.forEach((l) => l());
}

export function log(msg: string, data?: Record<string, unknown>) {
  const entry: LogEntry = { at: Date.now(), msg, data };
  entries.push(entry);
  if (entries.length > 200) entries.shift();
  emit();

  // Mirror to the dev terminal. Fire and forget: diagnostics must never be the
  // reason the thing being diagnosed fails.
  try {
    void fetch("/api/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ page: PAGE_ID, msg, data }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}

const once = new Set<string>();

/**
 * Logs at most once per page load. React Strict Mode runs effects twice in
 * development, and a duplicated "mount" is precisely the signal we are looking
 * for when diagnosing a discarded tab — so it must not be an artefact.
 */
export function logOnce(key: string, msg: string, data?: Record<string, unknown>) {
  if (once.has(key)) return;
  once.add(key);
  log(msg, data);
}

export function useDebugLog(): readonly LogEntry[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
    () => snapshot,
  );
}

export function formatLog(list: readonly LogEntry[]) {
  const start = list[0]?.at ?? Date.now();
  return list
    .map((e) => {
      const t = `+${String(e.at - start).padStart(5, " ")}ms`;
      const data = e.data ? ` ${JSON.stringify(e.data)}` : "";
      return `${t} ${e.msg}${data}`;
    })
    .join("\n");
}

/** Everything about a picked file that could explain a failure. */
/**
 * What a picked file is, WITHOUT its name.
 *
 * These entries reach the production log now, which lives in Railway's store —
 * outside the data directory and outside the backup. The name is the only
 * field here that carries anything of hers ("nan's cardigan.heic"), and across
 * every capture bug chased so far it has not once answered a question. Type
 * and size have: a 0-byte file or an unexpected `image/heic` is the answer.
 */
export function describeFile(file: File) {
  return { type: file.type || "(none)", size: file.size };
}
