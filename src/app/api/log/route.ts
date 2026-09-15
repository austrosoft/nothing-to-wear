import { z } from "zod";
import { handleError, ok } from "@/lib/api";

export const runtime = "nodejs";

const BodySchema = z.object({
  page: z.string().max(16),
  msg: z.string().max(400),
  data: z.record(z.string(), z.unknown()).optional(),
});

/**
 * Mirrors client diagnostics into the dev server's terminal, so a capture
 * failure on a phone can be read and pasted as text instead of screenshotted.
 * Development only — in production it accepts the request and does nothing.
 */
export async function POST(request: Request) {
  try {
    const { page, msg, data } = BodySchema.parse(await request.json());
    if (process.env.NODE_ENV !== "production") {
      const suffix = data ? ` ${JSON.stringify(data)}` : "";
      console.log(`[client ${page}] ${msg}${suffix}`);
    }
    return ok({ logged: true });
  } catch (err) {
    return handleError(err);
  }
}
