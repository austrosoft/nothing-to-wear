"use client";

import { useEffect } from "react";

/**
 * A bottom sheet, which is what a modal is on a phone.
 *
 * It sits above the tab bar (z-50 against the bar's z-40) rather than politely
 * stopping short of it: a sheet that reserved `--tabs-h` would lose 56px of
 * list to navigation you can't use while the sheet is open. The scrim covers
 * the tabs too, so nothing under it is tappable.
 *
 * The shell is fixed; only `children` scrolls. That keeps the search field and
 * the slot chips on screen while the keyboard is up, which is the whole point
 * of the picker.
 */
export default function Sheet({
  open,
  label,
  head,
  children,
  onClose,
}: {
  open: boolean;
  label: string;
  /** Pinned to the top of the sheet: handle, title, search, chips. */
  head: React.ReactNode;
  /** The scrolling region. */
  children: React.ReactNode;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    // Stop the page behind scrolling under the sheet.
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    /*
     * The sheet bottoms out above the keyboard, not behind it.
     *
     * `--kb` as padding on the container, and the panel's max height reduced by
     * the same amount. Without both, `max-h-[88dvh]` measured the whole screen:
     * in the Build picker the sheet ran 333→932 while the keyboard covered
     * everything below 552, so tapping the search box showed the field and hid
     * every garment underneath it. That is what "I can't scroll" was — the
     * scroll container was fine, its contents were off-screen.
     *
     * One change covers the item picker, the Add category and season sheets,
     * and the delete confirmation, because all of them are this component.
     */
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end"
      style={{ paddingBottom: "var(--kb, 0px)" }}
    >
      <button
        aria-label="Close"
        // Literal black, not `--ink`: the ink token flips to near-white in dark
        // mode, and a scrim has to darken in both.
        className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        /*
         * Inline, not a Tailwind arbitrary value. `max-h-[calc(88dvh-var(--kb))]`
         * compiled to nothing — CSS calc() requires whitespace around its
         * operators, and the class simply did not apply, silently. Measured
         * max-height was `none`. Nothing here needs to override it, so a style
         * attribute is both simpler and impossible to get subtly wrong.
         */
        style={{ maxHeight: "calc(88dvh - var(--kb, 0px))" }}
        className="relative flex w-full flex-col overflow-hidden rounded-t-3xl
                   border border-edge bg-canvas shadow-[0_-8px_40px_rgb(0_0_0/0.18)]
                   sm:mx-auto sm:mb-6 sm:max-w-lg sm:rounded-3xl"
      >
        <div className="shrink-0 px-4 pb-2.5 pt-2">
          {/* Grab handle — the sheet reads as something you can flick away. */}
          <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-edge" />
          {head}
        </div>

        <div
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4"
          /*
           * The home indicator's inset PLUS the gutter — and never less than
           * two gutters. A browser that reports no inset (desktop, some
           * in-app views) otherwise left the last row of chips 20px from the
           * edge, which on a phone is where the home indicator sits (alpha-06).
           */
          style={{ paddingBottom: "calc(max(env(safe-area-inset-bottom), 1.25rem) + 1.25rem)" }}
          data-sheet-body
        >
          {children}
        </div>
      </div>
    </div>
  );
}
