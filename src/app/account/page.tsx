import { PageHeader, Screen } from "@/components/PageHeader";
import { requireAccount } from "@/lib/accounts";
import { countWears } from "@/lib/outfits/repo";
import { styleProfile } from "@/lib/profile";
import ForgetHistory from "./ForgetHistory";
import StyleProfileCard from "./StyleProfile";

export const dynamic = "force-dynamic";

export const metadata = { title: "Account · Clother" };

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
    error?: string;
    changed?: string;
    saved?: string;
    forgot?: string;
    updated?: string;
  }>;
}) {
  const user = await requireAccount();
  const { error, changed, saved, forgot, updated } = await searchParams;
  const [wearCount, profile] = await Promise.all([
    countWears(),
    styleProfile(),
  ]);

  return (
    <>
      <PageHeader
        title="Account"
        subtitle={user.email ?? user.name}
        back={{ href: "/closet" }}
      />
      <Screen>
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
            defaultValue={user.name}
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
            defaultValue={user.email ?? ""}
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

          {error && <p className="text-[13px] text-danger">{error}</p>}

          <button className="btn-block mt-1" type="submit">
            Change password
          </button>
        </form>

        <form action="/api/signout" method="post" className="mt-8">
          <button className="btn-ghost w-full" type="submit">
            Sign out
          </button>
        </form>
      </Screen>
    </>
  );
}
