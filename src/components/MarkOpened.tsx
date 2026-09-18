"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

/**
 * Opening a garment is enough. She does not have to save it.
 *
 * "If I don't save, if I even just look at it, it should dismiss it. I
 * shouldn't have to go click save." Being made to press a button to acknowledge
 * a label you only wanted to glance at is the friction that turns a review
 * queue into a badge people learn to ignore.
 *
 * A client effect rather than a write inside the page's render, for two
 * reasons. A GET that mutates gets fired by anything that renders the route —
 * a prefetch, a crawler, a retry — and none of those are eyes. And an effect
 * runs after paint, so what it records is literally "this was on screen".
 *
 * It records `opened`, never `confirmed`: a glance is not an endorsement, and
 * item_analyses is evaluated against endorsements. See markReviewed.
 */
export default function MarkOpened({ id }: { id: string }) {
  const router = useRouter();
  const sent = useRef(false);

  useEffect(() => {
    // Strict Mode mounts twice in development; the ref keeps that one POST.
    if (sent.current) return;
    sent.current = true;

    fetch(`/api/items/${id}/review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ via: "opened" }),
    })
      // The counts she is about to walk back to — the closet's "To check" chip,
      // the status bar — are now wrong until the router cache is dropped.
      .then(() => router.refresh())
      // Silent on failure: the garment simply stays in the queue, which is the
      // harmless direction for this to be wrong, and there is nothing she could
      // do about it anyway.
      .catch(() => {});
  }, [id, router]);

  return null;
}
