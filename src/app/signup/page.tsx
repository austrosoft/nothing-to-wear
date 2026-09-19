import Link from "next/link";
import { PageHeader, Screen } from "@/components/PageHeader";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Make a closet · Clother",
};

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <>
      <PageHeader title="Make a closet" subtitle="Name, email, password" back={{ href: "/login" }} />
      <Screen>
        <form action="/api/signup" method="post" className="mt-4 flex flex-col gap-3">
          <label className="label" htmlFor="name">
            Name
          </label>
          <input
            id="name"
            name="name"
            className="field"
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
            autoComplete="new-password"
            enterKeyHint="go"
            minLength={8}
            required
          />
          <p className="text-[12px] text-muted">At least 8 characters. Nothing else required.</p>

          {error && <p className="text-[13px] text-danger">{error}</p>}

          {/*
            SAID BEFORE THE BUTTON, NOT IN A LINK NOBODY OPENS.

            This is the deal he described — "they get a free app, we train on
            it" — and a deal only exists if both sides heard it. One plain
            sentence in the flow, above the control that accepts it, is the
            difference between that and collecting people's corrections without
            mentioning it. It is also the honest reading of an `accounts.trains`
            column that defaults to 1.
          */}
          <p className="mt-1 text-[13px] leading-relaxed text-muted">
            Clother is free. In exchange, when you correct a label the AI got
            wrong, we keep that correction and use it to make the labelling
            better. Your photos are not shared, and your closet is only yours.
          </p>

          <button className="btn-block mt-1" type="submit">
            Make my closet
          </button>
        </form>

        <p className="mt-6 text-center text-[13px] text-muted">
          Already have one?{" "}
          <Link href="/login" className="font-medium text-accent">
            Sign in
          </Link>
        </p>
      </Screen>
    </>
  );
}
