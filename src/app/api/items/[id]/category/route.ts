import { z } from "zod";
import { fail, handleError, ok } from "@/lib/api";
import { settleCategory } from "@/lib/items/repo";
import { CATEGORIES } from "@/lib/taxonomy";

export const runtime = "nodejs";

const Body = z.object({ category: z.enum([...CATEGORIES]) });

/** "It belongs here": her answer to a moved or doubted category. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { category } = Body.parse(await request.json());
    const item = await settleCategory(id, category);
    return item ? ok(item) : fail("Item not found", 404);
  } catch (err) {
    return handleError(err);
  }
}
