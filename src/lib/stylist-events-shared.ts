/**
 * The stylist's measurement vocabulary, CLIENT-SAFE: imports nothing, so a
 * screen can name an event without pulling in the database. The recording and
 * the summary live in `stylist-events.ts`, server-side.
 */
export const STYLIST_VERSIONS = ["classic", "alpha"] as const;
export type StylistVersion = (typeof STYLIST_VERSIONS)[number];

export const STYLIST_EVENTS = [
  "session.start",
  "round.shown",
  "round.reaction",
  "look.saved",
  "session.abandon",
] as const;
export type StylistEvent = (typeof STYLIST_EVENTS)[number];

/**
 * One brief, on the client, from the first ask to a save or abandonment.
 * `round` is 1 for the first look and +1 per rerun of the same brief; `ms` is
 * the time since the session started, as the phone saw it.
 */
export interface StylistSession {
  id: string;
  round: number;
  ms: number;
  version: StylistVersion;
}

/** A random id — nothing of hers goes into it. */
export function newStylistSessionId(): string {
  return `s${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}
