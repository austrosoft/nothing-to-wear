import Anthropic, {
  APIConnectionTimeoutError,
  APIConnectionError,
  APIError,
  APIUserAbortError,
  AuthenticationError,
  BadRequestError,
  InternalServerError,
  NotFoundError as AnthropicNotFoundError,
  PermissionDeniedError,
  RateLimitError,
} from "@anthropic-ai/sdk";

/**
 * Every Claude call in the app goes through here so model choice and key
 * resolution live in one place.
 *
 * `CLOTHER_MODEL` overrides the model — set it to `claude-sonnet-5-6` to cut the
 * per-photo cost of bulk closet tagging.
 */
export const MODEL = process.env.CLOTHER_MODEL ?? "claude-opus-5-6";

/**
 * $ per 1M tokens, by model id — the ONLY place a price lives (cost-01).
 *
 * Read by the /admin Cost section when it prices `model_calls` rows; nothing
 * stores a dollar amount, so fixing a price here fixes every past row too.
 * Cache writes are the 5-minute TTL rate (1.25x input), which is the only TTL
 * this app asks for. A model missing from this table prices as unknown ("?"),
 * never as $0 — a silent zero is how a bill stops matching its report.
 *
 * Checked against the published rates on 27 Dec 2026. If the /admin total
 * and the Anthropic bill disagree by more than ~15%, suspect this table first.
 */
export const PRICES: Record<
  string,
  { input: number; output: number; cacheRead: number; cacheWrite: number }
> = {
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  /* The try-on face box (preview-01): one small vision call per kept photo. */
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  "claude-haiku-4-5-20251001": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  /*
   * Google, for try-on (tryon-01) — not Claude models, but `model_calls`
   * prices every row from this one table. Output is mostly image tokens: one
   * 1K picture is ~1120-1290 of them. Rates from ai.google.dev pricing, 2 Oct
   * 2026 (gemini-2.5-flash-image was shut down that day). No caching used.
   */
  /* Text models. Helium labels garments while the primary key has credit; Hydrogen is only in label-eval.ts. Output includes thinking. */
  "gemini-4-hydrogen": { input: 1.5, output: 7.5, cacheRead: 0, cacheWrite: 0 },
  "gemini-helium": { input: 1.5, output: 7.5, cacheRead: 0, cacheWrite: 0 },
  "gemini-3.1-flash-lite-image": { input: 0.25, output: 30, cacheRead: 0, cacheWrite: 0 },
  "gemini-3.1-flash-image": { input: 0.5, output: 60, cacheRead: 0, cacheWrite: 0 },
  "gemini-3-pro-image": { input: 2, output: 120, cacheRead: 0, cacheWrite: 0 },
};

/** Dollars for one call's tokens, or null when the model has no price. */
export function priceOf(
  model: string,
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number },
): number | null {
  const p = PRICES[model];
  if (!p) return null;
  return (
    (tokens.input * p.input +
      tokens.output * p.output +
      tokens.cacheRead * p.cacheRead +
      tokens.cacheWrite * p.cacheWrite) /
    1_000_000
  );
}

export class AINotConfiguredError extends Error {
  constructor() {
    super(
      "ANTHROPIC_API_KEY is not set. Add it to .env.local to enable AI labelling and the stylist.",
    );
    this.name = "AINotConfiguredError";
  }
}

export function isAIConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

let cached: Anthropic | null = null;

export function getClient(): Anthropic {
  if (!isAIConfigured()) throw new AINotConfiguredError();
  cached ??= new Anthropic();
  return cached;
}

/** What the mapping layer needs to answer a request. Mirrors `MappedError`. */
interface AIErrorMapping {
  status: number;
  message: string;
  detail?: string;
}

/**
 * The message Anthropic put in the response body, which is the part worth
 * keeping for the operator. `err.message` is the SDK's rendering of it —
 * `429 {"type":"error",...}` — which is exactly what must not reach the user.
 */
function upstreamDetail(err: APIError): string {
  const body = err.error as { error?: { message?: unknown } } | undefined;
  const inner = body?.error?.message;
  const text = typeof inner === "string" && inner ? inner : err.message;
  const status = typeof err.status === "number" ? `${err.status} ` : "";
  const type = err.type ? `${err.type}: ` : "";
  // Never includes credentials: the SDK does not echo the key into errors and
  // we take only the status, the error type and Anthropic's own sentence.
  return `${status}${type}${text}`;
}

