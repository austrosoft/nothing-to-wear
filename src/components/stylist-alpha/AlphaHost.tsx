"use client";

import { Component, useState, type ReactNode } from "react";
import Link from "next/link";
import AlphaStylist from "./AlphaStylist";
import type { AlphaBoot } from "@/lib/ai/stylist-alpha-types";

/**
 * The stylist, and what the page shows when it fails.
 *
 * It used to fall back to the classic stylist ("If the alpha throws, the page
 * falls back to classic... It must never be a blank screen"). Since 30 Sep
 * (alpha-13 f) this IS the stylist and classic is unreachable, so a failure
 * gets a card that says so and a way to try again — still never a blank
 * screen. Two ways it can fail, and both land here: a render error (the
 * boundary below), and a failed request, which the stylist reports through
 * `onFail` rather than drawing its own error card.
 */
export default function AlphaHost({
  aiConfigured,
  boot,
}: {
  aiConfigured: boolean;
  boot: AlphaBoot;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  if (!aiConfigured) return <NeedsKey />;

  const retry = () => {
    setFailed(null);
    setAttempt((n) => n + 1);
  };
  const card = <Failed text={failed ?? "The stylist hit a problem."} onRetry={retry} />;
  if (failed) return card;
  return (
    <Boundary key={attempt} fallback={card}>
      <AlphaStylist
        aiConfigured={aiConfigured}
        boot={boot}
        onFail={(why: string, say?: string) => {
          console.warn("[alpha] failed:", why);
          void fetch("/api/log", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ page: "stylist", msg: "alpha.fallback", data: { why: String(why).slice(0, 120) } }),
            keepalive: true,
          }).catch(() => {});
          setFailed(say || "The stylist hit a problem.");
        }}
      />
    </Boundary>
  );
}

function Failed({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="card space-y-2 px-3.5 py-3" role="status" data-testid="alpha-fallback">
      <p className="text-[15px] font-medium">{text}</p>
      <p className="text-[13px] leading-relaxed text-muted">Nothing you saved is lost.</p>
      <button type="button" onClick={onRetry} className="btn-ghost w-full" data-testid="alpha-retry">
        Try again
      </button>
    </div>
  );
}

function NeedsKey() {
  return (
    <div className="card space-y-1.5 px-3.5 py-3" data-testid="alpha-needs-key">
      <p className="text-[15px] font-medium">The stylist needs an API key.</p>
      <p className="text-[13px] leading-relaxed text-muted">
        Add <code className="rounded bg-sunk px-1">ANTHROPIC_API_KEY</code> to{" "}
        <code className="rounded bg-sunk px-1">.env.local</code> and restart the server. The rest of
        the app works without one.
      </p>
      <p className="pt-0.5 text-[13px] leading-relaxed text-muted">
        In the meantime you can put a look together by hand.
      </p>
      <Link href="/build" className="btn-ghost mt-1.5 w-full">
        Mix &amp; match
      </Link>
    </div>
  );
}

class Boundary extends Component<{ fallback: ReactNode; children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  componentDidCatch(error: unknown) {
    console.warn("[alpha] render error:", error);
  }
  render() {
    return this.state.error ? this.props.fallback : this.props.children;
  }
}
