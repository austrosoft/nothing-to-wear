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
 * THIS BAR INFORMS. IT DOES NOT ACT. Dominik settled the shape after first
 * describing the bar as carrying the bulk action: "This dismiss all should be
 * its own thing. The review thing just takes you maybe to the page or just
 * informs you, right? There's a hit of six outstanding FYI... So technically
 * there are three touch points. The top one, which just tells you how many
 * there are, so you're just aware. The cards that are individual. And then
 * somewhere that you can just dismiss all the cards."
 *
 * So: this says how many and opens the queue. The card badge says WHICH, and
 * opening a garment is itself the acknowledgement. "Dismiss all" lives on
 * /review, which is the one place you can only have reached on purpose — this
 * row sits directly under the notch, where a thumb reaches for the header, and
 * a stray tap there silently clearing six pending reviews is a poor way to
 * find that out. The closet's state chips were a fourth copy and are gone.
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
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    // No bar on the login screen: there is no closet to report on yet, and the
    // request would 307 on every tick.
    if (pathname === "/login" || pathname === "/forgot" || pathname === "/reset") return;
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

  if (pathname === "/login" || pathname === "/forgot" || pathname === "/reset" || pathname === "/review") return null;
  if (!progress) return null;
  const { reading, toReview, failed } = progress;
  if (reading + toReview + failed === 0) return null;

  const body = reading > 0
    ? `Reading ${reading} ${reading === 1 ? "piece" : "pieces"}`
    : failed > 0 && toReview === 0
      ? `${failed} ${failed === 1 ? "piece needs" : "pieces need"} you`
      : `${toReview} to check`;

  // One link and nothing else to hit: the whole row does the one safe thing.
  return (
    <Link
      href="/review"
      className="tap flex min-h-11 items-center gap-2 border-b border-edge bg-sunk px-4 text-[13px] active:opacity-70"
    >
      {reading > 0 && (
        <span className="size-2 shrink-0 animate-pulse rounded-full bg-accent" aria-hidden />
      )}
      <span className="flex-1 truncate font-medium">{body}</span>
      {/* Only offered when there is actually something to work through. */}
      {(toReview > 0 || failed > 0) && (
        <span className="shrink-0 text-[13px] font-semibold text-accent">Review</span>
      )}
    </Link>
  );
}
