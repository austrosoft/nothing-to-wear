"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Puts the queue down without pretending to have read it.
 *
 * "There should be a button somewhere just like dismiss all, in case I'm not
 * going to look through all of them because otherwise it's going to get
 * annoying."
 *
 * In the header rather than under the deck: it must not sit next to "Looks
 * right", where the one thing it is not is a faster way of agreeing. No confirm
 * sheet either — the queue reappears on this same screen as "N nobody read",
 * one tap away, so a mis-tap costs a tap rather than the labels.
 */
export default function DismissAll({ count }: { count: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function dismiss() {
    setBusy(true);
    try {
      await fetch("/api/review/dismiss", { method: "POST" });
    } catch {
      // Nothing to say: the queue is still there, which is what she will see.
    }
    router.refresh();
    setBusy(false);
  }

  return (
    <button
      type="button"
      onClick={dismiss}
      disabled={busy}
      className="tap -mr-2 px-2 text-[13px] font-semibold text-muted active:text-ink disabled:opacity-50"
    >
      {busy ? "Dismissing…" : `Dismiss ${count}`}
    </button>
  );
}