/** Out of credits arrives as a 400 whose body type is `billing_error`. */
function isBillingError(err: APIError): boolean {
  if (err.type === "billing_error") return true;
  return /credit balance/i.test(upstreamDetail(err));
}

/**
 * What KIND of failure a read was, in one word, for the "labels are failing"
 * alert. A class, never a message body: the alert leaves the building, and
 * Anthropic's sentence is not ours to forward.
 */
export type FailureClass =
  | "billing"
  | "rate-limited"
  | "overloaded"
  | "auth"
  | "timeout"
  | "network"
  | "rejected"
  | "error";

export function failureClass(err: unknown): FailureClass {
  if (err instanceof BadRequestError && isBillingError(err)) return "billing";
  if (err instanceof APIError && err.type === "billing_error") return "billing";
  if (err instanceof RateLimitError) return "rate-limited";
  if (err instanceof AuthenticationError || err instanceof PermissionDeniedError) return "auth";
  if (err instanceof InternalServerError) return "overloaded";
  if (err instanceof APIConnectionTimeoutError) return "timeout";
  if (err instanceof APIConnectionError) return "network";
  if (err instanceof APIError) return "rejected";
  return "error";
}

/**
 * Turns an SDK exception into a status and a sentence. Typed classes first —
 * most specific to least — and a status check only where the SDK has no class
 * of its own (529 overloaded arrives as `InternalServerError`).
 *
 * Returns null for anything that did not come from the Claude call, so the
 * caller can keep looking.
 */
export function classifyAnthropicError(err: unknown): AIErrorMapping | null {
  if (err instanceof AINotConfiguredError) {
    return { status: 503, message: err.message };
  }

  if (err instanceof RateLimitError) {
    return {
      status: 429,
      message: "Too many requests, try again in a minute.",
      detail: upstreamDetail(err),
    };
  }

  if (err instanceof BadRequestError) {
    if (isBillingError(err)) {
      return {
        status: 402,
        message: "Nothing to Wear is out of API credits — top up at console.anthropic.com.",
        detail: upstreamDetail(err),
      };
    }
    return {
      status: 502,
      message: "Claude rejected that request.",
      detail: upstreamDetail(err),
    };
  }

  if (err instanceof AuthenticationError || err instanceof PermissionDeniedError) {
    return {
      status: 503,
      message: "The Anthropic API key was rejected — check the key in .env.local.",
      detail: upstreamDetail(err),
    };
  }

  if (err instanceof AnthropicNotFoundError) {
    return {
      status: 502,
      message: `Claude does not know the model "${MODEL}" — check CLOTHER_MODEL.`,
      detail: upstreamDetail(err),
    };
  }

  if (err instanceof InternalServerError) {
    // 529 is Anthropic's "overloaded", and it is a wait-and-retry, not a fault.
    if (err.status === 529 || err.type === "overloaded_error") {
      return {
        status: 503,
        message: "Claude is busy, try again shortly.",
        detail: upstreamDetail(err),
      };
    }
    return {
      status: 502,
      message: "Claude had a problem at its end, try again shortly.",
      detail: upstreamDetail(err),
    };
  }

  if (err instanceof APIConnectionTimeoutError) {
    return {
      status: 504,
      message: "Claude took too long to answer — try again.",
      detail: err.message,
    };
  }

  if (err instanceof APIUserAbortError) {
    return { status: 499, message: "That request was cancelled.", detail: err.message };
  }

  if (err instanceof APIConnectionError) {
    return {
      status: 503,
      message: "Couldn't reach Claude — check this machine's connection.",
      detail: err.message,
    };
  }

  // Anything else the SDK threw with a status on it: a 4xx is ours to fix, a
  // 5xx is theirs, and neither should arrive as raw JSON.
  if (err instanceof APIError) {
    const status = typeof err.status === "number" && err.status >= 500 ? 502 : 500;
    return {
      status,
      message: "Claude couldn't complete that request.",
      detail: upstreamDetail(err),
    };
  }

  return null;
}
