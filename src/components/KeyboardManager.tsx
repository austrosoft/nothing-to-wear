"use client";

import { useEffect, useState } from "react";
import { useDismissKeyboard, useKeyboardInset } from "@/lib/keyboard";
import { log } from "@/lib/debug";

/**
 * Mounted once, app-wide, so every text field in the app behaves the same way.
 *
 * Per-screen keyboard handling is how you end up with one field you can escape
 * and another you cannot — and the user's complaint was precisely that he had
 * to guess. Guessing is what happens when behaviour varies by screen.
 *
 * Renders nothing. It installs the dismiss gestures and publishes --kb.
 */
export default function KeyboardManager() {
  useDismissKeyboard();
  useKeyboardInset();

  // Whether a text field currently has focus. focusin/focusout rather than
  // polling, and they bubble, so this catches every field in the app including
  // ones rendered later inside a sheet.
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const editable = (el: EventTarget | null) =>
      el instanceof HTMLElement &&
      (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable) &&
      (el as HTMLInputElement).type !== "file";

    const settle = (el: EventTarget | null) => setTyping(editable(el));

    const onIn = (e: FocusEvent) => settle(e.target);
    // A short delay: moving between two fields fires focusout then focusin, and
    // without it the bar flickers away and back on every tab.
    let timer: ReturnType<typeof setTimeout>;
    const onOut = () => {
      clearTimeout(timer);
      timer = setTimeout(() => settle(document.activeElement), 60);
    };

    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
    };
  }, []);

  /*
   * Drive the "keyboard is up" class off FOCUS, not off the measured inset.
   *
   * useKeyboardInset sets it when visualViewport reports the keyboard
   * overlapping — but when `interactive-widget=resizes-content` is honoured the
   * layout viewport shrinks instead, the reported inset is ~0, and the class
   * never fires. The tab bar then stays put and this Done pill is drawn on top
   * of it, hiding the Outfits tab completely: an exit that covers a
   * destination. Focus is true in both modes.
   */
  useEffect(() => {
    document.documentElement.classList.toggle("typing", typing);
    if (!typing) return () => document.documentElement.classList.remove("typing");
    /*
     * WHILE TYPING, KEEP ASKING WHETHER IT IS STILL TRUE. A focused field that
     * is REMOVED from the page — the text layer unmounting on Back — fires no
     * focusout in iOS WebKit, so `.typing` stayed set and the tab bar stayed
     * invisible on the screen she went back to (30 Sep: photo, typed a name,
     * Back, no bottom bar; not reproducible on demand because it depends on
     * whether the input still had focus at the moment the layer closed).
     * Re-reading document.activeElement costs nothing and ends it within a
     * beat; popstate and pointerdown catch the common exits at once.
     */
    const check = () => {
      const el = document.activeElement;
      const still =
        el instanceof HTMLElement &&
        el.isConnected &&
        (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable) &&
        (el as HTMLInputElement).type !== "file";
      if (!still) {
        // Only reached when focusout never came: the bug this exists for. So it
        // is logged, with where it happened, and a screen bug has a timestamp.
        log("tabbar.restored", { path: location.pathname, active: el?.tagName ?? null });
        setTyping(false);
      }
    };
    const poll = setInterval(check, 400);
    window.addEventListener("popstate", check);
    document.addEventListener("pointerdown", check, true);
    return () => {
      clearInterval(poll);
      window.removeEventListener("popstate", check);
      document.removeEventListener("pointerdown", check, true);
      document.documentElement.classList.remove("typing");
    };
  }, [typing]);

  /*
   * NO DONE PILL. IT IS GONE, AND THE POSITIONING IS WHY.
   *
   * It was a `fixed` element at `bottom: var(--kb)`, and on Chrome for iOS
   * `position: fixed` resolves against the LAYOUT viewport, which does not
   * shrink when the keyboard opens — only the visual viewport does. So a
   * perfectly CORRECT --kb of 340px on a 640px layout viewport put it 300px
   * from the top: floating beside the header, which is exactly where he
   * screenshotted it. Twice. The clamp in useKeyboardInset cannot catch that,
   * because 340 of 640 is an entirely plausible keyboard; the number was right
   * and the technique was wrong.
   *
   * It could be re-anchored to `visualViewport` with a transform on every
   * scroll and resize. It is not worth it. The pill existed as the third way
   * out of a keyboard, and the app it was built for has changed underneath it:
   * every prose and text field now opens on a full screen with a labelled
   * "Back", the stylist's composer has "Dress me" under it, and a search field
   * shows its results as you type. The two gestures below still work
   * everywhere. What is left for a floating green button to do is nothing, and
   * he said so: "I don't know why we have a done button there. It doesn't seem
   * to really do anything and it just floats."
   *
   * useDismissKeyboard and useKeyboardInset stay. Tap-outside and drag-to-
   * dismiss are the exits, and --kb is still read by StickyAction.
   */
  return null;
}
