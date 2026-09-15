import { z } from "zod";
import { handleError, ok } from "@/lib/api";
import { analyzeGarment } from "@/lib/ai/tagging";

export const runtime = "nodejs";
export const maxDuration = 120;

const BodySchema = z.object({
  imageIds: z.array(z.string()).min(1).max(3),
  hint: z.string().max(500).optional(),
});

/** The AI-labelling stage, on demand: photos in, proposed garment record out. */
export async function POST(request: Request) {
  try {
    const { imageIds, hint } = BodySchema.parse(await request.json());
    const analysis = await analyzeGarment(imageIds, { hint });
    return ok(analysis);
  } catch (err) {
    return handleError(err);
  }
}
