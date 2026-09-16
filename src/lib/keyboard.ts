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
 * So there are three ways out and all of them work, because the one he reaches
 * for is whichever he happens to reach for:
 *
 *   1. Tap anything that is not a form control.
 *   2. Drag to scroll — the gesture itself ends typing, which is the native
 *      iOS behaviour (`keyboardDismissMode = .onDrag`) and what makes "if I'm
 *      scrolling, I'm scrolling" literally true.
 *   3. A visible Done, which callers render (see KeyboardDoneBar).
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

    const publish = () => {
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      // Sub-pixel noise while scrolling would thrash layout; round, and treat
      // anything tiny as closed.
      document.documentElement.style.setProperty("--kb", `${inset > 24 ? Math.round(inset) : 0}px`);
      document.documentElement.classList.toggle("kb-open", inset > 24);
    };

    publish();
    vv.addEventListener("resize", publish);
    vv.addEventListener("scroll", publish);
    return () => {
      vv.removeEventListener("resize", publish);
      vv.removeEventListener("scroll", publish);
      document.documentElement.style.removeProperty("--kb");
      document.documentElement.classList.remove("kb-open");
    };
  }, []);
}
