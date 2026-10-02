import { PageHeader, Screen } from "@/components/PageHeader";
import { requireAccount } from "@/lib/accounts";
import { GEMINI_IMAGE_MODEL, isGeminiConfigured } from "@/lib/ai/gemini";
import { estimateTryOnDollars, keptTryOnPhotoId } from "@/lib/ai/tryon";
import { formatCost } from "@/lib/ai/tryon-shared";
import { listOutfits } from "@/lib/outfits/repo";
import { TryOn, type TryOnLook } from "./TryOn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Try on · Nothing to Wear" };

/**
 * Virtual try-on, the TEST page (tryon-01).
 *
 * TEMPORARY EXPERIMENT. Open to any signed-in account by the owner's decision
 * on 2 Oct 2026 — he is trying it on the primary user's account as well as his own —
 * and reachable only by URL, a quiet row at the foot of /account, and a link
 * on /admin. Not in the tab bar. To be removed or gated once quality, speed
 * and cost are judged.
 *
 * Each account sees only its OWN looks: `listOutfits` scopes to the session.
 * The person's photo is KEPT per account (tryon-02) and opens already chosen.
 */
export default async function TryOnPage() {
  const me = await requireAccount();
  const savedPhotoId = await keptTryOnPhotoId(me.accountId);
  const outfits = await listOutfits(100, "active");
  const looks: TryOnLook[] = outfits
    .filter((o) => o.pieces.length > 0)
    .map((o) => ({
      id: o.id,
      name: o.name,
      pieces: o.pieces.map((p) => ({
        itemId: p.itemId,
        name: p.item.name,
        imageId: p.item.primaryImageId ?? p.item.imageIds[0] ?? null,
      })),
    }));

  return (
    <>
      <PageHeader title="Try on" subtitle="Test · your photo is kept for next time" back={{ href: "/account" }} />
      <Screen>
        <TryOn
          looks={looks}
          savedPhotoId={savedPhotoId}
          estimate={formatCost(estimateTryOnDollars())}
          model={GEMINI_IMAGE_MODEL}
          configured={isGeminiConfigured()}
        />
      </Screen>
    </>
  );
}
