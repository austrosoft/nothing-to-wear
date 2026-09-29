"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Sheet from "@/components/Sheet";
import { ShortText } from "@/components/LongText";
import Thinking, { LONG_STAGES } from "@/components/Thinking";
import WearFor from "@/components/WearFor";
import { imageUrl } from "@/lib/images/url";
import { newStylistSessionId, type StylistSession } from "@/lib/stylist-events-shared";
import { WEAR_TYPE_LABELS, wearGapTitle, type OutfitSlot } from "@/lib/taxonomy";
import {
  levelLabel,
  NUDGE_LABELS,
  REASONS,
  REASON_LABELS,
  WEAR_CHOICE_LABELS,
  lookSignature,
  type AlphaAnswer,
  type AlphaBoot,
  type AlphaLook,
  type AlphaPiece,
  type MemoryEntry,
  type NudgeId,
  type ReasonId,
  type WearChoice,
} from "@/lib/ai/stylist-alpha-types";

/**
 * The alpha stylist — the sketch's screens 1–8.
 *
 *   ask → spread (three looks) → board (one look, rounds 2+) → make it yours → saved
 *
 * Everything she says lives in `memory` and is sent with EVERY round, not just
 * the next; the server enforces the hard parts (keep, not this, no colour, no
 * category, the wear filter) in code. Nothing here is persisted except a saved
 * look: "no" lasts this session only.
 *
 * Any failed request hands control back to the host, which shows classic with
 * one line — the alpha never draws its own error screen.
 */

type Stage = "ask" | "spread" | "board" | "saved";

const FEELINGS = ["Cute", "Sharp", "Cosy", "Interesting", "Off-duty", "Formal, not stuffy"];
const TODAY = ["Walking a lot", "Cold out", "Warm out", "Rain"];

class AlphaError extends Error {}

/**
 * A picked chip is an OUTLINE, never the action's solid fill. With both in
 * mint, "Cute" and "Show me three" read as the same kind of thing (alpha-03
 * v2). Local rather than a change to `.chip-on`, which the closet filters use.
 */
const PICKED_CHIP =
  "border-accent text-accent bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]";

/** Called from handlers only; module-level so the purity lint sees no render call. */
const now = () => Date.now();

/** Where the thing she is waiting for, or looking at, now lives. */
const toTop = () => {
  if (typeof window !== "undefined") window.scrollTo({ top: 0 });
};

