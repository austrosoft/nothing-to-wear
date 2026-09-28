import { sweepStaleLabels } from "@/lib/ai/retry-labels";
import { currentAccountId } from "@/lib/accounts";
import Link from "next/link";
import { PageHeader, Screen } from "@/components/PageHeader";
import DismissAll from "./DismissAll";
import ReviewDeck from "./ReviewDeck";
import { closetProgress, listItems, reviewQueue } from "@/lib/items/repo";

export const dynamic = "force-dynamic";

/**
 * Everything the AI labelled that nobody has confirmed, one at a time.
 *
 * The capture loop moved the checking to afterwards — she photographs a dozen
 * pieces and walks away, and the labels land behind her. This is the
 * afterwards. Without it, "the AI will do it in the background" ends with a
 * closet full of labels nobody ever looked at, which is how a wardrobe becomes
 * a pile of guesses.
 *
 * Failed reads come first in the same deck rather than in a screen of their
 * own: from where she is standing they are the same job — a garment whose
 * label needs a person.
 */
export default async function ReviewPage() {
  /*
   * Opening the queue also nudges anything still unread. This is the second
   * doorway onto the same sweep as `/api/capture`: she comes here precisely
   * when garments are outstanding, so it is the one page where a stale label is
   * most likely and most visible.
   */
  void sweepStaleLabels(await currentAccountId());

  const [queue, failed, progress] = await Promise.all([
    reviewQueue(),
    listItems({ limit: 50 }).then((items) => items.filter((i) => i.labelState === "failed")),
    closetProgress(),
  ]);

  // Needs-a-name first: an unlabelled garment is less use than a mislabelled one.
  const deck = [...failed, ...queue];

  return (
    <>
      <PageHeader
        title="Review"
        subtitle={
          deck.length
            ? `${deck.length} to check${progress.reading ? ` · reading ${progress.reading}` : ""}`
            : progress.reading
              ? `Reading ${progress.reading}`
              : "Nothing waiting"
        }
        /*
         * Offered only when there is a label to decline. Failed reads are not
         * in this count and cannot be dismissed — they have no label, so the
         * deck keeps them afterwards and the button says a smaller number than
         * the deck shows on purpose.
         */
        action={queue.length > 0 ? <DismissAll count={queue.length} /> : undefined}
      />
      <Screen>
        {deck.length === 0 ? (
          <div className="card mt-3 flex flex-col items-center gap-3 px-6 py-12 text-center">
            <p className="text-[15px] font-medium">
              {progress.reading > 0 ? "Still reading." : "Everything is checked."}
            </p>
            <p className="max-w-[16rem] text-[13px] leading-relaxed text-muted">
              {progress.reading > 0
                ? "Labels land here as they finish. You can keep photographing in the meantime."
                : "Every garment the AI labelled has been looked at."}
            </p>
            <Link href={progress.reading > 0 ? "/add" : "/closet"} className="btn-primary mt-1">
              {progress.reading > 0 ? "Add another" : "Open the closet"}
            </Link>

          </div>
        ) : (
          <ReviewDeck items={deck} />
        )}

        {/*
          What "Dismiss all" actually did, said on the screen it did it on.
          Without it the button is a black hole — the labels leave and there is
          nowhere to go and find them, which turns a postponement into a
          decision nobody meant to make.

          Under the deck rather than only in the empty state, because the deck
          is not always empty afterwards: dismissing leaves failed reads behind,
          so the one screen where this has to be findable is the one that still
          has cards on it. And on Review rather than in the closet's chip row,
          because this screen is only ever opened on purpose — it can carry the
          reminder without following her everywhere.
        */}
        {progress.dismissed > 0 && (
          <Link
            href="/closet?state=unseen"
            className="tap mt-3 block text-center text-[13px] text-muted active:opacity-60"
          >
            {progress.dismissed} dismissed without reading
          </Link>
        )}
      </Screen>
    </>
  );
}
