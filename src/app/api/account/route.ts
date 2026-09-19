import { z } from "zod";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { currentAccount } from "@/lib/accounts";
import { verifyPassword } from "@/lib/auth";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { handleError } from "@/lib/api";
import { isUniqueConstraintError } from "@/lib/errors";
import { tooManyAttempts } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({
  name: z.string().trim().min(1, "What should we call you?").max(80),
  email: z.string().trim().toLowerCase().email("That does not look like an email").max(200),
  /**
   * Required, and only because the EMAIL can change here.
   *
   * The address is the login identifier: moving it moves the account, and the
   * moment there is a forgot-password flow it is also where a reset lands. A
   * borrowed phone that can change the email is a permanent takeover, which is
   * the same reasoning that puts the current password in front of a password
   * change — a session is a browser somebody left unlocked, a password is the
   * person.
   *
   * Changing only the display name would not need it. One form asking once is
   * better than two forms with different rules, and nobody changes their name
   * so often that typing a password is the friction that stops them.
   */
  password: z.string().min(1, "Enter your password to save this").max(200),
});

function seeOther(location: string): NextResponse {
  // Relative, for the reason written out in the login route.
  return new NextResponse(null, { status: 303, headers: { Location: location } });
}

/**
 * Fails back to the TOP of the account screen, naming this form and carrying
 * what was typed.
 *
 * `failed=details` rather than a shared `?error=`: both forms on that page
 * redirect here, and one parameter for two of them lets the password form
 * claim this form's sentence. The name and email ride along so a rejected save
 * does not also throw away the address he just typed — he would retype it
 * without having learned what was wrong, which is how this went round twice.
 *
 * THE PASSWORD NEVER GOES IN THE URL. It is the one field not echoed back;
 * query strings end up in history, in logs, and in a screenshot.
 */
const back = (message: string, typed: { name?: string; email?: string } = {}) => {
  const params = new URLSearchParams({ failed: "details", why: message });
  if (typed.name) params.set("name", typed.name.slice(0, 80));
  if (typed.email) params.set("email", typed.email.slice(0, 200));
  return seeOther(`/account?${params}`);
};

/**
 * Your name and the address you sign in with.
 *
 * There was no way to change either, which is how `owner@example.com` became
 * something only a database could fix — the same gap the password had, for the
 * same reason: the owner's account was created by a bootstrap rather than by
 * the signup form, so nothing ever built the screen for editing it.
 *
 * SESSIONS ARE KEPT. Changing a password signs every other device out because
 * it is what you do when you think somebody else has it. Changing an email is
 * not that signal — it is a person updating their details — and dropping her
 * phone's session over it would be a punishment for housekeeping.
 */
export async function POST(req: Request) {
  try {
    const user = await currentAccount();
    if (!user) return seeOther("/login");

    const form = await req.formData();
    const parsed = Input.safeParse({
      name: form.get("name"),
      email: form.get("email"),
      password: form.get("password"),
    });
    if (!parsed.success) {
      return back(parsed.error.issues[0]?.message ?? "Check those details", {
        name: String(form.get("name") ?? ""),
        email: String(form.get("email") ?? ""),
      });
    }

    const typed = { name: parsed.data.name, email: parsed.data.email };

    if (tooManyAttempts(`account:${user.accountId}`)) {
      return back("Too many attempts. Try later.", typed);
    }

    const db = await getDb();
    const [account] = await db
      .select()
      .from(t.accounts)
      .where(eq(t.accounts.id, user.accountId))
      .limit(1);

    if (!account || !(await verifyPassword(parsed.data.password, account.passwordHash))) {
      return back("That is not your password.", typed);
    }

    try {
      await db
        .update(t.accounts)
        .set({ name: parsed.data.name, email: parsed.data.email })
        .where(eq(t.accounts.id, user.accountId));
    } catch (err) {
      /*
       * `accounts_email_idx` is the real guard, not a check-then-update: two
       * people moving to the same address at once both see it free. It also
       * covers the ordinary case of typing an address somebody already has,
       * which deserves a sentence rather than a 500.
       *
       * `isUniqueConstraintError` rather than a regex on the message, because
       * Drizzle wraps the driver error: what `err.message` says is "Failed
       * query: update accounts set...", with the word UNIQUE nowhere in it.
       * The helper walks the cause chain, which is the only place it lives.
       */
      if (isUniqueConstraintError(err)) {
        return back("Another closet already uses that email.", typed);
      }
      throw err;
    }

    return seeOther("/account?updated=1");
  } catch (err) {
    return handleError(err);
  }
}
