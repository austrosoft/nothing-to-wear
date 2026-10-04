"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ShortText } from "@/components/LongText";

/**
 * One account, and the two things that can be fixed about it.
 *
 * A row rather than a form per account on screen at once: six accounts of
 * open forms is a wall, and the common visit is reading an address rather
 * than changing one. The controls appear when the row is opened.
 *
 * `ShortText` for both fields, which opens the app's full-screen text layer —
 * the same rule every other form follows. The password is shown rather than
 * masked on purpose: he is setting it FOR somebody and then has to tell them
 * what it is, and a masked field he cannot read back is how a typo becomes a
 * second lockout.
 */
export function AccountRow({
  id,
  name,
  email,
  createdAt,
  items,
  sessions,
}: {
  id: string;
  name: string;
  email: string | null;
  createdAt: number;
  items: number;
  sessions: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [nextEmail, setNextEmail] = useState(email ?? "");
  const [nextPassword, setNextPassword] = useState("");
  /*
   * The reset link lives ONLY in this state (reset-01). The server keeps a
   * hash, so a reload cannot show it again — which is the point: a link on
   * screen is a key, and it should be on screen once.
   */
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function makeLink() {
    setBusy(true);
    setSaid(null);
    setLink(null);
    setCopied(false);
    try {
      const response = await fetch("/api/admin/reset-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: id }),
      });
      const payload = await response.json();
      if (payload.ok) setLink(payload.data.link);
      else setSaid({ ok: false, text: payload.error ?? `That did not work (${response.status})` });
    } catch {
      setSaid({ ok: false, text: "That did not work." });
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // No clipboard (http on a LAN): the link is selectable text, so say so.
      setSaid({ ok: false, text: "Copy is blocked here — press and hold the link to copy it." });
    }
  }

  async function send(path: string, body: unknown, done: string) {
    setBusy(true);
    setSaid(null);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: id, ...(body as object) }),
      });
      const payload = await response.json();
      setSaid({
        ok: payload.ok === true,
        text: payload.ok
          ? done
          : (payload.error ?? `That did not work (${response.status})`),
      });
      if (payload.ok) {
        setNextPassword("");
        /*
         * THE ROW IS RENDERED BY THE SERVER AND NOTHING REFRESHED IT.
         *
         * This was the bug: the address in the header comes from a prop, so a
         * change that landed in the database perfectly left the screen showing
         * the OLD address — reported as "I keep typing it but nothing
         * updates". Worse than a silent failure, because the app was saying
         * the change had not happened when it had.
         *
         * The button's own disabled test compares against that same stale
         * prop, so it stayed enabled too, inviting another go at a change that
         * was already made.
         *
         * Every test passed: the API test asserted the database row, and the
         * browser test called `fetch` directly rather than tapping the button,
         * so nothing ever looked at what the screen said afterwards.
         */
        router.refresh();
      }
    } catch {
      setSaid({ ok: false, text: "That did not work." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="block w-full text-left active:opacity-70"
      >
        <p className="text-[15px] font-medium">{name}</p>
        {/*
          The ADDRESS IS THE POINT OF THIS SCREEN, so it is never truncated
          and it wraps. A mistyped address recognised only in full is exactly
          tonight's bug, and "domin…@example.com" would hide the character
          that is wrong.
        */}
        <p className="mt-0.5 break-all text-[13px] text-muted">
          {email ?? "no address — cannot sign in"}
        </p>
        {/*
          THE ID IS NOT UPPERCASED, and that is not a style choice. Account
          ids are case-sensitive and `CLOTHER_RESET_ACCOUNT` matches one
          exactly — so a label class that rendered `AbCdEfGhIjKl` as
          `ABCDEFGHIJKL` hands him a string that silently matches nothing, and
          the break-glass then reports "does not match any account" about an
          id he copied off this very screen. Caught by looking at the
          rendered page; no assertion would have noticed.
        */}
        <p className="mt-1 text-[11px] tracking-wide text-muted">
          <span className="font-mono">{id}</span>
          <span className="uppercase">
            {" "}
            · {items} {items === 1 ? "piece" : "pieces"} ·{" "}
            {sessions ? `${sessions} signed in` : "not signed in"} ·{" "}
            {new Date(createdAt * 1000).toLocaleDateString(undefined, {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          </span>
        </p>
      </button>

      {open && (
        <div className="mt-3 space-y-3 border-t border-edge pt-3">
          {/*
            FIRST, because it is the easy path: one tap, copy, send it to
            them. Tinted, never solid — it is not this page's next tap.
          */}
          {link ? (
            <div className="rounded-xl border border-accent/40 bg-accent/10 p-3" data-testid="reset-link">
              <p className="break-all font-mono text-[12px] leading-relaxed text-ink select-all">{link}</p>
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="text-[12px] text-muted">Works once, for 1 hour.</p>
                <button
                  type="button"
                  onClick={copyLink}
                  className="tap rounded-full border border-accent px-4 text-[14px] font-medium text-accent active:opacity-60"
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn-base w-full border border-accent/40 bg-accent/10 text-accent"
              disabled={busy}
              onClick={makeLink}
            >
              Make reset link
            </button>
          )}

          <ShortText
            id={`email-${id}`}
            label="Email"
            value={nextEmail}
            placeholder="name@example.com"
            onChange={setNextEmail}
          />
          <button
            className="btn-block"
            disabled={
              busy || !nextEmail.trim() || nextEmail.trim() === (email ?? "")
            }
            onClick={() =>
              send(
                "/api/admin/email",
                { email: nextEmail.trim() },
                "Address changed.",
              )
            }
          >
            Change address
          </button>

          <ShortText
            id={`password-${id}`}
            label="New password"
            hint="signs them out everywhere"
            value={nextPassword}
            placeholder="at least 8 characters"
            onChange={setNextPassword}
          />
          <button
            className="btn-block"
            disabled={busy || nextPassword.trim().length < 8}
            onClick={() =>
              send(
                "/api/admin/password",
                { password: nextPassword.trim() },
                "Password set.",
              )
            }
          >
            Set password
          </button>

          {/*
            Says which it was. One neutral sentence made a refusal — "another
            account already uses that address" — look exactly like a success,
            at the bottom of a panel below two buttons.
          */}
          {said && (
            <p
              className={`text-[13px] leading-relaxed ${
                said.ok ? "text-accent" : "text-[var(--attention)]"
              }`}
            >
              {said.ok ? "✓ " : ""}
              {said.text}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
