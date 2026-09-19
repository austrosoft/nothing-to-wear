"use client";

import { useRef, useState } from "react";
import { formatLog, useDebugLog } from "@/lib/debug";
import { VERSION } from "@/lib/version";

/**
 * One tap, everything on the clipboard, nothing to read.
 *
 * The clipboard part is fiddlier than it looks: `navigator.clipboard` requires
 * a secure context, and this app is served over plain HTTP on a LAN, so on the
 * device that matters it is simply absent. Hence the ladder — the modern API
 * when it exists, the deprecated `execCommand` when it does not, and failing
 * both, the text in a selected textarea so a long-press and Copy still works.
 */
export default function DiagnosticsCard() {
  const entries = useDebugLog();
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const area = useRef<HTMLTextAreaElement>(null);

  const failed = entries.some((e) => e.msg.includes("FAILED") || e.msg.includes("no files"));

  function buildReport() {
    const w = typeof window === "undefined" ? undefined : window;
    const lines = [
      "--- Nothing to Wear diagnostics ---",
      `version:    ${VERSION}`,
      `url:        ${w?.location.href ?? "?"}`,
      `browser:    ${navigator.userAgent}`,
      `standalone: ${w?.matchMedia("(display-mode: standalone)").matches ?? false}`,
      `viewport:   ${w?.innerWidth}x${w?.innerHeight} @${w?.devicePixelRatio}x`,
      `online:     ${navigator.onLine}`,
      "--- events ---",
      formatLog(entries) || "(nothing logged)",
    ];
    return lines.join("\n");
  }

  async function copy() {
    const report = buildReport();

    // 1. The real clipboard API, when the page is in a secure context.
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(report);
        setState("copied");
        return;
      }
    } catch {
      /* fall through */
    }

    // 2. Deprecated, but the only thing that works over plain http.
    try {
      const el = area.current;
      if (el) {
        el.value = report;
        el.removeAttribute("readonly");
        el.select();
        el.setSelectionRange(0, report.length);
        const done = document.execCommand("copy");
        el.setAttribute("readonly", "true");
        if (done) {
          setState("copied");
          return;
        }
      }
    } catch {
      /* fall through */
    }

    // 3. Give up gracefully: show it selected, ready for a long-press Copy.
    setState("manual");
    requestAnimationFrame(() => {
      const el = area.current;
      if (!el) return;
      el.value = buildReport();
      el.focus();
      el.select();
    });
  }

  /*
   * Out of the way until it is needed.
   *
   * This used to be a ~300px card sitting above the garment being reviewed, on
   * the capture screen, telling whoever is photographing a wardrobe to "paste
   * the result to Claude" and mentioning "the terminal running the server".
   * That is instructions for the person who built the app, on the screen most
   * used by the person who did not.
   *
   * When something has actually failed it earns its space and stays a full
   * card. Otherwise it is one quiet line, and the report it copies is
   * identical.
   */
  if (!failed && state === "idle") {
    return (
      <div className="mt-4 flex justify-center">
        <button
          type="button"
          onClick={copy}
          className="tap px-3 text-[12px] text-muted underline decoration-dotted underline-offset-4"
        >
          Copy diagnostics
        </button>
        <textarea ref={area} readOnly aria-hidden tabIndex={-1} className="sr-only" />
      </div>
    );
  }

  return (
    <section
      className={`card mt-4 p-3.5 ${failed ? "border-danger/50" : ""}`}
      aria-label="Diagnostics"
    >
      <p className="text-[13px] font-medium">
        {failed ? "Something went wrong" : "Diagnostics"}
      </p>
      <p className="mt-0.5 text-[12px] leading-snug text-muted">
        {failed
          ? "Tap below and paste it to Claude — no need to read it."
          : "If capture misbehaves, tap below and paste the result to Claude."}
      </p>

      <button type="button" className="btn-block mt-2.5" onClick={copy}>
        {state === "copied" ? "Copied — now paste it to Claude" : "Copy diagnostics"}
      </button>

      {/*
        Off-screen until the copy ladder reaches its last rung, at which point it
        becomes the visible thing you long-press. Never display:none — a hidden
        textarea cannot be selected, which is the whole point of the fallback.
      */}
      <textarea
        ref={area}
        readOnly
        aria-hidden={state !== "manual"}
        className={
          state === "manual"
            ? "mt-2.5 h-40 w-full rounded-xl border border-edge bg-sunk p-2 text-[11px]"
            : "pointer-events-none absolute -left-[9999px] size-px opacity-0"
        }
      />
      {state === "manual" && (
        <p className="mt-1.5 text-[12px] text-muted">
          Long-press the text above → Select All → Copy.
        </p>
      )}

      <p className="mt-2 text-[11px] text-muted opacity-70">
        Same lines print in the terminal running the server, prefixed{" "}
        <code>[client]</code>.
      </p>
    </section>
  );
}
