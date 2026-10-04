import Link from "next/link";
import { PageHeader, Screen } from "@/components/PageHeader";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sign in · Nothing to Wear",
};

const MESSAGES: Record<string, string> = {
  "1": "That email and password do not match.",
  slow: "Too many attempts. Give it a few minutes.",
};

/**
 * The one screen between the internet and a wardrobe.
 *
 * A plain HTML form on purpose — no client component, no fetch. If the bundle
 * fails to load this still works, which matters more here than anywhere else in
 * the app: everything is behind it.
 *
 * The closet radios that used to be here are gone. They existed because one
 * shared password opened two closets and you picked which at the door; an
 * account is a closet now, so the email picks it.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next, error } = await searchParams;

  return (
    <>
      <PageHeader title="Nothing to Wear" subtitle="Dressed from what you own" />
      <Screen>
        <form action="/api/login" method="post" className="mt-6 flex flex-col gap-3">
          {next ? <input type="hidden" name="next" value={next} /> : null}

          <label className="label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            className="field"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="next"
            required
          />

          <label className="label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            className="field"
            // The browser and the password manager both need this to offer to
            // fill and to save. Without it, signing in on a phone is typing.
            autoComplete="current-password"
            enterKeyHint="go"
            required
          />
          {/*
            Quiet, and under the field it is about. It opens a sentence, not a
            form: resets are links the owner makes (reset-01).
          */}
          <Link
            href="/forgot"
            className="-my-2 flex min-h-11 items-center self-end text-[13px] text-muted active:opacity-60"
          >
            Forgot password?
          </Link>

          {error && (
            <p className="text-[13px] text-danger">
              {MESSAGES[error] ?? "That did not work. Try again."}
            </p>
          )}

          <button className="btn-block mt-1" type="submit">
            Sign in
          </button>
        </form>

        <p className="mt-6 text-center text-[13px] text-muted">
          No closet yet?{" "}
          <Link href="/signup" className="font-medium text-accent">
            Make one
          </Link>
        </p>
      </Screen>
    </>
  );
}
