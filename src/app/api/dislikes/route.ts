import { z } from "zod";
import { fail, handleError, ok } from "@/lib/api";
import { addDislike, removeDislike, styleProfile } from "@/lib/profile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One constraint at a time, because that is how they arrive: "they're free
 * form, but they're like added one by one".
 *
 * 120 characters is a line, not an essay. These go into the prompt as a
 * bulleted list under "Never do these", and a paragraph in one of those
 * bullets stops reading as a rule.
 */
const AddInput = z.object({ text: z.string().trim().min(1).max(120) });
const RemoveInput = z.object({ id: z.string().min(1).max(40) });

export async function POST(request: Request) {
  try {
    const parsed = AddInput.safeParse(await request.json());
    if (!parsed.success) return fail("Write the thing you do not want.", 422);
    await addDislike(parsed.data.text);
    return ok(await styleProfile(), { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const parsed = RemoveInput.safeParse(await request.json());
    if (!parsed.success) return fail("Which one?", 422);
    // Scoped inside removeDislike, so an id alone cannot delete out of
    // somebody else's list.
    await removeDislike(parsed.data.id);
    return ok(await styleProfile());
  } catch (err) {
    return handleError(err);
  }
}
