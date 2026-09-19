import { z } from "zod";
import { fail, handleError, ok } from "@/lib/api";
import { setAboutMe, setStyleFor, STYLE_FOR, styleProfile } from "@/lib/profile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Who the stylist is dressing, and the steer.
 *
 * `aboutMe` is nullable on purpose — clearing it is a thing somebody will want
 * to do, and an endpoint that can only ever set text makes emptying the field
 * impossible. `styleFor` has no null: it is required at signup and there is no
 * "prefer not to say", because the field has no useful behaviour without an
 * answer.
 */
const Input = z.object({
  styleFor: z.enum(STYLE_FOR).optional(),
  aboutMe: z.string().max(1000).nullish(),
});

export async function PATCH(request: Request) {
  try {
    const parsed = Input.safeParse(await request.json());
    if (!parsed.success) {
      return fail(parsed.error.issues[0]?.message ?? "Check those details", 422);
    }

    const { styleFor, aboutMe } = parsed.data;
    if (styleFor === undefined && aboutMe === undefined) {
      return fail("Nothing to change.", 400);
    }

    if (styleFor !== undefined) await setStyleFor(styleFor);
    if (aboutMe !== undefined) await setAboutMe(aboutMe ?? null);

    return ok(await styleProfile());
  } catch (err) {
    return handleError(err);
  }
}
