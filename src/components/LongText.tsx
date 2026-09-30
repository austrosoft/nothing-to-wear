"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Text is typed on a screen of its own. Nothing shares it with the keyboard.
 *
 * His instruction, twice: "anywhere we edit text, new screen, click back".
 *
 * On a 430x932 phone the keyboard leaves roughly 300px, and a form with a
 * sticky Save, a category row and a field inside that is fighting itself: his
 * screenshot of the edit screen with NAME focused has the keyboard covering the
 * category chips entirely and "Save changes" floating between the two. Editing
 * two sentences about a pair of sneakers, or correcting one word of a name,
 * should not require winning a fight for space.
 *
 * SHORT FIELDS GET THIS TOO, and that is a reversal. The first pass reasoned
 * that a full-screen push to type "M" into Size is slower than typing it, and
 * left name, brand, material, size and subcategory inline. That reasoning is
 * fine in the abstract and wrong in his hand: NAME is the field his screenshot
 * has focused, it is the one the app asks you to check after every photo, and a
 * rule with exceptions is a rule nobody can predict. One behaviour everywhere.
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
interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  onChange: (next: string) => void;
  /** iOS keyboard capitalisation. Names are sentences; sizes and brands are not. */
  autoCapitalize?: "none" | "sentences" | "words";
  /**
   * Replaces the label and field-style button with whatever opens the editor
   * — the alpha stylist's "+ Other" chip (alpha-11). The editor itself is the
   * same layer, so the rule above still holds: text is typed on its own screen.
   */
  trigger?: (open: () => void) => React.ReactNode;
}

/** Prose: a textarea, and a preview that can run to two lines. */
export default function LongText(props: FieldProps) {
  return <TextField {...props} multiline />;
}

/** A word or two: a single-line input, and a preview that truncates. */
export function ShortText(props: FieldProps) {
  return <TextField {...props} />;
}

function TextField({
  id,
  label,
  hint,
  value,
  placeholder,
  onChange,
  autoCapitalize = "sentences",
  multiline = false,
  trigger,
}: FieldProps & { multiline?: boolean }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const area = useRef<HTMLTextAreaElement | HTMLInputElement>(null);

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
    <div className={trigger ? "contents" : undefined}>
      {trigger ? trigger(start) : (
      <>
      <label className="label" htmlFor={id}>
        {label}
        {hint && <span className="ml-1.5 normal-case tracking-normal opacity-70">{hint}</span>}
      </label>

      {/*
        A button, not an input. Tapping it opens the editor rather than putting
        a keyboard under a box the form is about to hide — which is the whole
        complaint. `min-h-11` keeps it a real tap target even when empty, and
        `data-field` is the stable hook the browser tests reach for, because the
        ids here come from useId() and change every render.
      */}
      <button
        type="button"
        id={id}
        data-field={label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}
        onClick={start}
        className="field flex min-h-11 w-full items-start gap-2 text-left active:bg-sunk"
      >
        <span
          className={`flex-1 text-[15px] leading-snug ${multiline ? "line-clamp-2" : "truncate"} ${
            value ? "" : "text-muted"
          }`}
        >
          {value || placeholder || "Nothing yet"}
        </span>
        <span className="shrink-0 pt-0.5 text-[13px] font-semibold text-accent">Edit</span>
      </button>
      </>
      )}

      {open && (
        /*
         * `data-text-editor` marked this screen so KeyboardManager could keep
         * its Done pill off it. The pill is gone everywhere now, and the
         * attribute stays as the hook the browser tests target — an id from
         * useId() changes every render, and "the second div" is not a selector
         * anybody should write.
         */
        <div data-text-editor className="fixed inset-0 z-50 flex flex-col bg-canvas">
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
          {multiline ? (
            <textarea
              ref={area as React.RefObject<HTMLTextAreaElement>}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={placeholder}
              autoCapitalize={autoCapitalize}
              className="w-full flex-1 resize-none bg-canvas px-4 py-3 text-[16px] leading-relaxed outline-none"
              style={{ marginBottom: "var(--kb, 0px)" }}
            />
          ) : (
            /*
             * A single line does not want the rest of the screen, so it keeps
             * its own height and the space below it stays empty. Enter accepts:
             * on one line a return has no other meaning, and enterKeyHint puts
             * "done" on the key it is already pointing at.
             */
            <div className="flex-1" style={{ marginBottom: "var(--kb, 0px)" }}>
              <input
                ref={area as React.RefObject<HTMLInputElement>}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    accept();
                  }
                }}
                placeholder={placeholder}
                autoCapitalize={autoCapitalize}
                autoCorrect="off"
                enterKeyHint="done"
                className="w-full bg-canvas px-4 py-3 text-[16px] leading-relaxed outline-none"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
