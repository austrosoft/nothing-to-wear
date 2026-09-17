"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Refreshes the closet while anything in it is still being read.
 *
 * The closet is server-rendered, so without this a garment says "Reading" until
 * something else happens to cause a navigation. A badge that never resolves is
 * worse than the wait it replaced: it turns "the AI is working" into "the app
 * is stuck", which is the exact impression this whole feature exists to remove.
 *
 * It polls rather than holding a socket open because the question is small and
 * rare — a few seconds, only while she is actually adding pieces — and a
 * long-lived connection on a phone that sleeps is a great deal of machinery for
 * "is it done yet".
 *
 * Stops the moment nothing is pending: `pending` comes from the server render,
 * so the last refresh that brings back zero is also the one that ends the
 * polling.
 */
export default function PendingWatcher({ pending }: { pending: number }) {
  const router = useRouter();

  useEffect(() => {
    if (pending < 1) return;

    // 3s: labelling takes 7-20s, so this catches a finished garment within a
    // fifth of its own duration without hammering a phone on mobile data.
    const timer = setInterval(() => {
      // Nothing to see while the screen is off or the app is in the background,
      // and iOS throttles timers there anyway.
      if (document.visibilityState === "visible") router.refresh();
    }, 3000);

    // A tab coming back to life should not wait out the interval — this is
    // exactly the moment she looks at it after photographing something else.
    const onVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [pending, router]);

  return null;
}
