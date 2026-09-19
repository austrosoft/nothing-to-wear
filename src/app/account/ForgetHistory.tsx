"use client";

/**
 * The destructive half of "start from scratch", and it is a SEPARATE CONTROL
 * from the setting above it on purpose.
 *
 * "Start from scratch" is two wishes, and one button doing both would be the
 * expensive kind of bug. Not wanting the stylist to use the feedback this
 * morning is a preference: reversible, and it keeps the history, which is the
 * asset the whole feature exists to build. This one throws the history away.
 * Wanting different suggestions today is not asking to lose a year of wear
 * data, so the two never share a control and this one is worded as what it is.
 *
 * A client component for one reason: the confirm. `window.confirm` is the only
 * thing standing between a mis-tap and an irreversible delete, and a server
 * component cannot run it.
 */
export default function ForgetHistory({ count }: { count: number }) {
  if (!count) return null;

  return (
    <form
      action="/api/wears"
      method="post"
      onSubmit={(e) => {
        const ok = window.confirm(
          `Delete ${count === 1 ? "the 1 wearing" : `all ${count} wearings`} you have logged, ` +
            `with their notes? This cannot be undone.`,
        );
        if (!ok) e.preventDefault();
      }}
    >
      <button className="btn-ghost w-full text-danger" type="submit">
        Forget my wear history
      </button>
    </form>
  );
}
