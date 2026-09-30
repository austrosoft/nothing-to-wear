"use client";

/**
 * Putting a saved outfit away, and bringing it back.
 *
 * Dominik: "there's no way to delete a saved outfit... The delete shouldn't be
 * a permanent delete, but maybe into like an archive of past outfits. You can
 * always go to the archive and bring it back."
 *
 * So there is no delete here at all. Archive touches one column
 * (`outfits.archived_at`); the pieces, the wear log and the counters stay, and
 * every control in this file is the same PATCH with `archived` true or false.
 *
 * Client-safe on purpose: nothing from `lib/outfits/repo` (it pulls in the
 * database), only `fetch` and the router.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { imageUrl } from "@/lib/images/url";

/** Six seconds, the same window as the closet's Select-mode Undo. */
const UNDO_MS = 6000;

async function setArchived(id: string, archived: boolean): Promise<void> {
  const res = await fetch(`/api/outfits/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ archived }),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.error ?? "That did not save. Try again.");
}

/**
 * The header action on an outfit's own page.
 *
 * Accent TEXT, not a filled button: it is the header's one action, it has to
 * read as something you can tap, and the fill is kept for "the next tap" —
 * which on this screen is logging a wearing, not putting the look away. No
 * confirm: it is reversible, and the Undo on the screen it lands on is the
 * safety net a dialog would only duplicate.
 */
export function ArchiveOutfitButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function archive() {
    setBusy(true);
    setFailed(false);
    try {
      await setArchived(id, true);
      // Back to the list, which says what happened and offers Undo.
      router.push(`/outfits?archived=${encodeURIComponent(id)}`);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={archive}
      disabled={busy}
      className="tap flex shrink-0 items-center px-1 text-[15px] font-medium text-accent active:opacity-60 disabled:opacity-50"
      data-testid="archive-outfit"
    >
      {/* The failure sits ON the control — an in-place action's error belongs
          beside it, and this is the only thing she just touched. */}
      {failed ? "Try again" : busy ? "Archiving…" : "Archive"}
    </button>
  );
}

/**
 * The line /outfits shows right after archiving: what went, and Undo.
 *
 * At the TOP of the list, where the push lands scrolled — a toast at the
 * bottom would sit behind the tab bar on the screen it is meant to reassure.
 * After six seconds it drops the query param, and the subtitle's "N archived"
 * is where the look is found from then on.
 */
export function ArchiveUndo({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => router.replace("/outfits", { scroll: false }), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [router]);

  async function undo() {
    setBusy(true);
    setError(null);
    try {
      await setArchived(id, false);
      router.replace("/outfits", { scroll: false });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not undo. Try again.");
      setBusy(false);
    }
  }

  return (
    <div
      className="card mb-3 flex min-h-11 items-center justify-between gap-3 px-3.5 py-1.5"
      role="status"
      aria-live="polite"
      data-testid="archive-undo"
    >
      <p className="min-w-0 truncate text-[13px] font-medium">
        {error ? <span className="text-danger">{error}</span> : <>Archived “{name}”</>}
      </p>
      <button
        type="button"
        onClick={undo}
        disabled={busy}
        className="tap -my-1 shrink-0 rounded-lg px-2 text-[14px] font-semibold text-accent active:bg-sunk disabled:opacity-50"
      >
        Undo
      </button>
    </div>
  );
}

/**
 * The banner on an archived outfit's own page. It says the look is put away,
 * that nothing was lost, and offers the one action that matters here.
 */
export function ArchivedBanner({ id, since }: { id: string; since: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function restore() {
    setBusy(true);
    setError(null);
    try {
      await setArchived(id, false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card mb-3 flex items-center gap-3 p-3.5" data-testid="archived-banner">
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-medium leading-tight">Archived {since}</p>
        <p className="mt-0.5 text-[12px] leading-snug text-muted">
          {error ?? "Not in your outfits list. Its wears and notes are kept."}
        </p>
      </div>
      <button type="button" onClick={restore} disabled={busy} className="btn-ghost shrink-0 px-4 text-accent">
        Bring back
      </button>
    </div>
  );
}

export interface ArchivedLook {
  id: string;
  name: string;
  since: string;
  pieces: number;
  /** Up to four piece images, drawn at chip size. */
  imageIds: string[];
}

/**
 * The archive. Compact rows rather than full boards: this is a list to find
 * one look in and bring it back, and a 400px board each would put the second
 * "Bring back" below the fold.
 */
export function ArchiveList({ looks }: { looks: ArchivedLook[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [restored, setRestored] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  async function restore(look: ArchivedLook) {
    setBusy(look.id);
    setError(null);
    try {
      await setArchived(look.id, false);
      setRestored(look.name);
      router.refresh();
    } catch (err) {
      setError({ id: look.id, text: err instanceof Error ? err.message : "That did not save." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {restored && (
        <p className="card mb-3 px-3.5 py-3 text-[13px] font-medium" role="status" data-testid="restored-line">
          “{restored}” is back in your outfits.
        </p>
      )}

      {looks.length === 0 ? (
        <div className="card px-6 py-10 text-center">
          <p className="text-[15px] font-medium">Nothing archived.</p>
          <p className="mt-1 text-[13px] text-muted">Looks you archive wait here until you bring them back.</p>
        </div>
      ) : (
        <ul className="space-y-2" data-testid="archive-list">
          {looks.map((look) => (
            <li key={look.id} className="card flex items-center gap-3 p-2.5">
              <Link href={`/outfits/${look.id}`} className="flex min-w-0 flex-1 items-center gap-3 active:opacity-70">
                <div className="flex shrink-0 -space-x-3">
                  {look.imageIds.slice(0, 3).map((imageId) => (
                    <div key={imageId} className="cutout-bg size-12 overflow-hidden rounded-xl border border-edge">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={imageUrl(imageId, "chip")} alt="" loading="lazy" className="size-full object-contain p-1" />
                    </div>
                  ))}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium leading-tight">{look.name}</p>
                  <p className="mt-0.5 truncate text-[12px] text-muted">
                    {error?.id === look.id ? (
                      <span className="text-danger">{error.text}</span>
                    ) : (
                      `${look.pieces} ${look.pieces === 1 ? "piece" : "pieces"} · archived ${look.since}`
                    )}
                  </p>
                </div>
              </Link>
              <button
                type="button"
                onClick={() => restore(look)}
                disabled={busy === look.id}
                className="btn-ghost shrink-0 px-3.5 text-[14px] text-accent"
                data-testid="bring-back"
              >
                Bring back
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