export default function AlphaStylist({
  aiConfigured,
  boot,
  onFail,
}: {
  aiConfigured: boolean;
  boot: AlphaBoot;
  onFail: (why: string) => void;
}) {
  const [stage, setStage] = useState<Stage>("ask");
  const [feeling, setFeeling] = useState("");
  const [today, setToday] = useState<string[]>([]);
  const [wear, setWear] = useState<WearChoice>("any");
  const [memory, setMemory] = useState<MemoryEntry[]>([]);
  const [busy, setBusy] = useState<"spread" | "further" | "round" | "save" | null>(null);
  const [spread, setSpread] = useState<AlphaLook[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [look, setLook] = useState<AlphaLook | null>(null);
  /** Pieces SHE put in on "Make it yours" — the rest of the saved look is ours. */
  const [yours, setYours] = useState<string[]>([]);
  const [round, setRound] = useState(0);
  const [shortfall, setShortfall] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"none" | "cold" | "new" | "adjust" | "change" | "which" | { piece: AlphaPiece }>("none");
  /** alpha-06: two board layouts to compare, chosen by a DEV-ONLY ?board= flag. */
  const board = boot.board ?? "b";
  /** Swap mode: the badges pulse once and the hint says what a tap does. */
  const [swapMode, setSwapMode] = useState(0);
  const [saved, setSaved] = useState<{ id: string; seconds: number } | null>(null);
  const [lastMs, setLastMs] = useState<{ spread: number; round: number }>({
    spread: boot.spreadSeconds,
    round: boot.roundSeconds,
  });
  const shown = useRef<string[]>([]);
  /* Explored from THIS spread already? Coming back to the three and exploring
     again is no model call, so it is not another round on /admin. */
  const explored = useRef(false);
  const started = useRef(0);
  const [wearGaps, setWearGaps] = useState<OutfitSlot[]>([]);

  /*
   * MEASUREMENT, in Builder 2's stylist_events, tagged "alpha": one session
   * per brief, from the first spread to a save or leaving. Counts and times
   * only — the same contract classic keeps.
   */
  const sessionId = useRef<string | null>(null);
  const savedOnce = useRef(false);
  const sess = (roundNo: number): StylistSession | undefined =>
    sessionId.current
      ? { id: sessionId.current, round: roundNo, ms: now() - started.current, version: "alpha" }
      : undefined;
  const roundRef = useRef(0);
  const abandon = () => {
    const current = sess(roundRef.current);
    // Always ends the session — a saved one too, or the next brief would
    // reuse its id and never be counted.
    sessionId.current = null;
    if (!current || savedOnce.current) return;
    const body = JSON.stringify({ event: "session.abandon", session: current });
    try {
      if (!navigator.sendBeacon?.("/api/style/event", body)) {
        void fetch("/api/style/event", { method: "POST", body, keepalive: true });
      }
    } catch {
      // Measurement only: never in her way.
    }
    sessionId.current = null;
  };
  const abandonRef = useRef(abandon);
  useEffect(() => {
    roundRef.current = round;
    abandonRef.current = abandon;
  });
  useEffect(() => {
    const onHide = () => abandonRef.current();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      abandonRef.current();
    };
  }, []);

  const request = [feeling.trim(), ...today].filter(Boolean).join(". ");

  async function call<T>(body: Record<string, unknown>): Promise<T> {
    const response = await fetch("/api/stylist-alpha", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => null);
    if (!payload?.ok) throw new AlphaError(`status ${response.status}`);
    return payload.data as T;
  }

  function fail(err: unknown) {
    onFail(err instanceof AlphaError ? err.message : "exception");
  }

  function remember(entries: MemoryEntry[]) {
    setMemory((current) => {
      // A later tap about the same piece replaces the earlier one: keep then
      // "not this" means not this.
      const key = (m: MemoryEntry) => `${m.kind === "keep" || m.kind === "reject" ? "piece" : m.kind}:${m.value}`;
      const incoming = new Set(entries.map(key));
      return [...current.filter((m) => !incoming.has(key(m))), ...entries];
    });
  }

  async function askSpread(further: boolean, mem: MemoryEntry[] = memory, move?: "new") {
    if (!request.trim() || busy) return;
    if (!started.current) started.current = now();
    if (!sessionId.current) {
      sessionId.current = newStylistSessionId();
      savedOnce.current = false;
    }
    setBusy(further ? "further" : "spread");
    setNotice(null);
    toTop();
    try {
      const answer = await call<AlphaAnswer>({
        action: "spread",
        request,
        wear,
        memory: mem,
        shown: shown.current,
        further,
        move,
        session: sess(round + 1),
      });
      setWearGaps(answer.wearGaps ?? []);
      if (answer.estimates) setLastMs(answer.estimates);
      shown.current = [...shown.current, ...answer.looks.map((l) => lookSignature(l.pieces))];
      setShortfall(answer.shortfall);
      if (!answer.looks.length) {
        setNotice(
          answer.exhausted
            ? "That is every new combination for this. Change what you asked for, or take something out of “So far”."
            : "Nothing in your closet fits everything you’ve said. Take something out of “So far” and try again.",
        );
      }
      setSpread(answer.looks);
      setPicked(null);
      explored.current = false;
      setRound((r) => r + 1);
      setStage("spread");
      toTop();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  async function nextRound(mem: MemoryEntry[] = memory) {
    if (!look || busy) return;
    setBusy("round");
    setNotice(null);
    toTop();
    const rejected = new Set(mem.filter((m) => m.kind === "reject").map((m) => m.value));
    try {
      const answer = await call<AlphaAnswer>({
        action: "round",
        request,
        wear,
        memory: mem,
        shown: shown.current,
        base: look.pieces.map((p) => p.itemId).filter((id) => !rejected.has(id)),
        // alpha-04: the server keeps all but two of these, or asks again.
        anchor: look.pieces.map((p) => p.itemId),
        move: "adjust",
        session: sess(round + 1),
      });
      setWearGaps(answer.wearGaps ?? []);
      if (answer.estimates) setLastMs(answer.estimates);
      setShortfall(answer.shortfall);
      const next = answer.looks[0];
      if (next) {
        shown.current = [...shown.current, lookSignature(next.pieces)];
        setLook({ ...next, level: look.level });
        setRound((r) => r + 1);
        toTop();
      } else {
        setNotice(
          answer.exhausted
            ? "That is every close variation of this look. Love this one, or try Something new."
            : "Nothing close to this look fits everything you’ve said. Take something out of “So far”, or try Something new.",
        );
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!look || busy) return;
    setBusy("save");
    const seconds = Math.round((now() - started.current) / 1000);
    try {
      const outfit = await call<{ id: string }>({
        action: "save",
        name: look.name,
        request,
        rationale: look.why,
        pieces: look.pieces.map((p) => ({ itemId: p.itemId, slot: p.slot, styleNote: p.styleNote ?? null })),
        ours: look.pieces.filter((p) => !yours.includes(p.itemId)).length,
        rounds: Math.max(1, round),
        seconds,
        session: sess(Math.max(1, round)),
      });
      savedOnce.current = true;
      setSaved({ id: outfit.id, seconds });
      setStage("saved");
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  function startOver() {
    abandon();
    setWearGaps([]);
    setStage("ask");
    setMemory([]);
    setSpread([]);
    setLook(null);
    setYours([]);
    setRound(0);
    setShortfall(null);
    setNotice(null);
    setSaved(null);
    shown.current = [];
    started.current = 0;
  }

  if (!aiConfigured) {
    return (
      <p className="card px-3.5 py-3 text-[13px] leading-relaxed text-muted">
        The stylist needs an API key. Switch the new stylist off to see the usual setup note.
      </p>
    );
  }

  /*
   * THE WAIT REPLACES WHAT IT IS ABOUT TO REPLACE, at the top (alpha-03).
   *
   * Dominik: "You click and then nothing happens... Why are there two
   * buttons?" A "Picking three…" button with a static card under it, near the
   * bottom of a form that stayed up, read as a tap that missed. Now the form
   * (or the looks, or the board) goes, and the one thing on screen is the
   * wait: her request, a live seconds counter and captions that advance —
   * the same component classic uses, so the two stylists feel the same.
   */
  const waiting =
    busy === "spread" || busy === "further" || busy === "round" ? (
      <Thinking
        stages={LONG_STAGES}
        blurb={
          busy === "spread"
            ? `Three looks, from safe to a real risk. Usually about ${lastMs.spread} seconds.`
            : busy === "further"
              ? `Three new looks, further from the last ones. Usually about ${lastMs.spread} seconds.`
              : `Changing what you asked and keeping the rest. Usually about ${lastMs.round} seconds.`
        }
      />
    ) : null;

  /* ---------------------------- 1 · the feeling ---------------------------- */
  if (stage === "ask" && waiting) {
    return (
      <div data-testid="alpha-waiting">
        <p className="label mb-0">Dressing you for</p>
        <p className="mt-1 text-[17px] font-semibold leading-snug">{request}</p>
        {waiting}
      </div>
    );
  }
  if (stage === "ask") {
    return (
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void askSpread(false);
        }}
      >
        <div>
          <label className="label" htmlFor="alpha-feeling">
            How do you want to feel?
          </label>
          <textarea
            id="alpha-feeling"
            rows={2}
            className="field resize-none text-[16px] leading-snug"
            placeholder="cute but not trying too hard"
            value={feeling}
            enterKeyHint="go"
            onChange={(e) => setFeeling(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void askSpread(false);
              }
            }}
            disabled={Boolean(busy)}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {FEELINGS.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={feeling === f}
                className={`chip active:opacity-70 ${feeling === f ? PICKED_CHIP : ""}`}
                onClick={() => setFeeling(feeling === f ? "" : f)}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="label">Today</p>
          <div className="flex flex-wrap gap-2">
            {TODAY.map((t) => {
              const on = today.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  className={`chip active:opacity-70 ${on ? PICKED_CHIP : ""}`}
                  onClick={() => setToday(on ? today.filter((x) => x !== t) : [...today, t])}
                >
                  {t}
                </button>
              );
            })}
          </div>
        </div>

        {/*
          The hard filter (stylist-05's rule, imported), and the same control as
          classic (wear-02/03): always shown, an option greyed until she has
          tagged something for it. It is CONFIGURATION, so it sits with the
          other choices above the divider, never beside the action.
        */}
        <WearFor value={wear} onChange={setWear} counts={boot.wearCounts} />

        {/*
          THE ACTION, divided off from the choices (alpha-03 v2). Dominik: "it
          just looks like another selector. There should be a clear dividing
          line... a call to action." A 24px gap and a hairline, full width,
          52px, 17px semibold — and the only solid accent on the screen, since
          a picked chip is an outline now.

          Not sticky: the whole ask fits above the tab bar at 430x932, so a
          sticky bar would only detach the button from what it acts on.
        */}
        <div className="mt-4 border-t border-edge pt-6">
          <button
            className="btn-block min-h-[52px] text-[17px] font-semibold"
            type="submit"
            data-testid="alpha-show-three"
            disabled={Boolean(busy) || !request.trim()}
          >
            Show me three
            <span className="text-[13px] font-normal opacity-70">· ~{lastMs.spread}s</span>
          </button>
        </div>
      </form>
    );
  }

  const top = (
    <TopRow
      title={feeling.trim() || today.join(", ")}
      round={round}
      onStartOver={startOver}
    />
  );
  const memoryRow = (
    <MemoryRow
      wear={wear}
      memory={memory}
      onForget={(m) => setMemory(memory.filter((x) => x !== m))}
    />
  );

  /* ---------------------------- 2 · the spread ---------------------------- */
  if (stage === "spread") {
    return (
      <div className="space-y-2.5">
        {top}
        {waiting ? <div data-testid="alpha-waiting">{waiting}</div> : (
          <>
        {memoryRow}
        {shortfall && <Shortfall text={shortfall} />}
        {notice && <Notice text={notice} />}
        {wear !== "any" && wearGaps.length > 0 && <WearGaps wear={wear} gaps={wearGaps} />}
        {spread.length > 0 && (
          <p className="text-[14px] font-medium" data-testid="alpha-spread-hint">
            Tap the one closest to what you want.
          </p>
        )}
        {spread.map((l, i) => (
            <button
              key={lookSignature(l.pieces)}
              type="button"
              data-testid="alpha-spread-look"
              aria-pressed={picked === i}
              onClick={() => setPicked(i)}
              className={`card block w-full space-y-1.5 p-2 text-left active:opacity-80 ${
                picked === i ? "border-accent ring-1 ring-accent" : ""
              }`}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {l.level && <LevelTag look={l} />}
                {l.newPairing && <NewPairing />}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {l.pieces.slice(0, 4).map((p) => (
                  <Tile key={p.itemId} piece={p} />
                ))}
              </div>
              <p className="text-[14px] font-semibold leading-tight">{l.name}</p>
              <p className="text-[12px] leading-snug text-muted">{l.why}</p>
            </button>
          ))}
        {/*
          The go button is HIDDEN until a look is picked, not shown disabled.
          A greyed button under three unpicked looks is the "I think I have to
          click something, I have no idea" screen: it looks broken. The line
          above the looks says what to do, and the button arrives, primary,
          the moment she has done it.
        */}
        <div className="flex gap-2">
          {picked !== null && spread[picked] && (
            <button
              type="button"
              className="btn-primary flex-1"
              data-testid="alpha-go"
              onClick={() => {
                setLook(spread[picked]);
                if (!explored.current) setRound((r) => r + 1);
                explored.current = true;
                setStage("board");
                toTop();
              }}
            >
              Explore this outfit
            </button>
          )}
          <button type="button" className="btn-ghost flex-1" onClick={() => setSheet("cold")}>
            None of these
          </button>
        </div>
          </>
        )}
        <ColdSheet
          open={sheet === "cold"}
          onClose={() => setSheet("none")}
          onGo={(entries) => {
            setSheet("none");
            const mem = [...memory, ...entries];
            remember(entries);
            void askSpread(true, mem);
          }}
        />
      </div>
    );
  }

  /* ------------------------- 4–6 · the board, rounds 2+ ------------------------- */
  if (stage === "board" && look) {
    const rejected = new Set(memory.filter((m) => m.kind === "reject").map((m) => m.value));
    const kept = new Set(memory.filter((m) => m.kind === "keep").map((m) => m.value));
    const swappedIn = look.pieces.some((p) => yours.includes(p.itemId));
    if (waiting) {
      return (
        <div className="space-y-2.5" data-testid="alpha-waiting">
          {top}
          {waiting}
        </div>
      );
    }
    return (
      <div className="space-y-2.5">
        {top}
        {/*
          WHERE YOU ARE AND WHERE YOU CAME FROM (alpha-04). Dominik: "It
          should always be clear where you're going and where you're coming
          from." The header carries the brief; this line names the look being
          explored, and the way back returns to the same three with the pick
          kept — no model call, nothing lost.
        */}
        <div className="space-y-0.5" data-testid="alpha-exploring">
          <p className="text-[15px] font-semibold leading-snug">
            <span className="font-normal text-muted">Exploring: </span>
            {look.name}
          </p>
          {spread.length > 0 && (
            <button
              type="button"
              data-testid="alpha-back-to-three"
              disabled={Boolean(busy)}
              onClick={() => {
                setSheet("none");
                setStage("spread");
                toTop();
              }}
              className="tap -ml-1 px-1 text-[13px] font-medium text-accent active:opacity-70"
            >
              ← Back to the three
            </button>
          )}
        </div>
        {memoryRow}
        {shortfall && <Shortfall text={shortfall} />}
        {notice && <Notice text={notice} />}
        {wear !== "any" && wearGaps.length > 0 && <WearGaps wear={wear} gaps={wearGaps} />}
        <div className="flex flex-wrap items-center gap-1.5">
          {look.level && <LevelTag look={look} />}
          {look.newPairing && <NewPairing />}
        </div>
        {/* Two across is big enough to judge; past four pieces that pushes Love it
            off the screen, so three across. */}
        <div
          className={`grid gap-2 ${look.pieces.length > 4 ? "grid-cols-3" : "grid-cols-2"}`}
        >
          {look.pieces.map((p) => (
            <button
              key={p.itemId}
              type="button"
              data-testid="alpha-piece"
              disabled={Boolean(busy)}
              onClick={() => setSheet({ piece: p })}
              className="text-left active:opacity-70"
            >
              <Tile
                piece={p}
                big
                kept={kept.has(p.itemId)}
                dropped={rejected.has(p.itemId)}
                mine={yours.includes(p.itemId)}
                swap={swapMode}
              />
            </button>
          ))}
        </div>
        {/* After a swap of hers the sentence describes a look that is no longer
            on screen — dropped rather than left stale (alpha-06). */}
        {!swappedIn && <p className="text-[13px] leading-snug text-muted" data-testid="alpha-why">{look.why}</p>}
        {look.gaveWay && (
          <p className="rounded-lg bg-[color-mix(in_srgb,var(--attention)_22%,transparent)] px-2.5 py-1.5 text-[12px] leading-snug">
            {look.gaveWay}
          </p>
        )}
        <p className={`text-[12px] ${swapMode ? "font-semibold text-ink" : "text-muted"}`} data-testid="alpha-board-hint">
          {swapMode ? "Tap the piece to swap." : "Tap any piece to swap it for something of yours."}
        </p>
        {/*
          THREE INTENTS ON A LOOK (alpha-06). Dominik: "one is keep it, one is I
          want to do something with it, and one is I want something new. And
          when I'm going to do something with it, either I'm going to swap
          something out myself or you're going to find me something." Saving is
          direct — the separate "Make it yours" screen is gone; the board is
          where a look becomes hers. Two layouts are built to compare, behind a
          dev-only flag: A folds "do something with it" into one sheet, B shows
          all four with "something new" as a quiet link.
        */}
        <div className="space-y-2 pt-1" data-testid={`alpha-board-${board}`}>
          <button
            type="button"
            className="btn-primary w-full"
            data-testid="alpha-save"
            disabled={Boolean(busy)}
            onClick={() => void save()}
          >
            {busy === "save" ? "Saving…" : "Save this look"}
          </button>
          {board === "a" ? (
            <div className="grid grid-cols-2 gap-2">
              <div className="text-center">
                <button
                  type="button"
                  className="btn-ghost w-full"
                  data-testid="alpha-change"
                  disabled={Boolean(busy)}
                  onClick={() => setSheet("change")}
                >
                  Change this look
                </button>
                <p className="mt-0.5 text-[11px] text-muted">Swap a piece, or find similar</p>
              </div>
              <div className="text-center">
                <button
                  type="button"
                  className="btn-ghost w-full"
                  data-testid="alpha-new"
                  disabled={Boolean(busy)}
                  onClick={() => setSheet("new")}
                >
                  Something new
                </button>
                <p className="mt-0.5 text-[11px] text-muted">Three looks · ~{lastMs.spread}s</p>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="text-center">
                  <button
                    type="button"
                    className="btn-ghost w-full"
                    data-testid="alpha-swap-mode"
                    disabled={Boolean(busy)}
                    onClick={() => setSheet("which")}
                  >
                    Swap a piece
                  </button>
                  <p className="mt-0.5 text-[11px] text-muted">From your closet, no waiting</p>
                </div>
                <div className="text-center">
                  <button
                    type="button"
                    className="btn-ghost w-full"
                    data-testid="alpha-adjust"
                    disabled={Boolean(busy)}
                    onClick={() => setSheet("adjust")}
                  >
                    More like this · ~{lastMs.round}s
                  </button>
                  <p className="mt-0.5 text-[11px] text-muted">A piece or two changed</p>
                </div>
              </div>
              <button
                type="button"
                className="tap w-full text-center text-[13px] font-medium text-accent active:opacity-70"
                data-testid="alpha-new"
                disabled={Boolean(busy)}
                onClick={() => setSheet("new")}
              >
                Show me three new looks · ~{lastMs.spread}s
              </button>
            </>
          )}
        </div>
        <WhichPieceSheet
          open={sheet === "which"}
          pieces={look.pieces}
          onClose={() => setSheet("none")}
          onPick={(p) => setSheet({ piece: p })}
        />
        <ChangeSheet
          open={sheet === "change"}
          roundSeconds={lastMs.round}
          onClose={() => setSheet("none")}
          onSwap={() => {
            setSheet("none");
            setSwapMode((n) => n + 1);
          }}
          onSimilar={() => setSheet("adjust")}
        />
        <AdjustSheet
          open={sheet === "adjust"}
          title={board === "b" ? "More like this" : "Adjust this look"}
          nudges={look.nudges}
          onClose={() => setSheet("none")}
          onGo={(entries) => {
            setSheet("none");
            // A nudge replaces the same nudge from earlier; a note adds.
            const nudged = new Set(entries.filter((e) => e.kind === "nudge").map((e) => e.value));
            const mem = [...memory.filter((m) => !(m.kind === "nudge" && nudged.has(m.value))), ...entries];
            setMemory(mem);
            void nextRound(mem);
          }}
        />
        <ColdSheet
          open={sheet === "new"}
          onClose={() => setSheet("none")}
          onGo={(entries) => {
            setSheet("none");
            // The look missed as a SET — its pieces stay available in other
            // combinations. That is the difference from "Not this" on a piece.
            const miss: MemoryEntry = { kind: "miss", value: lookSignature(look.pieces), label: `Not: ${look.name.slice(0, 32)}` };
            const mem = [...memory, ...entries, miss];
            setMemory(mem);
            void askSpread(true, mem, "new");
          }}
        />
        {typeof sheet === "object" && (
          <PieceSheet
            piece={sheet.piece}
            wear={wear}
            memory={memory}
            look={look}
            kept={kept.has(sheet.piece.itemId)}
            onClose={() => setSheet("none")}
            onRemember={(entries) => {
              remember(entries);
              setSheet("none");
            }}
            onUnkeep={() => {
              setMemory(memory.filter((m) => !(m.kind === "keep" && m.value === sheet.piece.itemId)));
              setSheet("none");
            }}
            onSwap={(next) => {
              // In place, no model call. Hers from now on: counted on save as
              // not ours, and the why line gives way.
              setLook({ ...look, pieces: look.pieces.map((p) => (p.itemId === sheet.piece.itemId ? next : p)) });
              setYours([...yours.filter((id) => id !== sheet.piece.itemId), next.itemId]);
              setSwapMode(0);
              setSheet("none");
              void call({ action: "swap", session: sess(round) }).catch(() => {});
            }}
            onFail={fail}
          />
        )}
      </div>
    );
  }

  /* ---------------------------- 8 · saved ---------------------------- */
  if (stage === "saved" && look && saved) {
    return <Saved look={look} saved={saved} rounds={Math.max(1, round)} onDone={startOver} />;
  }

  return null;
}

/* ------------------------------------------------------------------ *
 * Pieces of screen
 * ------------------------------------------------------------------ */

function TopRow({ title, round, onStartOver }: { title: string; round: number; onStartOver: () => void }) {
  const dots = Math.max(5, round);
  return (
    <div className="flex min-h-11 items-center gap-2">
      <button type="button" onClick={onStartOver} className="tap -ml-1 px-1 text-[13px] font-medium text-accent active:opacity-70">
        Start over
      </button>
      <p className="min-w-0 flex-1 truncate text-center text-[14px] font-semibold">{title}</p>
      {/* Round dots, no limit: progress, never a warning. */}
      <span className="flex items-center gap-[3px]" aria-label={`Round ${round}`} data-testid="alpha-round">
        {Array.from({ length: dots }, (_, i) => (
          <span key={i} className={`h-1 w-3 rounded-full ${i < round ? "bg-accent" : "bg-edge"}`} />
        ))}
      </span>
    </div>
  );
}

/** Everything she said, on screen, first chip the filter. Tap one to take it back. */
function MemoryRow({
  wear,
  memory,
  onForget,
}: {
  wear: WearChoice;
  memory: MemoryEntry[];
  onForget: (m: MemoryEntry) => void;
}) {
  if (wear === "any" && !memory.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-sunk px-2 py-1.5" data-testid="alpha-memory">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">So far</span>
      {wear !== "any" && <span className="rounded-full bg-ink px-2.5 py-1 text-[12px] font-medium text-canvas">{WEAR_CHOICE_LABELS[wear]}</span>}
      {memory.map((m, i) => (
        <button
          key={`${m.kind}-${m.value}-${i}`}
          type="button"
          onClick={() => onForget(m)}
          aria-label={`Forget: ${m.label}`}
          className={`min-h-8 rounded-full px-2.5 text-[12px] font-medium active:opacity-70 ${
            m.kind === "keep"
              ? "bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-accent"
              : m.kind === "reject" || m.kind === "no_colour" || m.kind === "no_category"
                ? "bg-[color-mix(in_srgb,var(--danger)_14%,transparent)] text-danger"
                : "border border-edge bg-surface text-ink"
          }`}
        >
          {m.label} <span aria-hidden className="text-muted">×</span>
        </button>
      ))}
    </div>
  );
}

/** "Familiar" only when a saved outfit proves it; otherwise the same look is
 *  "Safe" (alpha-05, levelLabel). */
function LevelTag({ look }: { look: AlphaLook }) {
  const level = look.level!;
  const tone =
    level === "familiar"
      ? "text-accent bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]"
      : level === "stretch"
        ? // Ink-mixed so it flips with the theme: --attention-ink is near-black in both, and vanished on dark.
          "text-[color-mix(in_srgb,var(--attention)_45%,var(--ink))] bg-[color-mix(in_srgb,var(--attention)_30%,transparent)]"
        : // Ink-tinted with an edge: bg-sunk alone vanished on a dark card.
          "text-ink bg-[color-mix(in_srgb,var(--ink)_16%,transparent)] ring-1 ring-inset ring-[color-mix(in_srgb,var(--ink)_30%,transparent)]";
  return (
    <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${tone}`}>
      {levelLabel(look)}
    </span>
  );
}

function NewPairing() {
  return (
    <span className="rounded-md bg-attention px-1.5 py-0.5 text-[11px] font-bold text-attention-ink" data-testid="alpha-new-pairing">
      New pairing
    </span>
  );
}

function Tile({
  piece,
  big = false,
  kept = false,
  dropped = false,
  mine = false,
  swap,
}: {
  piece: AlphaPiece;
  big?: boolean;
  kept?: boolean;
  dropped?: boolean;
  mine?: boolean;
  /** On the board: show the ⇄ badge; a new number pulses it once (swap mode). */
  swap?: number;
}) {
  return (
    // The badge sits on this outer box, NOT inside the clipped one: its halo
    // was being cut off at the rounded corner (alpha-06 review).
    <div className="relative">
      <div
        className={`relative aspect-square overflow-hidden rounded-xl bg-sunk ${
          kept ? "ring-2 ring-accent" : ""
        } ${dropped ? "opacity-35" : ""}`}
      >
        {piece.imageId && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(piece.imageId, "card")}
            alt={piece.name}
            loading="lazy"
            decoding="async"
            className="size-full object-contain p-1"
          />
        )}
        {kept && (
          <span className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-accent text-[11px] font-bold text-accent-ink">
            ✓
          </span>
        )}
        {mine && (
          <span className="absolute left-1.5 top-1.5 rounded bg-ink px-1 text-[11px] font-bold text-canvas">yours</span>
        )}
        {big && (
          <span className="absolute inset-x-1.5 bottom-1 truncate text-center text-[11px] text-muted">{piece.name}</span>
        )}
      </div>
      {swap !== undefined && !kept && (
        <span
          key={swap}
          aria-hidden
          data-testid="alpha-swap-badge"
          className={`absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full border border-edge bg-surface text-[13px] text-ink shadow-sm ${
            swap ? "swap-pulse" : ""
          }`}
        >
          ⇄
        </span>
      )}
    </div>
  );
}

function Shortfall({ text }: { text: string }) {
  return (
    <div className="card border-l-4 border-l-attention px-3 py-2">
      <p className="text-[13px] font-semibold">Nothing quite right for that</p>
      <p className="mt-0.5 text-[12px] leading-snug">{text}</p>
    </div>
  );
}

/**
 * THE FILTER LEFT A SLOT EMPTY — said, and linked to the fix (the closet's
 * Select mode), rather than letting the model invent around it. Same wording
 * and link as classic's card.
 */
function WearGaps({ wear, gaps }: { wear: WearChoice; gaps: OutfitSlot[] }) {
  const list = gaps.length === 1 ? gaps[0] : `${gaps.slice(0, -1).join(", ")} or ${gaps.at(-1)}`;
  return (
    <div className="card border-l-4 border-l-attention px-3 py-2.5" data-testid="alpha-wear-gaps">
      <p className="text-[13px] font-semibold leading-snug">
        {wear === "any" ? null : wearGapTitle(wear, list)}
      </p>
      <p className="mt-0.5 text-[12px] leading-snug text-muted">
        {wear === "any" ? null : `Looks for ${WEAR_CHOICE_LABELS[wear].toLowerCase()} use only pieces marked ${WEAR_TYPE_LABELS[wear]} or Anytime.`}
      </p>
      <Link
        href={`/closet?select=1${gaps.length === 1 ? `&category=${gaps[0]}` : ""}`}
        className="tap inline-flex items-center text-[13px] font-medium text-accent"
      >
        Tag some in the closet
      </Link>
    </div>
  );
}

function Notice({ text }: { text: string }) {
  return <p className="card px-3 py-2.5 text-[13px] leading-relaxed">{text}</p>;
}


/* --------------------------- 6 · which piece? (board B) --------------------------- */

/**
 * B's "Swap a piece": name the piece first, then its swaps (alpha-06 review).
 * A pulsing "mode" asked her to find the badge; a list asks one question.
 */
function WhichPieceSheet({
  open,
  pieces,
  onClose,
  onPick,
}: {
  open: boolean;
  pieces: AlphaPiece[];
  onClose: () => void;
  onPick: (piece: AlphaPiece) => void;
}) {
  return (
    <Sheet open={open} label="Which piece?" onClose={onClose} head={<p className="text-[17px] font-semibold">Which piece?</p>}>
      <div className="space-y-2" data-testid="alpha-which-sheet">
        {pieces.map((p) => (
          <button
            key={p.itemId}
            type="button"
            data-testid="alpha-which-piece"
            onClick={() => onPick(p)}
            className="card flex w-full min-h-14 items-center gap-3 px-2 py-2 text-left active:opacity-70"
          >
            <span className="w-12 shrink-0">
              <Tile piece={p} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-medium">{p.name}</span>
              <span className="block text-[12px] capitalize text-muted">{p.slot}</span>
            </span>
            <span aria-hidden className="text-[17px] text-muted">›</span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

/* --------------------------- 6 · change this look (board A) --------------------------- */

function ChangeSheet({
  open,
  roundSeconds,
  onClose,
  onSwap,
  onSimilar,
}: {
  open: boolean;
  roundSeconds: number;
  onClose: () => void;
  onSwap: () => void;
  onSimilar: () => void;
}) {
  return (
    <Sheet open={open} label="Change this look" onClose={onClose} head={<p className="text-[17px] font-semibold">Change this look</p>}>
      <div className="space-y-2" data-testid="alpha-change-sheet">
        <ChangeRow testId="alpha-change-swap" title="Swap a piece myself" sub="Pick from your closet, no waiting." onClick={onSwap} />
        <ChangeRow
          testId="alpha-change-similar"
          title="Find me something like this"
          sub={`Same style, a piece or two changed · ~${roundSeconds}s`}
          onClick={onSimilar}
        />
      </div>
    </Sheet>
  );
}

function ChangeRow({ title, sub, onClick, testId }: { title: string; sub: string; onClick: () => void; testId: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className="card flex w-full min-h-16 items-center justify-between gap-3 px-3.5 py-3 text-left active:opacity-70"
    >
      <span>
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className="block text-[13px] text-muted">{sub}</span>
      </span>
      <span aria-hidden className="text-[17px] text-muted">›</span>
    </button>
  );
}

/* --------------------------- 6 · adjust this one --------------------------- */

function AdjustSheet({
  open,
  nudges,
  title,
  onClose,
  onGo,
}: {
  open: boolean;
  nudges: NudgeId[];
  /** "More like this" on board B, "Adjust this look" on A — the sheet is named
   *  after the button that opened it. */
  title: string;
  onClose: () => void;
  onGo: (entries: MemoryEntry[]) => void;
}) {
  const [picked, setPicked] = useState<NudgeId[]>([]);
  const [note, setNote] = useState("");
  const entries = (): MemoryEntry[] => [
    ...picked.map((n): MemoryEntry => ({ kind: "nudge", value: n, label: NUDGE_LABELS[n] })),
    ...(note.trim() ? [{ kind: "note" as const, value: note.trim().slice(0, 200), label: note.trim().slice(0, 40) }] : []),
  ];
  return (
    <Sheet
      open={open}
      label={title}
      onClose={onClose}
      head={
        <div>
          <p className="text-[17px] font-semibold">{title}</p>
          <p className="text-[13px] text-muted">We&apos;ll keep most of it and change a piece or two.</p>
        </div>
      }
    >
      <div className="space-y-3" data-testid="alpha-adjust-sheet">
        {nudges.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {nudges.map((n) => {
              const on = picked.includes(n);
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={on}
                  className={`chip active:opacity-70 ${on ? PICKED_CHIP : ""}`}
                  onClick={() => setPicked(on ? picked.filter((x) => x !== n) : [...picked, n])}
                >
                  {NUDGE_LABELS[n]}
                </button>
              );
            })}
          </div>
        )}
        <ShortText id="alpha-adjust-note" label="Or say it" value={note} placeholder="e.g. a lighter top" onChange={setNote} />
        <button type="button" className="btn-block" data-testid="alpha-adjust-go" onClick={() => onGo(entries())}>
          Show me the adjusted look
        </button>
      </div>
    </Sheet>
  );
}

/* --------------------------- 3 · none of these --------------------------- */

function ColdSheet({
  open,
  onClose,
  onGo,
}: {
  open: boolean;
  onClose: () => void;
  onGo: (entries: MemoryEntry[]) => void;
}) {
  const [reasons, setReasons] = useState<ReasonId[]>([]);
  const [note, setNote] = useState("");
  const entries = (): MemoryEntry[] => [
    ...reasons.map((r): MemoryEntry => ({ kind: "reason", value: r, label: REASON_LABELS[r] })),
    ...(note.trim() ? [{ kind: "note" as const, value: note.trim().slice(0, 200), label: note.trim().slice(0, 40) }] : []),
  ];
  return (
    <Sheet
      open={open}
      label="What was off? We'll try three new ones"
      onClose={onClose}
      head={
        <div>
          <p className="text-[17px] font-semibold">What was off?</p>
          <p className="text-[13px] text-muted">We&apos;ll try three new ones.</p>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {REASONS.map((r) => {
            const on = reasons.includes(r);
            return (
              <button
                key={r}
                type="button"
                aria-pressed={on}
                className={`chip active:opacity-70 ${on ? PICKED_CHIP : ""}`}
                onClick={() => setReasons(on ? reasons.filter((x) => x !== r) : [...reasons, r])}
              >
                {REASON_LABELS[r]}
              </button>
            );
          })}
        </div>
        <ShortText id="alpha-cold-note" label="Or say it" value={note} placeholder="e.g. no jeans today" onChange={setNote} />
        <button type="button" className="btn-block" onClick={() => onGo(entries())}>
          Show three new ones
        </button>
        <button type="button" className="tap w-full text-center text-[13px] text-muted" onClick={() => onGo([])}>
          Skip, just show three new ones
        </button>
      </div>
    </Sheet>
  );
}

/* --------------------------- 5 · tap a piece --------------------------- */

const PLURAL: Record<string, string> = { dress: "dresses", jewelry: "jewellery", other: "others" };
const plural = (noun: string) => PLURAL[noun] ?? (noun.endsWith("s") ? noun : `${noun}s`);

function PieceSheet({
  piece,
  wear,
  memory,
  look,
  kept,
  onClose,
  onRemember,
  onUnkeep,
  onSwap,
  onFail,
}: {
  piece: AlphaPiece;
  wear: WearChoice;
  memory: MemoryEntry[];
  look: AlphaLook;
  kept: boolean;
  onClose: () => void;
  onRemember: (entries: MemoryEntry[]) => void;
  onUnkeep: () => void;
  onSwap: (next: AlphaPiece) => void;
  onFail: (err: unknown) => void;
}) {
  const swaps = useSwaps(piece, wear, memory, look, 6, onFail);
  const noun = (piece.subcategory || piece.category).toLowerCase();
  const short = piece.name.length > 28 ? noun : piece.name;
  const reject: MemoryEntry = { kind: "reject", value: piece.itemId, label: `Not: ${short}` };
  const because: { label: string; entries: MemoryEntry[] }[] = [
    { label: `This ${noun}`, entries: [reject] },
    ...(piece.colour
      ? [{ label: `No ${piece.colour} today`, entries: [reject, { kind: "no_colour" as const, value: piece.colour, label: `No ${piece.colour}` }] }]
      : []),
    { label: `No ${plural(noun)} today`, entries: [reject, { kind: "no_category" as const, value: noun, label: `No ${plural(noun)}` }] },
    piece.formality >= 3
      ? { label: "Too formal", entries: [reject, { kind: "reason" as const, value: "too_formal" as const, label: "Too formal" }] }
      : { label: "Too casual", entries: [reject, { kind: "reason" as const, value: "too_casual" as const, label: "Too casual" }] },
    ...(piece.warmth >= 4
      ? [{ label: "Too warm", entries: [reject, { kind: "reason" as const, value: "too_warm" as const, label: "Too warm" }] }]
      : []),
  ];

  return (
    <Sheet open label={piece.name} onClose={onClose} head={<p className="truncate text-[17px] font-semibold">{piece.name}</p>}>
      <div className="space-y-3">
        <div data-testid="alpha-swap-for">
          <p className="label">Swap for one of yours</p>
          {swaps === null ? (
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="aspect-square animate-pulse rounded-xl bg-sunk" />
              ))}
            </div>
          ) : swaps.length ? (
            <div className="grid grid-cols-3 gap-2">
              {swaps.map((s) => (
                <button key={s.itemId} type="button" className="text-left active:opacity-70" onClick={() => onSwap(s)}>
                  <Tile piece={s} big />
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[13px] text-muted">Nothing else in your closet goes in this slot.</p>
          )}
        </div>

        <button
          type="button"
          className="tap flex w-full items-center justify-between gap-2 rounded-xl border border-accent px-3 text-left text-accent active:opacity-70"
          onClick={() =>
            kept ? onUnkeep() : onRemember([{ kind: "keep", value: piece.itemId, label: `Keep: ${short}` }])
          }
        >
          <span className="text-[14px] font-semibold">{kept ? "Kept" : "Keep this"}</span>
          <span className="text-[12px] text-muted">every round builds around it</span>
        </button>

        <div>
          <p className="label">Not this, because…</p>
          <div className="flex flex-wrap gap-2">
            {because.map((b) => (
              <button key={b.label} type="button" className="chip active:opacity-70" onClick={() => onRemember(b.entries)}>
                {b.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Sheet>
  );
}

function useSwaps(
  piece: AlphaPiece,
  wear: WearChoice,
  memory: MemoryEntry[],
  look: AlphaLook,
  limit: number,
  onFail: (err: unknown) => void,
) {
  const [swaps, setSwaps] = useState<AlphaPiece[] | null>(null);
  // Read once, when the sheet opens for this piece: later memory changes
  // close the sheet anyway.
  const body = useRef({
    action: "swaps",
    wear,
    memory,
    itemId: piece.itemId,
    look: look.pieces.map((p) => p.itemId),
    limit,
  });
  const failRef = useRef(onFail);
  useEffect(() => {
    let live = true;
    fetch("/api/stylist-alpha", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body.current),
    })
      .then(async (r) => {
        const payload = await r.json().catch(() => null);
        if (!payload?.ok) throw new AlphaError(`status ${r.status}`);
        if (live) setSwaps(payload.data as AlphaPiece[]);
      })
      .catch((err) => {
        if (live) failRef.current(err);
      });
    return () => {
      live = false;
    };
  }, []);
  return swaps;
}

/* --------------------------- 8 · saved --------------------------- */

function Saved({
  look,
  saved,
  rounds,
  onDone,
}: {
  look: AlphaLook;
  saved: { id: string; seconds: number };
  rounds: number;
  onDone: () => void;
}) {
  const [what, setWhat] = useState<string | null>(null);
  const [worn, setWorn] = useState<"idle" | "busy" | "done">("idle");
  const mins = Math.floor(saved.seconds / 60);
  const secs = saved.seconds % 60;
  const DELIGHT = [
    ["combination", "The combination"],
    ["forgotten", "A piece I'd forgotten"],
    ["today", "Right for today"],
  ] as const;
  return (
    <div className="space-y-3" data-testid="alpha-saved">
      <div className="flex min-h-11 items-center gap-2">
        <p className="flex-1 text-[15px] font-semibold">Saved</p>
        <button type="button" onClick={onDone} className="tap px-1 text-[13px] font-medium text-accent active:opacity-70">
          New outfit
        </button>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {look.pieces.slice(0, 8).map((p) => (
          <Tile key={p.itemId} piece={p} />
        ))}
      </div>
      <div>
        <p className="text-[15px] font-semibold">{look.name}</p>
        <p className="text-[12px] text-muted">
          {rounds} {rounds === 1 ? "round" : "rounds"} · {mins ? `${mins} min ` : ""}
          {secs}s
        </p>
      </div>
      <div>
        <p className="label">What made it? (optional)</p>
        <div className="flex flex-wrap gap-2">
          {DELIGHT.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={what === id}
              disabled={what !== null}
              className={`chip active:opacity-70 ${what === id ? "chip-on" : ""}`}
              onClick={() => {
                setWhat(id);
                void fetch("/api/stylist-alpha", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "delight", what: id }),
                }).catch(() => {});
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="btn-ghost w-full"
        disabled={worn !== "idle"}
        onClick={async () => {
          setWorn("busy");
          const d = new Date();
          const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          const r = await fetch(`/api/outfits/${saved.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ worn: true, wornOn: day }),
          }).catch(() => null);
          setWorn(r?.ok ? "done" : "idle");
        }}
      >
        {worn === "done" ? "Logged for today" : "Wear it today"}
      </button>
      <Link href={`/outfits/${saved.id}`} className="block text-center text-[13px] font-medium text-accent">
        View the look
      </Link>
    </div>
  );
}

