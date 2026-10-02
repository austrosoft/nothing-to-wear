import {
  ACTIVITY_DAYS,
  ACTIVITY_KINDS,
  ago,
  type ActivityCounts,
  type ActivitySummary,
} from "@/lib/activity";

/**
 * /admin → Activity. Who has been here, and what happened per day.
 *
 * A pure render of `activitySummary()` — no data access of its own — so the
 * test can render it with hand-made numbers and read the HTML for anything
 * that should not be there. Counts and times only; see `lib/activity.ts`.
 */

const HEADS: Record<(typeof ACTIVITY_KINDS)[number], string> = {
  added: "Added",
  runs: "Runs",
  saved: "Saved",
  worn: "Worn",
};

const utc = (s: number) =>
  new Date(s * 1000).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });

const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/** A zero is a dot, so the numbers that are there are the ones that read. */
function Cell({ n }: { n: number }) {
  return (
    <td className={`py-0.5 text-right ${n ? "" : "text-muted"}`}>{n || "·"}</td>
  );
}

function Counts({ label, counts }: { label: string; counts: ActivityCounts }) {
  return (
    <tr>
      <th scope="row" className="py-0.5 text-left font-normal text-muted">
        {label}
      </th>
      {ACTIVITY_KINDS.map((k) => (
        <Cell key={k} n={counts[k]} />
      ))}
    </tr>
  );
}

export function ActivitySection({ summary }: { summary: ActivitySummary }) {
  const now = summary.now;
  return (
    <div className="card mt-3 px-3.5 py-3" data-testid="activity">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
        Activity
      </p>
      <ul className="mt-1 divide-y divide-edge">
        {summary.accounts.map((a) => (
          <li key={a.id} className="py-2.5" data-activity-account={a.id}>
            <p className="break-all text-[14px] font-semibold">
              {a.email ?? a.name}
            </p>
            <p
              className="mt-0.5 text-[12px] text-muted tabular-nums"
              data-testid="last-active"
            >
              {a.lastActive === null
                ? "No activity yet"
                : `Last active ${ago(a.lastActive, now)} · ${utc(a.lastActive)} UTC`}
            </p>
            {/* A row of dots says nothing the line above has not; skip it. */}
            {ACTIVITY_KINDS.some((k) => a.week[k] > 0) && (
              <table className="mt-1.5 w-full text-[13px] tabular-nums">
                <thead className="text-[11px] text-muted">
                  <tr>
                    <th className="w-[5.5rem] text-left font-medium" />
                    {ACTIVITY_KINDS.map((k) => (
                      <th key={k} className="text-right font-medium">
                        {HEADS[k]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <Counts label="Today" counts={a.today} />
                  <Counts label="7 days" counts={a.week} />
                </tbody>
              </table>
            )}
          </li>
        ))}
      </ul>

      <p className="mt-3 border-t border-edge pt-2.5 text-[11px] font-medium uppercase tracking-wide text-muted">
        Last {ACTIVITY_DAYS} days · all accounts
      </p>
      {/* Its own scroller, so a narrow screen never scrolls the PAGE sideways. */}
      <div className="mt-1 overflow-x-auto">
        <table
          className="w-full min-w-[19rem] text-[13px] tabular-nums"
          data-testid="activity-days"
        >
          <thead className="text-[11px] text-muted">
            <tr>
              <th className="text-left font-medium">Day (UTC)</th>
              {ACTIVITY_KINDS.map((k) => (
                <th key={k} className="text-right font-medium">
                  {HEADS[k]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {summary.days.map((d) => (
              <tr key={d.day} data-day={d.day}>
                <th
                  scope="row"
                  className="whitespace-nowrap py-0.5 text-left font-normal"
                >
                  {dayLabel(d.day)}
                </th>
                {ACTIVITY_KINDS.map((k) => (
                  <Cell key={k} n={d[k]} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 text-[11px] text-muted">
        Added: pieces photographed. Runs: stylist sessions started. Saved: looks
        kept. Worn: wearings logged. Last active is the latest of those or a
        sign-in.
      </p>
    </div>
  );
}
