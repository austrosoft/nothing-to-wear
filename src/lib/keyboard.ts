"use client";

import { useEffect } from "react";

/**
 * Makes the on-screen keyboard easy to leave.
 *
 * The complaint this exists for: "if I'm typing, I'm typing. If I'm scrolling,
 * I'm scrolling — it shouldn't feel like I have to guess where do I click on
 * the screen to get out of the text." He had found one accidental escape hatch,
 * tapping the top of the sheet, and correctly read that as a design failure.
 *
 * So there are two gestures and both work, because the one he reaches for is
 * whichever he happens to reach for:
 *
 *   1. Tap anything that is not a form control.
 *   2. Drag to scroll — the gesture itself ends typing, which is the native
 *      iOS behaviour (`keyboardDismissMode = .onDrag`) and what makes "if I'm
 *      scrolling, I'm scrolling" literally true.
 *
 * There was a third, a visible Done pill, and it is gone — see KeyboardManager
 * for why. The short version: every field that a keyboard could cover now has
 * a labelled exit of its own, so a floating button had nothing left to do.
 *
 * Blur is the whole mechanism: iOS shows the keyboard for the focused element
 * and hides it when nothing is focused. There is no API to dismiss it directly.
 */
export function useDismissKeyboard(enabled = true) {
  useEffect(() => {
    if (!enabled) return;

    const focused = () => {
      const el = document.activeElement;
      if (!(el instanceof HTMLElement)) return null;
      const tag = el.tagName;
      const editable =
        tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
      return editable ? el : null;
    };

    /** A tap outside any form control ends typing. */
    const onPointerDown = (e: PointerEvent) => {
      const el = focused();
      if (!el) return;
      const target = e.target;
      if (target instanceof Node && el.contains(target)) return;
      // A tap on another control moves focus rather than dismissing, so leave
      // those alone — otherwise tapping the next field closes the keyboard and
      // immediately reopens it, which flashes the whole layout.
      if (target instanceof HTMLElement && target.closest("input, textarea, select, label, button"))
        return;
      el.blur();
    };

    /*
     * A drag ends typing. `touchmove` rather than `scroll`: on iOS the
     * scroll event can arrive after momentum has already started, and blurring
     * then yanks the layout mid-flick. touchmove fires as the finger moves,
     * which is when the intent is clear.
     */
    const onTouchMove = () => focused()?.blur();

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("touchmove", onTouchMove, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("touchmove", onTouchMove);
    };
  }, [enabled]);
}

/**
 * How much of the screen the keyboard is covering, or 0 when the browser's
 * numbers cannot be believed.
 *
 * A keyboard cannot be most of the screen, and when the measurement says it is,
 * the measurement is wrong. This is not defensive programming, it is a bug with
 * a screenshot: in Chrome for iOS `innerHeight`, `vv.height` and `vv.offsetTop`
 * do not agree the way they do in Safari, and the difference came out at about
 * 80% of the viewport. Everything anchored with `--kb` then flew — the Done
 * pill, which is `bottom: var(--kb)`, landed at the TOP of the screen beside a
 * header, and "Save changes" floated mid-form. Both were reported as controls
 * that "just kind of float around", and both are this one number.
 *
 * Past the bound the inset is dropped to ZERO rather than clamped to it. A
 * wrong-but-plausible offset still puts a button somewhere nobody can reach;
 * zero is the behaviour from before `--kb` existed, which is merely imperfect.
 * 70% leaves room for a landscape keyboard, which is genuinely over half the
 * screen. Anything under 24px is noise from scrolling, not a keyboard.
 *
 * Exported and pure so `testing/keyboard-inset.mjs` can check it without a
 * browser, which matters because no browser available here HAS a keyboard.
 */
export const IMPLAUSIBLE_KEYBOARD_FRACTION = 0.7;

export function keyboardInset(innerHeight: number, vvHeight: number, vvOffsetTop: number) {
  const raw = Math.max(0, innerHeight - vvHeight - vvOffsetTop);
  const trusted = raw <= innerHeight * IMPLAUSIBLE_KEYBOARD_FRACTION;
  return { raw, inset: trusted && raw > 24 ? Math.round(raw) : 0, trusted };
}

/**
 * Publishes the on-screen keyboard's height as `--kb`, in pixels.
 *
 * iOS does not resize the layout viewport when the keyboard opens — it overlays
 * the visual viewport — so `dvh`, `vh` and `position: fixed` all keep measuring
 * the whole screen and anything anchored to the bottom ends up underneath the
 * keyboard, unreachable. A sheet at `88dvh` keeps its bottom third hidden, and
 * the scrollable region a user is trying to reach is simply off-screen.
 *
 * `visualViewport` is the only thing that actually knows. `interactive-widget`
 * in the viewport meta is the declarative fix and is set as well, but support
 * is uneven and this works today.
 */
export function useKeyboardInset() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    let warned = false;

    const publish = () => {
      const { raw, inset, trusted } = keyboardInset(window.innerHeight, vv.height, vv.offsetTop);
      if (!trusted && !warned) {
        warned = true;
        console.warn(
          `[kb] ignoring an implausible keyboard inset: ${Math.round(raw)}px of ` +
            `${Math.round(window.innerHeight)}px. visualViewport disagrees with ` +
            `innerHeight on this browser.`,
        );
      }
      document.documentElement.style.setProperty("--kb", `${inset}px`);
      document.documentElement.classList.toggle("kb-open", inset > 0);
      // Published even when it is rejected: the next person to debug this needs
      // the number the browser actually reported, not the one we chose to trust.
      document.documentElement.style.setProperty("--kb-raw", `${Math.round(raw)}px`);
    };

    publish();
    vv.addEventListener("resize", publish);
    vv.addEventListener("scroll", publish);
    return () => {
      vv.removeEventListener("resize", publish);
      vv.removeEventListener("scroll", publish);
      document.documentElement.style.removeProperty("--kb");
      document.documentElement.style.removeProperty("--kb-raw");
      document.documentElement.classList.remove("kb-open");
    };
  }, []);
}
