"use client";

import { useState } from "react";
import LongText, { ShortText } from "@/components/LongText";
import {
  STYLE_FOR,
  STYLE_FOR_LABELS,
  type Dislike,
  type StyleFor,
} from "@/lib/profile-fields";

/**
 * Who the stylist is dressing, what to lean towards, and what it must never do.
 *
 * THE THREE ARE NOT THREE OF THE SAME THING, and the screen has to say so as
 * clearly as the prompt does. "About me" is a steer — taste, honoured where
 * the closet allows. The list below it is constraints: "about me is more of a
 * suggestion, where things I don't like, the model should take into deep
 * consideration." If this screen let them read as one settings blob, nobody
 * would know which box to write "green and blue never together" in.
 *
 * A client component, so the two text fields can be `LongText`/`ShortText` —
 * the app's rule is that all text is typed on a screen of its own, and these
 * are no exception.
 */
export default function StyleProfileCard({
  initialStyleFor,
  initialAboutMe,
  initialDislikes,
}: {
  initialStyleFor: StyleFor | null;
  initialAboutMe: string;
  initialDislikes: Dislike[];
}) {
  const [styleFor, setStyleFor] = useState(initialStyleFor);
  const [aboutMe, setAboutMe] = useState(initialAboutMe);
  const [dislikes, setDislikes] = useState(initialDislikes);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function send(url: string, method: string, body: unknown) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json();
      if (!payload.ok)
        throw new Error(
          payload.error ?? `Could not save that (${response.status})`,
        );
      setDislikes(payload.data.dislikes);
      setSaved(true);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save that.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function chooseStyleFor(value: StyleFor) {
    const previous = styleFor;
    setStyleFor(value);
    if (!(await send("/api/profile", "PATCH", { styleFor: value })))
      setStyleFor(previous);
  }

  return (
    <section className="card mt-4 p-3.5">
      <p className="label mb-0">Who I am dressing</p>

      {/*
        No "prefer not to say". Menswear and womenswear are different design
        vocabularies — proportion, silhouette, what reads formal — and a
        stylist that hedges between them gives worse advice to everyone. The
        field has no useful behaviour without an answer.

        Saved on tap rather than behind a Save: it is one of two values and
        there is nothing to review.
      */}
      <div className="mt-2 flex gap-2">
        {STYLE_FOR.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={styleFor === value}
            disabled={busy}
            onClick={() => void chooseStyleFor(value)}
            className={`tap min-h-11 flex-1 rounded-xl border text-[14px] font-medium active:opacity-70 ${
              styleFor === value
                ? "border-accent bg-accent text-accent-ink"
                : "border-edge bg-sunk text-muted"
            }`}
          >
            {STYLE_FOR_LABELS[value]}
          </button>
        ))}
      </div>
      {!styleFor && (
        // Only the accounts that predate this field land here. Saying so beats
        // a silent null: the stylist is guessing nothing, it simply has not
        // been told, and that shows up as blander answers rather than an error.
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          The stylist has not been told yet, so it is not styling to either.
        </p>
      )}

      <div className="mt-4 space-y-2">
        <LongText
          id="about-me"
          label="About me"
          hint="a steer"
          value={aboutMe}
          placeholder="e.g. I like preppy things, nothing fussy"
          onChange={(next) => {
            setAboutMe(next);
            void send("/api/profile", "PATCH", { aboutMe: next || null });
          }}
        />
        <p className="text-[12px] leading-relaxed text-muted">
          Taste, not rules. The stylist leans this way where your closet allows
          it.
        </p>
      </div>

      {/*
        CONSTRAINTS, and the wording here has to earn that. One per row rather
        than a paragraph, because they are added one at a time and read one at
        a time — and because a list is what reaches the model under "Never do
        these. These are not preferences."
      */}
      <div className="mt-4 space-y-2">
        <ShortText
          id="dislike"
          label="Never do this"
          hint="one at a time"
          value={draft}
          placeholder="e.g. green and blue together"
          onChange={setDraft}
        />
        <button
          className="btn-ghost w-full"
          disabled={busy || !draft.trim()}
          onClick={async () => {
            if (await send("/api/dislikes", "POST", { text: draft }))
              setDraft("");
          }}
        >
          Add it
        </button>
        {/*
          BEST EFFORT, NOT A GUARANTEE, and that is his call: "we should put
          something there that's like, AI will try its best to follow it. We
          shouldn't like guarantee it's not going to happen... but sometimes it
          can get creative."

          The PROMPT still says "these are not preferences" in the firmest
          language it has — that is the instruction. This is the expectation,
          and they are allowed to differ: a rule presented to a person as a
          guarantee turns every miss into a bug report, and nobody was going to
          be delighted by a promise we cannot keep. "Sometimes it gets
          creative" is a kinder frame than "may be ignored" for the same fact.
        */}
        <p className="text-[12px] leading-relaxed text-muted">
          Rules about combinations — &ldquo;no blazer with black jeans&rdquo;.
          The stylist will do its best to follow these, but sometimes it gets
          creative. If you just dislike a garment, delete it from your closet
          instead.
        </p>
      </div>

      {dislikes.length > 0 && (
        <ul className="mt-3 space-y-2">
          {dislikes.map((dislike) => (
            <li
              key={dislike.id}
              className="flex items-center gap-2 rounded-xl border border-edge bg-sunk px-3 py-1.5"
            >
              <span className="min-w-0 flex-1 text-[13px] leading-snug">
                {dislike.text}
              </span>
              <button
                type="button"
                aria-label={`Remove "${dislike.text}"`}
                disabled={busy}
                onClick={() =>
                  void send("/api/dislikes", "DELETE", { id: dislike.id })
                }
                className="tap -mr-2 shrink-0 px-2 text-[13px] font-medium text-muted active:opacity-60"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {error && <p className="mt-2 text-[13px] text-danger">{error}</p>}
      {!error && saved && <p className="mt-2 text-[12px] text-muted">Saved.</p>}
    </section>
  );
}
