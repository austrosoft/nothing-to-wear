"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import CategoryNotice from "@/components/CategoryNotice";
import { imageUrl } from "@/lib/images/url";
import { CATEGORY_LABELS, type Category } from "@/lib/taxonomy";
import type { Item } from "@/lib/items/repo";

/**
 * One garment at a time, with the two answers that matter: yes, or fix it.
 *
 * A grid would let her see everything and confirm nothing — the point of this
 * screen is to make agreeing take one tap, so that disagreeing is the thing
 * worth stopping for. She asked to "go through them one by one".
 *
 * The card is advanced locally rather than by re-fetching, so a deck of twenty
 * is twenty taps and no waiting. The server is told in the background.
 */
export default function ReviewDeck({ items }: { items: Item[] }) {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState<string[]>([]);

  /** Categories she settled on this deck; the cards were drawn before that. */
  const [moved, setMoved] = useState<Record<string, Category>>({});

  const item = items[index];
  const remaining = items.length - done.length;

  function advance(id: string) {
    setDone((d) => [...d, id]);
    if (index + 1 < items.length) {
      setIndex(index + 1);
    } else {
      // The deck is finished; let the server render the empty state.
      router.refresh();
    }
  }

  async function accept(id: string) {
    // Optimistic: her tap must not wait on a round trip. If it fails the
    // garment simply reappears in the queue next time, which is the safe way
    // for this to be wrong.
    advance(id);
    try {
      await fetch(`/api/items/${id}/review`, { method: "POST" });
    } catch {
      router.refresh();
    }
  }

  if (!item) {
    return (
      <div className="card mt-3 flex flex-col items-center gap-3 px-6 py-12 text-center">
        <p className="text-[15px] font-medium">That is all of them.</p>
        <Link href="/closet" className="btn-primary mt-1">
          Open the closet
        </Link>
      </div>
    );
  }

  const imageId = item.primaryImageId ?? item.imageIds[0];
  const needsName = item.labelState === "failed";

  return (
    <div className="mt-3">
      <div className="card overflow-hidden">
        <div className="relative aspect-[4/5] bg-sunk">
          {imageId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageUrl(imageId, "detail")}
              alt=""
              className="size-full object-contain p-2"
            />
          ) : (
            <div className="flex size-full items-center justify-center text-[13px] text-muted">
              No photo
            </div>
          )}
          <span className="absolute left-2 top-2 rounded-full bg-ink/75 px-2 py-0.5 text-[11px] font-semibold text-canvas backdrop-blur-sm tabular-nums">
            {remaining} left
          </span>
        </div>

        <div className="px-3.5 py-3">
          {needsName ? (
            <>
              <p className="text-[15px] font-medium">The AI could not read this one.</p>
              <p className="mt-1 text-[13px] text-muted">
                Give it a name and anything else you know.
              </p>
            </>
          ) : (
            <>
              <p className="text-[15px] font-medium leading-tight">{item.name}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
                <span>{CATEGORY_LABELS[moved[item.id] ?? (item.category as Category)]}</span>
                {item.brand && <span>· {item.brand}</span>}
                {item.material && <span>· {item.material}</span>}
                {item.size && <span>· {item.size}</span>}
              </div>
              {item.colors.length > 0 && (
                <div className="mt-2 flex items-center gap-1.5">
                  {item.colors.slice(0, 5).map((c, i) => (
                    <span
                      key={`${c.hex}-${i}`}
                      title={c.name}
                      className="size-3 shrink-0 rounded-full ring-1 ring-black/10"
                      style={{ backgroundColor: c.hex }}
                    />
                  ))}
                </div>
              )}
              <CategoryNotice
                key={item.id}
                item={item}
                onSettled={(category) => setMoved((m) => ({ ...m, [item.id]: category }))}
              />
            </>
          )}
        </div>
      </div>

      {/* Agreeing is one tap and it is the primary action, because it is the
          answer most of the time. Fixing opens the garment, where the real form
          already lives — a second editor here would be a second thing to keep
          right. */}
      <div className="mt-3 flex gap-2">
        {!needsName && (
          <button onClick={() => accept(item.id)} className="btn-primary flex-1">
            Looks right
          </button>
        )}
        <Link href={`/closet/${item.id}`} className={needsName ? "btn-primary flex-1" : "btn-ghost flex-1"}>
          {needsName ? "Name it" : "Fix it"}
        </Link>
      </div>

      {/* Skipping leaves it in the queue on purpose: "not now" is not "yes". */}
      {items.length > 1 && index + 1 < items.length && (
        <button
          onClick={() => setIndex(index + 1)}
          className="tap mt-2 w-full text-center text-[13px] text-muted"
        >
          Skip for now
        </button>
      )}
    </div>
  );
}
