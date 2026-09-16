"use client";

import { useEffect, useState } from "react";
import { useDismissKeyboard, useKeyboardInset } from "@/lib/keyboard";

/**
 * Mounted once, app-wide, so every text field in Clother behaves the same way.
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

    const onIn = (e: FocusEvent) => setTyping(editable(e.target));
    // A short delay: moving between two fields fires focusout then focusin, and
    // without it the bar flickers away and back on every tab.
    let timer: ReturnType<typeof setTimeout>;
    const onOut = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setTyping(editable(document.activeElement)), 60);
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
    return () => document.documentElement.classList.remove("typing");
  }, [typing]);

  if (!typing) return null;

  /*
   * The third exit: a Done that is simply there.
   *
   * Tap-outside and drag-to-dismiss both work, but both have to be discovered,
   * and the complaint was about having to guess. This does not need
   * discovering. It sits directly on top of the keyboard via --kb, which is why
   * that custom property exists.
   *
   * onMouseDown rather than onClick: the blur fires first otherwise, the bar
   * unmounts, and the click never lands on anything.
   */
  return (
    <div
      className="fixed inset-x-0 z-50 flex justify-end px-3 pb-2"
      style={{ bottom: "var(--kb, 0px)" }}
    >
      <button
        type="button"
        onMouseDown={(e) => {
          e.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
        }}
        onTouchStart={(e) => {
          e.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
        }}
        className="tap rounded-full bg-accent px-4 text-[14px] font-medium text-accent-ink shadow-lg active:opacity-70"
      >
        Done
      </button>
    </div>
  );
}
