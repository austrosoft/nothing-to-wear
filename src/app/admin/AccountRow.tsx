"use client";

import { useState } from "react";
import { ShortText } from "@/components/LongText";

/**
 * One account, and the two things that can be fixed about it.
 *
 * A row rather than a form per account on screen at once: six accounts of
 * open forms is a wall, and the common visit is reading an address rather
 * than changing one. The controls appear when the row is opened.
 *
 * `ShortText`-style full-screen editing is deliberately NOT used here. That
 * rule exists for the garment forms, where a keyboard over a form of chips was
 * the reported bug; this is one field at a time under its own button, on a
 * screen only the owner ever sees.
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
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [nextEmail, setNextEmail] = useState(email ?? "");
  const [nextPassword, setNextPassword] = useState("");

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
      setSaid(
        payload.ok
          ? done
          : (payload.error ?? `That did not work (${response.status})`),
      );
      if (payload.ok) setNextPassword("");
    } catch {
      setSaid("That did not work.");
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

          {said && <p className="text-[13px] leading-relaxed">{said}</p>}
        </div>
      )}
    </div>
  );
}
