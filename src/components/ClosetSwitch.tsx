import Link from "next/link";
import { currentAccount } from "@/lib/accounts";

/**
 * Who you are signed in as, and the way out.
 *
 * This used to switch between two hardcoded closets, which was a preference
 * rather than an identity — its own comment said so. An account is a closet
 * now, so there is nothing to switch to: what a header needs to say is whose
 * wardrobe this is and how to stop being them.
 *
 * Still a server component, so the name is known at render time: no flash of
 * the wrong one, and no client bundle for a form and a button.
 */
export default async function ClosetSwitch() {
  const user = await currentAccount();
  if (!user) return null;

  /*
   * A link to the account screen rather than a sign-out button.
   *
   * Sign out lives there now, one tap further away, and that is the right
   * distance: signing out is rare and losing your place to a mis-tap in the
   * header is annoying, while "change my password" had no home at all.
   */
  return (
    <Link
      href="/account"
      className="tap flex max-w-[10rem] items-center gap-1 px-1 text-[12px] text-muted active:opacity-60"
    >
      <span className="truncate">{user.name}</span>
      <svg
        viewBox="0 0 24 24"
        className="size-3.5 shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="m9 18 6-6-6-6" />
      </svg>
    </Link>
  );
}

/** The current closet's name, for a page that wants to state where you are. */
export async function currentClosetName(): Promise<string> {
  return (await currentAccount())?.name ?? "Nothing to Wear";
}
