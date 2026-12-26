"use client";

import { useState } from "react";
import { categoryDoubt } from "@/lib/items/category-check";
import type { Item } from "@/lib/items/repo";
import { CATEGORY_LABELS, type Category } from "@/lib/taxonomy";

/**
 * Where a garment is filed, when that needs saying (find-01).
 *
 * Two cases, one line each: the app MOVED it because the name was plain
 * ("Black sandals" out of Accessories), with an undo; or the name and the
 * category disagree and the app is not sure, so it asks. Either answer is
 * remembered and it is never raised again. Nothing at all otherwise.
 */
export default function CategoryNotice({
  item,
  onSettled,
}: {
  item: Item;
  /** The category it now has, for whatever else on screen shows one. */
  onSettled?: (category: Category) => void;
}) {
  const [settled, setSettled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const endorsed = item.reviewedVia === "edited" || item.reviewedVia === "confirmed";
  const from = endorsed ? null : (item.categoryFrom as Category | null);
  const doubt = from || item.labelState !== "done" ? null : categoryDoubt(item);
  if (settled || (!from && !doubt)) return null;

  const here = item.category as Category;

  async function settle(category: Category) {
    setBusy(true);
    setError(false);
    try {
      const res = await fetch(`/api/items/${item.id}/category`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category }),
      });
      if (!(await res.json()).ok) throw new Error();
      setSettled(true);
      onSettled?.(category);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  const button =
    "min-h-11 rounded-xl px-3.5 text-[14px] font-semibold text-accent active:opacity-70 disabled:opacity-50";
  const tinted = `${button} bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]`;

  return (
    <div className="mt-3 rounded-xl bg-sunk px-3.5 py-2.5" data-testid="category-notice">
      {from ? (
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-[13px] leading-snug">
            Moved from {CATEGORY_LABELS[from]} to {CATEGORY_LABELS[here]}, going by its name.
          </p>
          <button type="button" disabled={busy} className={tinted} onClick={() => settle(from)}>
            Undo
          </button>
        </div>
      ) : (
        <>
          <p className="text-[13px] leading-snug">
            This is in {CATEGORY_LABELS[here]}. Does it belong in {CATEGORY_LABELS[doubt!.to]}?
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={tinted} onClick={() => settle(doubt!.to)}>
              Move to {CATEGORY_LABELS[doubt!.to]}
            </button>
            <button type="button" disabled={busy} className={button} onClick={() => settle(here)}>
              Keep in {CATEGORY_LABELS[here]}
            </button>
          </div>
        </>
      )}
      {error && <p className="mt-1.5 text-[13px] text-danger">That did not save. Try again.</p>}
    </div>
  );
}
