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

  return (
    <form action="/api/signout" method="post" className="flex items-center gap-1.5">
      <span className="max-w-[9rem] truncate text-[12px] text-muted">{user.name}</span>
      <button
        className="tap rounded-full px-2 text-[12px] font-medium text-accent active:opacity-60"
      >
        Sign out
      </button>
    </form>
  );
}

/** The current closet's name, for a page that wants to state where you are. */
export async function currentClosetName(): Promise<string> {
  return (await currentAccount())?.name ?? "Clother";
}
