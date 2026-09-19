/**
 * One place where an internal failure becomes something a user can read.
 *
 * The rule: the user gets a sentence, the operator gets the raw text. Every
 * mapped error carries `detail` — the untouched upstream message — which the
 * API layer puts in a separate field so the UI can keep it behind a
 * disclosure instead of printing `400 {"type":"error",...}` at someone in
 * front of a wardrobe.
 *
 * Routes do not map errors themselves. They throw (or let something throw) and
 * `handleError` in `@/lib/api` runs everything here.
 */
import { classifyAnthropicError } from "@/lib/ai/client";

/** An error that already knows what the user should see and with what status. */
export class AppError extends Error {
  readonly status: number;
  /** Raw upstream text, for the operator. Never shown as the message. */
  readonly detail?: string;

  constructor(message: string, status: number, detail?: string) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.detail = detail;
  }
}

/**
 * Nobody is signed in, so there is no closet to read.
 *
 * Thrown by `currentAccountId()`, which every repository read already calls —
 * so this is enforced on the path the data actually takes rather than on a
 * route-by-route checklist somebody will forget an entry in.
 */
export class UnauthorizedError extends AppError {
  constructor(message = "Sign in to Clother first.", detail?: string) {
    super(message, 401, detail);
  }
}

/** Something addressed by id is not there. */
export class NotFoundError extends AppError {
  constructor(message = "Not found", detail?: string) {
    super(message, 404, detail);
  }
}

/** The bytes we were handed are not a picture we can decode. */
export class UnreadableImageError extends AppError {
  constructor(detail?: string) {
    super("That file isn't an image Clother can read.", 400, detail);
  }
}

/**
 * The same garment twice in one outfit. `outfit_items` is keyed on
 * (outfit_id, item_id), so this is a real constraint and not a nicety.
 */
export class DuplicatePieceError extends AppError {
  constructor(itemId: string, detail?: string) {
    super(`That outfit lists the same piece twice (${itemId}).`, 422, detail);
  }
}

/**
 * sharp reports a bad decode as a plain `Error` with a message and nothing
 * else to match on, and `ingestPhoto` rejects an unsupported mime type the
 * same way. Both mean one thing to the user — this file is not a usable photo
 * — so both land on the same sentence. Matched here rather than in the upload
 * route so any path that decodes user bytes inherits it.
 */
const UNREADABLE_IMAGE_PATTERNS = [
  /unsupported image (format|type)/i,
  /input buffer (is empty|contains unsupported|has corrupt header)/i,
  /input file (is missing|contains unsupported)/i,
  /corrupt header/i,
  /premature end of|bad seek|not a (jpeg|png|tiff) file/i,
  /^vips(jpeg|png|webp|heif|tiff)?:/i,
];

export function isUnreadableImageError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : "";
  return UNREADABLE_IMAGE_PATTERNS.some((re) => re.test(message));
}

/**
 * `toClaudeImageSource` throws this for an id whose rendition isn't on disk.
 * The routes check ids up front — this is the net for a file that vanishes
 * between the check and the read, so it stops being a 500.
 */
const MISSING_RENDITION = /not found on disk/i;

/**
 * Drizzle wraps the driver error: the outer message is "Failed query: insert
 * into ..." and the useful part — "UNIQUE constraint failed: outfit_items..." —
 * is on `.cause`, whose `code` is the blunt `SQLITE_CONSTRAINT` rather than the
 * extended `SQLITE_CONSTRAINT_PRIMARYKEY`. Measured, not assumed: read the
 * whole chain before deciding what kind of failure this is.
 */
function errorChain(err: unknown): { codes: string[]; text: string } {
  const codes: string[] = [];
  const messages: string[] = [];
  let current: unknown = err;

  for (let depth = 0; current && depth < 5; depth++) {
    const node = current as { code?: unknown; extendedCode?: unknown; message?: unknown };
    for (const value of [node.code, node.extendedCode]) {
      if (typeof value === "string" && value.startsWith("SQLITE_")) codes.push(value);
    }
    if (typeof node.message === "string") messages.push(node.message);
    current = (current as { cause?: unknown }).cause;
  }

  return { codes, text: messages.join("\n") };
}

export type ConstraintKind = "unique" | "foreign-key" | "other";

/**
 * SQLite constraint failures are the other family that reaches the user as a
 * 500: the code is machine text and the message names columns. Classify, then
 * say what it means in English.
 */
export function constraintKind(err: unknown): ConstraintKind | null {
  const { codes, text } = errorChain(err);
  const code = codes.join(" ");

  if (code.includes("FOREIGNKEY") || /FOREIGN KEY constraint failed/i.test(text)) {
    return "foreign-key";
  }
  if (
    code.includes("PRIMARYKEY") ||
    code.includes("UNIQUE") ||
    /UNIQUE constraint failed/i.test(text)
  ) {
    return "unique";
  }
  return code.includes("CONSTRAINT") || /constraint failed/i.test(text) ? "other" : null;
}

export function isUniqueConstraintError(err: unknown): boolean {
  return constraintKind(err) === "unique";
}

export interface MappedError {
  status: number;
  /** What the user reads. Never raw upstream text. */
  message: string;
  /** What the operator reads. Raw, and only ever in its own field. */
  detail?: string;
}

/**
 * The whole mapping, most specific first. Anything unrecognised stays a 500,
 * but its text moves into `detail` and the user gets a plain sentence.
 */
export function toApiError(err: unknown): MappedError {
  if (err instanceof AppError) {
    return { status: err.status, message: err.message, detail: err.detail };
  }

  const fromAnthropic = classifyAnthropicError(err);
  if (fromAnthropic) return fromAnthropic;

  if (isUnreadableImageError(err)) {
    // One definition of the sentence, whether a route threw it deliberately or
    // sharp complained from three layers down.
    const mapped = new UnreadableImageError(detailOf(err));
    return { status: mapped.status, message: mapped.message, detail: mapped.detail };
  }

  if (err instanceof Error && MISSING_RENDITION.test(err.message)) {
    return { status: 404, message: "That photo is no longer stored.", detail: err.message };
  }

  const constraint = constraintKind(err);
  if (constraint) {
    return {
      status: 422,
      message:
        constraint === "foreign-key"
          ? "That refers to something that is no longer in your closet."
          : "That change conflicts with something already saved.",
      detail: detailOf(err),
    };
  }

  return { status: 500, message: "Something went wrong on Clother's side.", detail: detailOf(err) };
}

function detailOf(err: unknown): string | undefined {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}
