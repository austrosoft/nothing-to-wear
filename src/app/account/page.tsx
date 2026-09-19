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
  searchParams: Promise<{ error?: string; changed?: string }>;
}) {
  const user = await requireAccount();
  const { error, changed } = await searchParams;

  return (
    <>
      <PageHeader title="Account" subtitle={user.email ?? user.name} back={{ href: "/closet" }} />
      <Screen>
        {changed && (
          <p className="card mt-3 px-3.5 py-3 text-[13px] leading-relaxed">
            Password changed. Every other device has been signed out.
          </p>
        )}

        <form action="/api/password" method="post" className="mt-4 flex flex-col gap-3">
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
