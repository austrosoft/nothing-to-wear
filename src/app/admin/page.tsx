import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, sql } from "drizzle-orm";
import { PageHeader, Screen } from "@/components/PageHeader";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { currentOwner } from "@/lib/owner";
import { AccountRow } from "./AccountRow";
import { labelsStatus } from "@/lib/alerts";
import { stylistSummary } from "@/lib/stylist-events";
import { switchSummary } from "@/lib/stylist-version";
import { costSummary, type CostLine } from "@/lib/ai/usage";
import { activitySummary } from "@/lib/activity";
import { ActivitySection } from "./ActivitySection";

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
  /*
   * Stickiness of the new stylist while it was a beta (alpha-02 to 30 Sep):
   * who switched it on, who went back, and how soon. HISTORICAL since
   * alpha-13 f retired the switch — nothing writes a version.switch row any
   * more, so these numbers stop where the beta stopped. Counts and times only.
   */
  const switches = await switchSummary();
  const span = (s: number | null) =>
    s === null ? "—" : s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`;
  const secs = (ms: number | null) => (ms === null ? "—" : `${Math.round(ms / 1000)}s`);
  /*
   * "Cost" — per feature and per account, priced from PRICES when read. A
   * model with no price reads "?" rather than $0; checked against the real
   * Anthropic bill, so a gap means the price table or the logging is wrong.
   */
  const cost = await costSummary();
  /*
   * "Activity" — when each account was last here, and per-day counts of what
   * happened. Counts and times only; see lib/activity.ts for what each means.
   */
  const activity = await activitySummary();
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
        <ActivitySection summary={activity} />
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
          {stylist
            .filter((v) => v.adjusts + v.news > 0)
            .map((v) => (
              <p key={v.version} className="mt-1 text-[13px] tabular-nums" data-testid={`moves-${v.version}`}>
                <span className="capitalize">{v.version}</span>, after a look: Adjust this one {v.adjusts} · Something new {v.news}
              </p>
            ))}
          <p className="mt-3 border-t border-edge pt-2.5 text-[11px] font-medium uppercase tracking-wide text-muted" data-testid="switch-history">
            The beta switch · history, ended 30 Sep
          </p>
          <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[13px] tabular-nums" data-testid="switch-summary">
            {/* Frozen at the ship that made this the only stylist (alpha-13 f).
                "…of those, from the default" was the revert signal while the
                beta was the default (migration 020). */}
            <dt>Switched to the new stylist</dt>
            <dd className="text-right">{switches.optedIn}</dd>
            <dt>On it by default</dt>
            <dd className="text-right">{switches.onByDefault}</dd>
            <dt>…and switched back</dt>
            <dd className="text-right">{switches.switchedBack}</dd>
            <dt>…of those, from the default</dt>
            <dd className="text-right">{switches.backFromDefault}</dd>
            <dt>Median time before switching back</dt>
            <dd className="text-right">{span(switches.medianSecondsBeforeBack)}</dd>
          </dl>
          <p className="mt-1.5 text-[11px] text-muted">
            Flips from the stylist header: {switches.bySource.header} · from Account: {switches.bySource.account}
          </p>
        </div>
        <div className="card mt-3 space-y-3 px-3.5 py-3" data-testid="cost-summary">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted">Cost</p>
          {cost.map((w) => (
            <div key={w.label} data-window={w.label}>
              <p className="text-[13px] font-semibold">
                {w.label} · {money(w.total.dollars)}{" "}
                <span className="font-normal text-muted">
                  {w.total.calls} {w.total.calls === 1 ? "call" : "calls"}
                  {w.total.failed ? `, ${w.total.failed} failed` : ""}
                </span>
              </p>
              {w.total.calls > 0 && (
                <>
                  <CostTable lines={w.byFeature} head="Feature" />
                  <CostTable lines={w.byAccount} head="Account" />
                </>
              )}
            </div>
          ))}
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
        {/* The try-on experiment (tryon-01), so the owner can find it. Its cost is the `tryon` line above. */}
        <Link href="/try-on" className="tap mt-2 flex items-center text-[13px] text-muted underline" data-testid="admin-tryon">
          Try on (test)
        </Link>
      </Screen>
    </>
  );
}

/** "$0.42", or "?" when a model in the sum has no price — never a fake $0. */
function money(dollars: number | null): string {
  if (dollars === null) return "?";
  return dollars < 0.01 && dollars > 0 ? "<$0.01" : `$${dollars.toFixed(2)}`;
}

function CostTable({ lines, head }: { lines: CostLine[]; head: string }) {
  return (
    <table className="mt-1 w-full text-left text-[12px] tabular-nums">
      <thead className="text-[11px] text-muted">
        <tr>
          <th className="font-medium">{head}</th>
          <th className="font-medium">Calls</th>
          <th className="font-medium">Total</th>
          <th className="font-medium">Per call</th>
          <th className="font-medium">Median</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.key} data-cost-key={l.key}>
            <td className="max-w-[7rem] truncate">{l.key}</td>
            <td>{l.calls}</td>
            <td>{money(l.dollars)}</td>
            <td>{l.dollars === null ? "?" : money(l.dollars / Math.max(1, l.calls))}</td>
            <td>{l.medianMs === null ? "—" : `${(l.medianMs / 1000).toFixed(1)}s`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

