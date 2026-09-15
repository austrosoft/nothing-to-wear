import { fail, handleError, ok } from "@/lib/api";
import { deleteItem, getItem, updateItem } from "@/lib/items/repo";
import { UpdateItemSchema } from "@/lib/items/validation";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const item = await getItem(id);
    return item ? ok(item) : fail("Item not found", 404);
  } catch (err) {
    return handleError(err);
  }
}

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const patch = UpdateItemSchema.parse(await request.json());
    const item = await updateItem(id, patch);
    return item ? ok(item) : fail("Item not found", 404);
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(_request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const deleted = await deleteItem(id);
    return deleted ? ok({ id }) : fail("Item not found", 404);
  } catch (err) {
    return handleError(err);
  }
}
