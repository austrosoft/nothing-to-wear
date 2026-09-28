import { notFound } from "next/navigation";
import { desc, sql } from "drizzle-orm";
import { PageHeader, Screen } from "@/components/PageHeader";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { currentOwner } from "@/lib/owner";
import { AccountRow } from "./AccountRow";
import { labelsStatus } from "@/lib/alerts";
import { stylistSummary } from "@/lib/stylist-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = { title: "Accounts · Nothing to Wear" };

/**
 * The owner's console: who has an account, and two ways to fix one.
 *
 * "You need a way to be able to get in and at least find who the accounts
 * are. Like, we have no manage back-end management platform? That's insane."
 * He had changed the primary user's email, mistyped it, and there was nothing in the
 * app that could read the address back to him.
 *
 * ADDRESSES AND COUNTS, NOT WARDROBES. He is the owner, not an audience.
 * Showing what somebody owns is a different product with a different consent
 * question attached, and it is far easier not to build it than to take it away
 * once it exists. The same instinct `item_analyses` is governed by: the data
 * belongs to the person whose clothes it describes.
 *
 * NO DELETE, EVER. Deleting an account takes its photos and its analyses with
 * it, and an irreversible destruction of somebody else's wardrobe does not
 * belong one tap from a list on a phone. Nothing here is worth that risk.
 *
 * The gate is `requireOwner()`, which throws a 404 rather than a 403 — see
 * `lib/owner.ts`. Rendered server-side and never prefetched, because it is a
 * page whose data changes and this is the one screen where stale is confusing
 * rather than merely wrong.
 */
export default async function AdminPage() {
  /*
   * `notFound()`, NOT the thrown NotFoundError the API routes use.
   *
   * A Server Component that throws does not produce a 404 — Next renders its
   * error page and answers 500, which is the worst of the three outcomes
   * available here: it confirms the route exists AND makes the app look
   * broken. `notFound()` is the only thing that actually produces a 404 from
   * a page. Measured: this page answered 500 to a signed-in stranger until
   * this line existed.
   */
  if (!(await currentOwner())) notFound();
  const db = await getDb();

  /*
   * One query with a correlated count rather than N+1: this list is small
   * today and there is no reason to make it slow later.
   */
  const rows = await db
    .select({
      id: t.accounts.id,
      name: t.accounts.name,
      email: t.accounts.email,
      createdAt: t.accounts.createdAt,
      alphaAccess: t.accounts.alphaAccess,
      items: sql<number>`(select count(*) from ${t.items} where ${t.items.accountId} = ${t.accounts.id})`,
      signedIn: sql<number>`(select count(*) from ${t.sessions} where ${t.sessions.accountId} = ${t.accounts.id})`,
    })
    .from(t.accounts)
    .orderBy(desc(t.accounts.createdAt));

  /*
   * "Labels" — so he can check without waiting for a push. The same state the
   * alert keeps (lib/alerts.ts): working, or failing since when and why, and
   * how many garments wait. A count, never a garment.
   */
  const labels = await labelsStatus();
  /*
   * "Stylist" — classic and alpha on the same four numbers, so the alpha is
   * judged against a baseline rather than against a feeling. Counts only.
   */
  const stylist = await stylistSummary();
  const secs = (ms: number | null) => (ms === null ? "—" : `${Math.round(ms / 1000)}s`);
  const hhmm = (s: number) =>
    new Date(s * 1000).toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    });
  const labelLine = labels.failing.length
    ? `Failing since ${hhmm(labels.failing[0].since)} UTC (${labels.failing
        .map((f) => (f.cause === "failing" && f.detail ? f.detail : f.cause))
        .join(", ")})`
    : "Working";

  return (
    <>
      <PageHeader
        title="Accounts"
        subtitle={`${rows.length} in this database`}
        back={{ href: "/account" }}
      />
      <Screen>
        <div className="card mt-3 px-3.5 py-3" data-testid="labels-status">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted">Labels</p>
          <p className="mt-1 text-[15px]">
            {labelLine}
            {labels.waiting > 0 && (
              <span className="text-muted"> · {labels.waiting} waiting</span>
            )}
          </p>
        </div>
        <div className="card mt-3 px-3.5 py-3" data-testid="stylist-summary">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted">Stylist</p>
          <table className="mt-1.5 w-full text-left text-[13px] tabular-nums">
            <thead className="text-[11px] text-muted">
              <tr>
                <th className="font-medium">Version</th>
                <th className="font-medium">Sessions</th>
                <th className="font-medium">Saved</th>
                <th className="font-medium">Rounds</th>
                <th className="font-medium">Time</th>
              </tr>
            </thead>
            <tbody>
              {stylist.map((v) => (
                <tr key={v.version} data-version={v.version}>
                  <td className="capitalize">{v.version}</td>
                  <td>{v.sessions}</td>
                  <td>
                    {v.sessions ? `${Math.round((100 * v.saved) / v.sessions)}%` : "—"}
                  </td>
                  <td>{v.medianRoundsToSave ?? "—"}</td>
                  <td>{secs(v.medianMsToSave)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1.5 text-[11px] text-muted">
            Saved: sessions ending in a saved look. Rounds and time: median to the first save.
          </p>
        </div>
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row.id}>
              <AccountRow
                id={row.id}
                name={row.name}
                email={row.email}
                createdAt={row.createdAt}
                items={Number(row.items)}
                sessions={Number(row.signedIn)}
                alphaAccess={row.alphaAccess === 1}
              />
            </li>
          ))}
        </ul>
        {/*
          Says what it deliberately cannot do, where somebody would otherwise
          go looking for it. A missing control reads as an oversight unless
          something says it was a decision.
        */}
        <p className="mt-4 text-[12px] leading-relaxed text-muted">
          Addresses and counts only — not what anybody owns. Accounts cannot be
          deleted from here: that would take a wardrobe&apos;s photos with it.
        </p>
      </Screen>
    </>
  );
}
