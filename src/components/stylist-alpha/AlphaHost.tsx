"use client";

import { Component, useState, type ReactNode } from "react";
import StylistWorkbench from "@/components/StylistWorkbench";
import AlphaStylist from "./AlphaStylist";
import type { AlphaBoot } from "@/lib/ai/stylist-alpha-types";
import type { WearFilter } from "@/lib/taxonomy";

/**
 * The alpha, with classic underneath it.
 *
 * "If the alpha throws, the page falls back to classic with a one-line
 * explanation. It must never be a blank screen." Two ways it can throw, and
 * both land here: a render error (the boundary below), and a failed request,
 * which the alpha reports through `onFail` rather than drawing its own error
 * card — an alpha that fails in its own way is still the alpha failing.
 *
 * Nothing is persisted by falling back. The account's switch stays on, so the
 * next visit tries the alpha again; a fallback that silently turned the switch
 * off would hide exactly the failures an alpha exists to find.
 */
export default function AlphaHost({
  aiConfigured,
  closetSize,
  wearCounts,
  boot,
}: {
  aiConfigured: boolean;
  closetSize: number;
  wearCounts: Record<WearFilter, number>;
  boot: AlphaBoot;
}) {
  const [failed, setFailed] = useState(false);

  const classic = (
    <>
      <p
        className="mb-3 text-[13px] leading-snug text-muted"
        role="status"
        data-testid="alpha-fallback"
      >
        The new stylist hit a problem, so here is the usual one.
      </p>
      <StylistWorkbench aiConfigured={aiConfigured} closetSize={closetSize} wearCounts={wearCounts} />
    </>
  );

  // No key: classic already explains that, and the fallback line would blame
  // the alpha for something that is not its fault.
  if (!aiConfigured) return <StylistWorkbench aiConfigured={false} closetSize={closetSize} wearCounts={wearCounts} />;
  if (failed) return classic;
  return (
    <Boundary fallback={classic}>
      <AlphaStylist
        aiConfigured={aiConfigured}
        boot={boot}
        onFail={(why: string) => {
          console.warn("[alpha] fell back to classic:", why);
          void fetch("/api/log", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ page: "stylist", msg: "alpha.fallback", data: { why: String(why).slice(0, 120) } }),
            keepalive: true,
          }).catch(() => {});
          setFailed(true);
        }}
      />
    </Boundary>
  );
}

class Boundary extends Component<{ fallback: ReactNode; children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  componentDidCatch(error: unknown) {
    console.warn("[alpha] render error, fell back to classic:", error);
  }
  render() {
    return this.state.error ? this.props.fallback : this.props.children;
  }
}
