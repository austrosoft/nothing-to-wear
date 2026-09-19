import { PageHeader, Screen } from "@/components/PageHeader";
import { requireAccount } from "@/lib/accounts";

export const dynamic = "force-dynamic";

export const metadata = { title: "Account · Clother" };

/**
 * Who you are, and the one thing you can change about it.
 *
 * Deliberately not a settings screen with a dozen rows nobody visits. It exists
 * because the account port left no way to change a password, and the owner's
 * was set from an environment variable — a credential you cannot rotate is one
 * you are stuck with.
 */
export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; changed?: string; saved?: string }>;
}) {
  const user = await requireAccount();
  const { error, changed, saved } = await searchParams;

  return (
    <>
      <PageHeader title="Account" subtitle={user.email ?? user.name} back={{ href: "/closet" }} />
      <Screen>
        {changed && (
          <p className="card mt-3 px-3.5 py-3 text-[13px] leading-relaxed">
            Password changed. Every other device has been signed out.
          </p>
        )}

        {/*
          THE ONE SETTING, and it is here because it must not be silent.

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
              ? "The stylist reads what you said after wearing recent outfits and keeps it in mind."
              : "The stylist dresses you from the closet alone and ignores your wear notes."}
          </p>
          <form action="/api/settings" method="post" className="mt-2.5">
            <input type="hidden" name="wearNotes" value={user.wearNotes ? "off" : "on"} />
            <button className="btn-ghost w-full" type="submit">
              {user.wearNotes ? "Ignore my wear notes" : "Use my wear notes"}
            </button>
          </form>
          {saved && <p className="mt-2 text-[12px] text-muted">Saved.</p>}
        </section>

        <form action="/api/password" method="post" className="mt-6 flex flex-col gap-3">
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
