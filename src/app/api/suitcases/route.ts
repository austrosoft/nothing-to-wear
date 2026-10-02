import { handleError, ok } from "@/lib/api";
import { createSuitcase, listSuitcases } from "@/lib/outfits/suitcases";
import { SuitcaseNameSchema } from "./schema";

export const runtime = "nodejs";

export async function GET() {
  try {
    return ok({ suitcases: await listSuitcases() });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { name } = SuitcaseNameSchema.parse(await request.json());
    return ok(await createSuitcase(name), { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
