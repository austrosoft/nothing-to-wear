import { handleError, ok } from "@/lib/api";
import { createItem, categoryCounts, listItems } from "@/lib/items/repo";
import { CreateItemSchema, ListQuerySchema } from "@/lib/items/validation";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const filters = ListQuerySchema.parse(params);
    const [items, counts] = await Promise.all([listItems(filters), categoryCounts()]);
    return ok({ items, counts });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { imageIds, ...fields } = CreateItemSchema.parse(await request.json());
    const item = await createItem(fields, imageIds);
    return ok(item, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
