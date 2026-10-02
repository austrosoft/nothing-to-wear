import Link from "next/link";

/**
 * "Beta ›" at the end of /outfits' subtitle — the way into the outfits beta.
 *
 * The pill is 18px; the link around it is 44px tall through negative margins,
 * so it is a real tap target without moving the 52px header row.
 */
export default function BetaLink() {
  return (
    <Link
      href="/outfits/beta"
      className="-my-[13px] flex min-w-11 items-center gap-0.5 py-[13px] text-accent active:opacity-60"
      data-testid="outfits-beta-link"
    >
      <span className="rounded-full border border-accent/60 bg-accent/10 px-1.5 text-[11px] font-semibold uppercase leading-[16px] tracking-wider">
        Beta
      </span>
      <svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="m9 18 6-6-6-6" />
      </svg>
    </Link>
  );
}
