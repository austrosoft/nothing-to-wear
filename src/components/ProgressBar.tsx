"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

interface Progress {
  reading: number;
  toReview: number;
  failed: number;
  dismissed: number;
}

/**
 * What the closet still owes her, on every screen — and the way to put it down.
 *
 * Photographing is a fast loop now — the garment lands immediately and the
 * label arrives behind it — and that trade only works if the work in flight is
 * visible. Otherwise "it's processing in the background" is indistinguishable
 * from "it forgot".
 *
 * ONE OF EXACTLY TWO PLACES THIS IS SAID. Dominik, ruling on a closet that was
 * saying it three times: "Technically there can only be two. One, the top bar,
 * which says hey FYI you have six things to review, and you can dismiss them
 * all at the same time. And the per-card ones, if you want to check one by
 * one." So the bar owns the COUNT and the bulk action; the card badge owns
 * WHICH garment; the closet's state chips were the third copy and are gone.
 *
 * Three states, one line, in priority order:
 *   reading    work in flight. The reason she can walk away.
 *   toReview   labels nobody has confirmed. Tapping starts the queue.
 *   failed     the AI could not read these. They need her.
 *
 * It renders NOTHING when there is nothing outstanding, which is almost always.
 * A permanent bar would cost 48px of a 932px screen forever to say "all done",
 * and this app's chrome budget is measured in pixels for good reason. The row
 * it takes while there IS something outstanding is a decision, not a slip —
 * see the exception under the one-header rule in CLAUDE.md.
 */
export default function ProgressBar() {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [dismissing, setDismissing] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    // No bar on the login screen: there is no closet to report on yet, and the
    // request would 307 on every tick.
    if (pathname === "/login") return;
    // And none on the review screen, which is the bar's own destination: its
    // header already says the same count and carries the same Dismiss, and a
    // second row saying it again costs a row of garments.
    if (pathname === "/review") return;

    let alive = true;
    let timer: ReturnType<typeof setTimeout>;

    async function poll() {
      try {
        const res = await fetch("/api/progress");
        const payload = await res.json();
        if (alive && payload.ok) setProgress(payload.data as Progress);
      } catch {
        // A failed poll is not worth a message. The next one will do.
      }
      if (!alive) return;
      /*
       * Fast while something is being read, slow otherwise. Labelling takes
       * 7-20 seconds, so 3s catches a finished garment quickly; with nothing in
       * flight there is no reason to ask more than occasionally, and a phone on
       * mobile data should not be paying for a question whose answer is "still
       * nothing".
       */
      const next = progress && progress.reading > 0 ? 3000 : 20000;
      timer = setTimeout(poll, next);
    }

    poll();
    const onVisible = () => {
      if (document.visibilityState === "visible") poll();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // progress is read inside poll only to choose the next delay; re-running on
    // every change would restart the loop constantly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    // When the last garment finishes reading, whatever page she is on is now
    // out of date — most importantly the closet, which is where she went to
    // watch.
    if (progress && progress.reading === 0) router.refresh();
  }, [progress?.reading, router]); // eslint-disable-line react-hooks/exhaustive-deps

  async function dismissAll() {
    setDismissing(true);
    try {
      await fetch("/api/review/dismiss", { method: "POST" });
      // Optimistic enough to feel instant, and the next poll is the truth.
      setProgress((p) => (p ? { ...p, toReview: 0, dismissed: p.dismissed + p.toReview } : p));
    } catch {
      // Nothing to say: the count stays where it is, which is what she sees.
    }
    router.refresh();
    setDismissing(false);
  }

  if (pathname === "/login" || pathname === "/review") return null;
  if (!progress) return null;
  const { reading, toReview, failed } = progress;
  if (reading + toReview + failed === 0) return null;

  const body = reading > 0
    ? `Reading ${reading} ${reading === 1 ? "piece" : "pieces"}`
    : failed > 0 && toReview === 0
      ? `${failed} ${failed === 1 ? "piece needs" : "pieces need"} you`
      : `${toReview} to check`;

  /*
   * A row, not one big link. Dismiss has to be its own control and a link
   * inside a link is invalid HTML that browsers silently unnest, so the tap
   * target that opens the queue is the text and "Review", not the whole bar.
   */
  return (
    <div className="flex min-h-11 items-center gap-1 border-b border-edge bg-sunk pl-4 pr-2 text-[13px]">
      {reading > 0 && (
        <span className="size-2 shrink-0 animate-pulse rounded-full bg-accent" aria-hidden />
      )}
      <Link href="/review" className="tap flex min-w-0 flex-1 items-center gap-2 active:opacity-70">
        <span className="flex-1 truncate font-medium">{body}</span>
        {/* Only offered when there is actually something to work through. */}
        {(toReview > 0 || failed > 0) && (
          <span className="shrink-0 font-semibold text-accent">Review</span>
        )}
      </Link>
      {/*
        Beside the count because he describes them as one thing — "you have six
        things to review, and you can dismiss them all at the same time".
        Offered only for labels: a failed read has no label to decline, so when
        the bar is only about those there is nothing here to tap.
      */}
      {toReview > 0 && (
        <button
          type="button"
          onClick={dismissAll}
          disabled={dismissing}
          className="tap shrink-0 px-2 font-semibold text-muted active:text-ink disabled:opacity-50"
        >
          {dismissing ? "Dismissing…" : "Dismiss"}
        </button>
      )}
    </div>
  );
}
