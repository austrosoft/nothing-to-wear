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
  /**
   * The new stylist switched on or off (alpha-02). `version` is the version
   * switched TO — with two versions the other one is where it came from — and
   * `session_id` names the control, `switch-account` or `switch-header`, since
   * a flip belongs to no styling session. Counts only, like every other row.
   */
  "version.switch",
  /**
   * The alpha's two ways on from a look (alpha-04): "Adjust this one" (keep
   * most of it, change a piece or two) and "Something new" (that look missed,
   * show three fresh ones). Recorded beside round.reaction, not instead of it.
   */
  "round.adjust",
  "round.new",
  /** alpha-06: she swapped a piece herself on the board. No model call. */
  "look.swap",
  /** alpha-07: she took a piece out of the look (its slot stays empty). */
  "look.remove",
  /** layer-01: she added a piece of her own and the stylist restyled around it. */
  "look.add",
] as const;

/** Where a flip came from: the two switches she can tap, and — never from a
 *  client — `default`, the app putting her on the new stylist (migration 020
 *  and signup). Kept apart so /admin never reads a default as an opt-in. */
export const SWITCH_SOURCES = ["account", "header", "default"] as const;
/** The switches a person could tap, while there was a switch — /admin's history. */
export const TAP_SOURCES = ["account", "header"] as const;
export type SwitchSource = (typeof SWITCH_SOURCES)[number];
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
