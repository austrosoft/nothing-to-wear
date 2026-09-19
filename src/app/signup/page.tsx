import Link from "next/link";
import { PageHeader, Screen } from "@/components/PageHeader";
import { signupOpen } from "@/lib/invite";
import { STYLE_FOR, STYLE_FOR_LABELS } from "@/lib/profile-fields";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Make a closet · Nothing to Wear",
};

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  /*
   * FAILS CLOSED. With no code configured the form is not rendered at all —
   * the route refuses anyway, and a form that cannot succeed is a worse
   * answer than a sentence saying so.
   */
  if (!signupOpen()) {
    return (
      <>
        <PageHeader title="Make a closet" back={{ href: "/login" }} />
        <Screen>
          <div className="card mt-4 flex flex-col items-center gap-3 px-6 py-12 text-center">
            <p className="text-[15px] font-medium">Signups are closed right now.</p>
            <p className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
              Nothing to Wear is invite-only. If you were sent a code and this screen still says
              this, ask whoever invited you.
            </p>
            <Link href="/login" className="btn-primary mt-1">
              Sign in instead
            </Link>
          </div>
        </Screen>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Make a closet"
        subtitle="A code, a login, and who to dress"
        back={{ href: "/login" }}
      />
      <Screen>
        <form action="/api/signup" method="post" className="mt-4 flex flex-col gap-3">
          {/*
            FIRST, because it is the thing that can stop the rest being worth
            typing. Somebody without a code should find that out before they
            have chosen a password, not after.

            `inputMode="numeric"` rather than `type="number"`: a code is a
            string of digits, not a quantity, and a number input brings
            spinners and strips leading zeros.
          */}
          <label className="label" htmlFor="invite">
            Invite code
          </label>
          <input
            id="invite"
            name="invite"
            className="field"
            inputMode="numeric"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="next"
            required
          />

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

          {/*
            ASKED HERE, not in settings later, because it changes every
            suggestion from the very first request — and a first answer written
            for the wrong person is the one that decides whether she comes back.

            Two radios rather than a <select>: a picker hides one option behind
            a tap and a spin, and this is a closed vocabulary of two where both
            must be on screen. Required, with no default checked, so it is
            answered rather than accepted — a pre-selected value nobody looked
            at is indistinguishable from a wrong one.
          */}
          <p className="label mt-1">Dress me in</p>
          <div className="flex gap-2">
            {STYLE_FOR.map((value) => (
              <label
                key={value}
                className="tap flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-xl border border-edge bg-sunk text-[14px] font-medium text-muted has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-accent-ink"
              >
                <input type="radio" name="styleFor" value={value} className="sr-only" required />
                {STYLE_FOR_LABELS[value]}
              </label>
            ))}
          </div>
          <p className="text-[12px] text-muted">
            Menswear and womenswear are different styling vocabularies. You can change this later.
          </p>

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
            Nothing to Wear is free. In exchange, when you correct a label
            the AI got wrong, we keep that correction and use it to make the
            labelling better. Your photos are not shared, and your closet is
            only yours.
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
