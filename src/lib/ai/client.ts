import Anthropic from "@anthropic-ai/sdk";

/**
 * Every Claude call in the app goes through here so model choice and key
 * resolution live in one place.
 *
 * `CLOTHER_MODEL` overrides the model — set it to `claude-sonnet-5` to cut the
 * per-photo cost of bulk closet tagging.
 */
export const MODEL = process.env.CLOTHER_MODEL ?? "claude-opus-5";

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
