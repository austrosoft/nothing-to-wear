import Link from "next/link";
import type { Metadata } from "next";
import { PageHeader, Screen } from "@/components/PageHeader";
import { resetIsLive } from "@/lib/password-reset";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "New password · Nothing to Wear",
  // The token is in this page's URL; no link off it may carry it away.
  referrer: "no-referrer",
};

/**
 * Opening a reset link (reset-01).
 *
 * The link's state is checked BEFORE the form is drawn: choosing a password
 * and only then hearing the link was dead is the order that wastes her time.
 * One card covers expired, already used and made-up — they are the same
 * answer to her ("get a new one"), and telling them apart helps only someone
 * probing tokens.
 *
 * A plain HTML form, like login and signup — inline fields, which is the
 * exemption those two screens already have from the own-screen text rule.
 * No confirm field, because signup has none: one rule for choosing a password.
 */
export default async function ResetPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; why?: string; expired?: string }>;
}) {
  const { token, why, expired } = await searchParams;
  const live = !expired && (await resetIsLive(token));

  if (!live) {
    return (
      <>
        <PageHeader title="New password" back={{ href: "/login" }} />
        <Screen>
          <div
            className="card mt-4 flex flex-col items-center gap-3 px-6 py-12 text-center"
            data-testid="reset-dead"
          >
            <p className="text-[15px] font-medium">This link has expired or was already used.</p>
            <p className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
              Each link works once, for an hour.
            </p>
            <Link href="/forgot" className="btn-ghost mt-1">
              Get a new link
            </Link>
          </div>
        </Screen>
      </>
    );
  }

  return (
    <>
      <PageHeader title="New password" subtitle="Then you're straight back in" back={{ href: "/login" }} />
      <Screen>
        <form action="/api/password/reset" method="post" className="mt-6 flex flex-col gap-3">
          <input type="hidden" name="token" value={token} />

          <label className="label" htmlFor="password">
            New password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            className="field"
            autoComplete="new-password"
            enterKeyHint="go"
            minLength={8}
            required
          />
          <p className="text-[12px] text-muted">
            At least 8 characters. Every device signed in to this closet will be signed out.
          </p>

          {why && <p className="text-[13px] text-danger">{why}</p>}

          <button className="btn-block mt-1" type="submit">
            Set new password
          </button>
        </form>
      </Screen>
    </>
  );
}
