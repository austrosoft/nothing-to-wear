import Link from "next/link";
import { PageHeader, Screen } from "@/components/PageHeader";
import { requireAccount } from "@/lib/accounts";
import { countWears } from "@/lib/outfits/repo";
import { styleProfile } from "@/lib/profile";
import ForgetHistory from "./ForgetHistory";
import StyleProfileCard from "./StyleProfile";

export const dynamic = "force-dynamic";

export const metadata = { title: "Account · Nothing to Wear" };

/**
 * Which form the banner is about.
 *
 * Two forms share this page and both redirect here on failure, so a bare
 * sentence — "That is not your password" — could plausibly belong to either.
 * Naming the action is what makes one banner enough.
 */
const FAILED_LABEL: Record<string, string> = {
  details: "Couldn't save your details",
  password: "Couldn't change your password",
  settings: "Couldn't save that setting",
};

/**
 * Who you are, and the one thing you can change about it.
 *
 * It began as the one screen with the one thing you could change, because the
 * account port left no way to rotate a password that had been set from an
 * environment variable. It is now the settings screen he asked for, and the
 * order is deliberate: who the stylist is dressing first, because that changes
 * every suggestion; then what it remembers; then the credential.
 *
 * Still not a page of rows nobody visits. Everything here either changes what
 * the stylist does or is the only way to do something at all.
 */
