import { ACCOUNTS, currentAccountId, accountName } from "@/lib/accounts";

/**
 * Switches which closet you are looking at, from the page header.
 *
 * A plain form with one button per other closet, not a dropdown: there are two
 * of them, a `<select>` needs JavaScript to submit on change, and the repo's
 * own rule is that a closed vocabulary should be visible rather than hidden
 * behind a control you have to open.
 *
 * It is a server component so the current closet is known at render time — no
 * flash of the wrong name, and no client bundle for two buttons.
 */
export default async function ClosetSwitch({ next = "/closet" }: { next?: string }) {
  const current = await currentAccountId();
  const others = ACCOUNTS.filter((a) => a.id !== current);

  return (
    <form action="/api/account" method="post" className="flex items-center gap-1">
      <input type="hidden" name="next" value={next} />
      {others.map((a) => (
        <button
          key={a.id}
          name="account"
          value={a.id}
          className="tap rounded-full px-2.5 text-[12px] font-medium text-muted active:opacity-60"
          // The label names where you are GOING, because a control that names
          // where you already are reads as a status and gets ignored.
          title={`Switch to ${a.name}`}
        >
          {a.name}
        </button>
      ))}
    </form>
  );
}

/** The current closet's name, for a page that wants to state where you are. */
export async function currentClosetName(): Promise<string> {
  return accountName(await currentAccountId());
}
