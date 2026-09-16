import { PageHeader, Screen } from "@/components/PageHeader";
import { configuredPassword } from "@/lib/auth";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Unlock · Clother",
};

/**
 * The one screen between the internet and the wardrobe.
 *
 * A plain HTML form on purpose — no client component, no fetch. If the bundle
 * fails to load, this still works, which matters more here than anywhere else
 * in the app: everything is behind it.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  // Nothing to unlock when no password is configured.
  if (!configuredPassword()) redirect("/closet");

  const { next, error } = await searchParams;

  return (
    <>
      <PageHeader title="Clother" subtitle="Enter the password" />
      <Screen>
        <form action="/api/login" method="post" className="mt-6 flex flex-col gap-3">
          {next ? <input type="hidden" name="next" value={next} /> : null}

          <label htmlFor="password" className="text-[11px] uppercase tracking-wide text-muted">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            // autoFocus is deliberately absent: on iOS it raises the keyboard
            // before the page has settled and the field scrolls out of view.
            required
            className="min-h-11 rounded-xl border border-edge bg-canvas px-3"
          />

          {error ? (
            <p role="alert" className="text-[13px] text-rose-600 dark:text-rose-400">
              That is not the password.
            </p>
          ) : null}

          <button type="submit" className="btn-block mt-2">
            Unlock
          </button>
        </form>
      </Screen>
    </>
  );
}
