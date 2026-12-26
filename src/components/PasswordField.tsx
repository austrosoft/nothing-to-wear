"use client";

import { useState } from "react";

/**
 * The sign-in password, with a way to see it. On a phone a typo in a row of
 * dots can only be fixed by typing the whole thing again.
 *
 * Still a plain input inside a plain form: without JavaScript the button does
 * nothing and signing in works as it always has.
 */
export default function PasswordField() {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input
        id="password"
        name="password"
        type={shown ? "text" : "password"}
        className="field pr-20"
        // The browser and the password manager both need this to offer to fill
        // and to save. Without it, signing in on a phone is typing.
        autoComplete="current-password"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        required
      />
      <button
        type="button"
        aria-label={shown ? "Hide password" : "Show password"}
        aria-pressed={shown}
        aria-controls="password"
        onClick={() => setShown((v) => !v)}
        className="tap absolute inset-y-0 right-0 px-4 text-[14px] font-semibold text-accent active:opacity-60"
      >
        {shown ? "Hide" : "Show"}
      </button>
    </div>
  );
}
