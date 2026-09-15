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
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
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
        className="relative flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl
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
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 1.25rem)" }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
