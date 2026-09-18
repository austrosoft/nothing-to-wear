"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A prose field that opens full screen to be typed into.
 *
 * On a 430x932 phone the keyboard leaves roughly 300px, and a form with a
 * sticky Save, a category row and a textarea inside that is fighting itself:
 * his screenshot had "Save changes" sitting on top of the category chips with
 * the row above them clipped. Editing two sentences about a pair of sneakers
 * should not require winning a fight for space.
 *
 * So: a preview and an Edit control inline, and the typing happens on a screen
 * of its own. His description, and the same thing iOS Settings and Contacts do
 * with a sub-field pushed out of a form that has its own Save.
 *
 * A LAYER, NOT A ROUTE, and that is the load-bearing decision. A real
 * navigation would throw away the rest of the unsaved form — change the
 * category and the warmth, tap Edit on the notes, and those are gone unless
 * the whole form's state is lifted somewhere else. A fixed overlay in the same
 * page is indistinguishable to the person using it and keeps the form intact
 * for free.
 *
 * BACK ACCEPTS INTO THE FORM; IT DOES NOT WRITE. The screen's own "Save
 * changes" stays the single commit. Two saves with different meanings on one
 * screen is its own confusion, and a text field that writes through while the
 * category beside it does not is an inconsistency nobody can reason about
 * later. Dominik endorsed this: "You click back and it's not fully saved until
 * you click save."
 */
export default function LongText({
  id,
  label,
  hint,
  value,
  placeholder,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const area = useRef<HTMLTextAreaElement>(null);

  function start() {
    setDraft(value);
    setOpen(true);
  }

  /** Back and Done are the same act: take what is typed into the form. */
  function accept() {
    onChange(draft);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;

    // Focused on open, so the keyboard is already up and the first tap is
    // typing rather than another tap to begin.
    const field = area.current;
    if (field) {
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    }

    /*
     * The hardware/gesture back closes the layer instead of leaving the item.
     * A history entry is pushed on open so there is something to pop, which is
     * what makes the iOS swipe-from-edge feel like what he asked for — "you
     * click back, and then that's it" — without this being a real route.
     */
    window.history.pushState({ longtext: id }, "");
    const onPop = () => {
      onChange(draft);
      setOpen(false);
    };
    window.addEventListener("popstate", onPop);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") accept();
    };
    document.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draft]);

  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
        {hint && <span className="ml-1.5 normal-case tracking-normal opacity-70">{hint}</span>}
      </label>

      {/*
        A button, not a textarea. Tapping it opens the editor rather than
        putting a keyboard under a box too small to use — which is the whole
        complaint. `min-h-11` keeps it a real tap target even when empty.
      */}
      <button
        type="button"
        id={id}
        onClick={start}
        className="field flex min-h-11 w-full items-start gap-2 text-left active:bg-sunk"
      >
        <span
          className={`line-clamp-2 flex-1 text-[15px] leading-snug ${value ? "" : "text-muted"}`}
        >
          {value || placeholder || "Nothing yet"}
        </span>
        <span className="shrink-0 pt-0.5 text-[13px] font-semibold text-accent">Edit</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex flex-col bg-canvas">
          <div className="flex h-[var(--header-h)] shrink-0 items-center gap-2 border-b border-edge px-4">
            <button
              type="button"
              onClick={accept}
              className="tap -ml-2 flex items-center gap-1 px-2 text-[15px] font-semibold text-accent"
            >
              <svg
                viewBox="0 0 24 24"
                className="size-5"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="m15 18-6-6 6-6" />
              </svg>
              Back
            </button>
            <h2 className="min-w-0 flex-1 truncate text-center text-[15px] font-semibold">
              {label}
            </h2>
            {/* Balances the back control so the title sits centred. */}
            <span className="w-[68px] shrink-0" aria-hidden />
          </div>

          {/*
            The field takes everything above the keyboard rather than being a
            fixed-height box inside a scrolling form. --kb is published by
            useKeyboardInset; where the browser shrinks the layout viewport
            instead, it reads 0 and dvh has already done the work.
          */}
          <textarea
            ref={area}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={placeholder}
            className="w-full flex-1 resize-none bg-canvas px-4 py-3 text-[16px] leading-relaxed outline-none"
            style={{ marginBottom: "var(--kb, 0px)" }}
          />
        </div>
      )}
    </div>
  );
}