export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{
    /** Which form failed: "details" | "password" | "settings". */
    failed?: string;
    /** What went wrong, in a sentence. */
    why?: string;
    /** What he typed, so a failed save does not throw it away. */
    name?: string;
    email?: string;
    changed?: string;
    saved?: string;
    forgot?: string;
    updated?: string;
  }>;
}) {
  const user = await requireAccount();
  const { failed, why, name, email, changed, saved, forgot, updated } =
    await searchParams;
  const [wearCount, profile] = await Promise.all([countWears(), styleProfile()]);

  return (
    <>
      <PageHeader
        title="Account"
        subtitle={user.email ?? user.name}
        back={{ href: "/closet" }}
      />
      <Screen>
        {/*
          THE FAILURE GOES WHERE THE PERSON LANDS, which for a form that
          redirects is the top of the page.

          "I had no clue why it wasn't working. It just wasn't doing shit. Like
          it should be clear. Any error messages should be clear at the top or
          something." He was right and the cause was mine: there was one
          `{error && …}` on this page and it sat inside the PASSWORD form,
          while `/api/account` redirected its failures to the same `?error=`.
          So the sentence explaining why his email would not save rendered
          under a different heading, past the stylist settings, off the bottom
          of a 430x932 screen. He was told why, twice, somewhere he could not
          see.

          Inline-above-each-button would not have fixed it either: these forms
          answer 303, so the browser reloads scrolled to the TOP. A banner
          where the page lands is the only placement that serves both forms.

          IT NAMES THE ACTION, because two forms share this page and a bare
          sentence could belong to either.
        */}
        {failed && why && (
          <p className="card mt-3 border-danger/50 px-3.5 py-3 text-[13px] leading-relaxed text-danger">
            {FAILED_LABEL[failed] ?? "That did not work"}: {why}
          </p>
        )}

        {changed && (
          <p className="card mt-3 px-3.5 py-3 text-[13px] leading-relaxed">
            Password changed. Every other device has been signed out.
          </p>
        )}

        {updated && (
          <p className="card mt-3 px-3.5 py-3 text-[13px] leading-relaxed">
            Saved. You sign in with that address from now on.
          </p>
        )}

        {/* The "New stylist (beta)" row lived here until 30 Sep (alpha-13 f):
            there is one stylist now, so there is nothing to switch. */}

        {/*
          YOUR NAME AND THE ADDRESS YOU SIGN IN WITH.

          There was no way to change either, which is how one wrong email
          became something only a database could fix — the same gap the
          password had, and for the same reason: the owner's account was made
          by a bootstrap rather than by the signup form, so nothing ever built
          the screen for editing it.

          Plain inputs rather than the full-screen editor, matching the
          password form directly below: this is a credential block, it is the
          one place on the phone where a password manager is expected to fill
          two fields at once, and pushing email onto its own screen would break
          that for no gain.
        */}
        <form
          action="/api/account"
          method="post"
          className="mt-4 flex flex-col gap-3"
        >
          <label className="label" htmlFor="name">
            Name
          </label>
          <input
            id="name"
            name="name"
            className="field"
            defaultValue={name ?? user.name}
            autoComplete="name"
            autoCapitalize="words"
            enterKeyHint="next"
            required
          />

          <label className="label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            className="field"
            defaultValue={email ?? user.email ?? ""}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="next"
            required
          />

          <label className="label" htmlFor="confirm">
            Your password
          </label>
          <input
            id="confirm"
            name="password"
            type="password"
            className="field"
            autoComplete="current-password"
            enterKeyHint="go"
            required
          />
          <p className="text-[12px] leading-relaxed text-muted">
            The email is how you sign in, so changing it asks for your password.
            Your other devices stay signed in.
          </p>

          <button className="btn-block mt-1" type="submit">
            Save details
          </button>
        </form>

        {/*
          WHO, first among the stylist settings. It changes every suggestion,
          where everything below it
          changes one thing — and it is the field most likely to be wrong on
          an account made before it existed.
        */}
        <StyleProfileCard
          initialStyleFor={profile.styleFor}
          initialAboutMe={profile.aboutMe ?? ""}
          initialDislikes={profile.dislikes}
        />

        {/*
          THE STYLIST'S MEMORY, and it is here because it must not be silent.

          Notes she writes after wearing an outfit — "sleeves too warm", "boots
          wrong with this skirt" — are read back into the stylist's prompt the
          next time it dresses her. A feedback loop with no visible switch is
          how a stylist starts feeling haunted: a jumper quietly stops being
          offered and there is nothing to point at. Default on, because a note
          written to be listened to is worth nothing if the default is silence.

          Two forms rather than a checkbox: this page is a server component, and
          a checkbox that saves on change needs JavaScript while a button that
          posts does not. It is also a real 44px target, which a 16px box is not.
        */}
        <section className="card mt-4 p-3.5">
          <p className="label mb-0">Stylist memory</p>
          <p className="mt-1 text-[13px] leading-relaxed">
            {user.wearNotes
              ? "The stylist reads how recent outfits went — your thumbs and your notes — and keeps it in mind."
              : "The stylist dresses you from the closet alone and ignores how past outfits went."}
          </p>
          <form action="/api/settings" method="post" className="mt-2.5">
            <input
              type="hidden"
              name="wearNotes"
              value={user.wearNotes ? "off" : "on"}
            />
            <button className="btn-ghost w-full" type="submit">
              {user.wearNotes
                ? "Ignore my past outfits"
                : "Use my past outfits"}
            </button>
          </form>
          {saved && <p className="mt-2 text-[12px] text-muted">Saved.</p>}

          {/*
            THE OTHER HALF OF "START FROM SCRATCH", and it is deliberately not
            the same button. The toggle above changes what the stylist reads
            and keeps every row; this one deletes them. Conflating the two
            would mean that wanting different suggestions this morning costs a
            year of wear data.
          */}
          <div className="mt-3 border-t border-edge pt-3">
            <p className="text-[13px] leading-relaxed text-muted">
              {wearCount > 0
                ? `${wearCount === 1 ? "1 wearing" : `${wearCount} wearings`} logged. Deleting them is permanent and does not change the setting above.`
                : "Nothing logged yet."}
            </p>
            {forgot !== undefined && (
              <p className="mt-2 text-[12px] text-muted">
                {forgot === "0"
                  ? "There was nothing to forget."
                  : `Forgot ${forgot}.`}
              </p>
            )}
            <div className="mt-2.5">
              <ForgetHistory count={wearCount} />
            </div>
          </div>
        </section>

        <form
          action="/api/password"
          method="post"
          className="mt-6 flex flex-col gap-3"
        >
          <label className="label" htmlFor="current">
            Current password
          </label>
          <input
            id="current"
            name="current"
            type="password"
            className="field"
            autoComplete="current-password"
            enterKeyHint="next"
            required
          />

          <label className="label" htmlFor="next">
            New password
          </label>
          <input
            id="next"
            name="next"
            type="password"
            className="field"
            autoComplete="new-password"
            enterKeyHint="go"
            minLength={8}
            required
          />
          <p className="text-[12px] text-muted">
            At least 8 characters. Changing it signs out every other device.
          </p>

          <button className="btn-block mt-1" type="submit">
            Change password
          </button>
        </form>

        <form action="/api/signout" method="post" className="mt-8">
          <button className="btn-ghost w-full" type="submit">
            Sign out
          </button>
        </form>
        {/*
          THE ACCOUNT ID, because nothing in the app printed one and two
          things need it: `CLOTHER_OWNER_ACCOUNT`, which decides who reaches
          the console, and `CLOTHER_RESET_ACCOUNT`, whose whole value is
          naming an account whose address has been mistyped. `/admin` 404'd
          for the owner himself and the id that would have explained it was
          only visible on the screen being refused.

          Monospace and verbatim: ids are case-sensitive and both variables
          match one exactly. Small and last, because it is a thing you come
          looking for rather than a thing you read.
        */}
        {/*
          TRY-ON, a test (tryon-01). A quiet row for any signed-in account,
          by the owner's decision on 2 Oct 2026 — not in the tab bar, because
          it is an experiment to be removed or gated once it is judged.
        */}
        <Link
          href="/try-on"
          className="tap mt-6 flex items-center justify-between rounded-2xl border border-edge px-3.5 text-[14px] text-muted active:opacity-60"
          data-testid="account-tryon"
        >
          <span>Try on (test)</span>
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m9 18 6-6-6-6" />
          </svg>
        </Link>
        <p className="mt-6 text-center text-[11px] text-muted">
          Account id <span className="font-mono">{user.accountId}</span>
        </p>
      </Screen>
    </>
  );
}
