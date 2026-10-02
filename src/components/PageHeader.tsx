import Link from "next/link";
import { VERSION } from "@/lib/version";

/**
 * The only chrome at the top of a page: one 52px row, under the status bar.
 *
 * Deliberately not a 30px hero title. On a 932px screen every 40px of heading
 * is a garment you can't see, and the tab bar already tells you where you are.
 *
 * NOTE: `backdrop-blur` makes this element a containing block for any
 * `position: fixed` descendant, so a modal or sheet passed in via `action`
 * renders trapped inside the 52px header instead of over the page. Portal such
 * things to `document.body`.
 */
export function PageHeader({
  title,
  subtitle,
  subtitleHref,
  back,
  action,
  subtitleAside,
}: {
  title: string;
  /** A string, or a live node (the closet's "3 selected"). */
  subtitle?: React.ReactNode;
  /**
   * Makes the title block a link. The closet uses it for /account, which
   * frees the action slot for Select — one action per header still holds.
   */
  subtitleHref?: string;
  /** Renders a back chevron instead of nothing on the left. */
  back?: { href: string; label?: string };
  /** A single right-aligned action. Keep it to one. */
  action?: React.ReactNode;
  /**
   * A second, small link at the end of the subtitle line — /outfits' "Beta ›".
   * It sits OUTSIDE the title block's own link (a link inside a link is not a
   * link), and grows to 44px tall with negative margins so the 52px row does
   * not move. Pages without it render exactly as before.
   */
  subtitleAside?: React.ReactNode;
}) {
  function titleBlock(compact: boolean) {
    const grow = compact ? "" : "flex-1";
    return subtitleHref ? (
      <Link href={subtitleHref} className={`tap flex min-w-0 ${grow} flex-col justify-center active:opacity-60`}>
        <h1 className="page-title truncate">{title}</h1>
        {subtitle && (
          <p className="flex items-center gap-0.5 truncate text-[12px] leading-tight text-muted">
            <span className="truncate">{subtitle}</span>
            <svg viewBox="0 0 24 24" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m9 18 6-6-6-6" />
            </svg>
          </p>
        )}
      </Link>
    ) : (
      <div className={`min-w-0 ${grow}`}>
        <h1 className="page-title truncate">{title}</h1>
        {subtitle && <p className="truncate text-[12px] leading-tight text-muted">{subtitle}</p>}
      </div>
    );
  }

  return (
    <header
      className="sticky top-0 z-30 border-b border-edge bg-canvas/90 backdrop-blur-xl"
      style={{ paddingTop: "env(safe-area-inset-top)" }}
    >
      <div className="mx-auto flex h-[var(--header-h)] max-w-3xl items-center gap-2 px-4">
        {back && (
          <Link
            href={back.href}
            aria-label={back.label ?? "Back"}
            className="tap -ml-2 flex items-center justify-center text-muted"
          >
            <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </Link>
        )}
        {subtitleAside ? (
          <div className="flex min-w-0 flex-1 items-end gap-1.5">
            <div className="min-w-0 shrink">{titleBlock(true)}</div>
            <div className="shrink-0">{subtitleAside}</div>
          </div>
        ) : (
          titleBlock(false)
        )}
        {action}
      </div>
    </header>
  );
}

/**
 * Page body. Reserves room for the tab bar and the home indicator so the last
 * item in any list is reachable rather than sitting under the tabs.
 */
export function Screen({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <main
      className={`mx-auto max-w-3xl px-4 pt-3 ${className}`}
      style={{ paddingBottom: "var(--screen-pad-b)" }}
    >
      {children}
      {/*
        On every page, deliberately. The cheapest way to know whether the phone
        is showing the code you just pulled is to read it off the screen.
      */}
      <p className="pt-6 text-center text-[10px] tabular-nums text-muted opacity-60">
        {VERSION}
      </p>
    </main>
  );
}
