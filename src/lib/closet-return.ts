/**
 * The way back to the closet as she left it: search, category, filter.
 *
 * The item page's back chevron was a hard `/closet`, so a search for a brand
 * was gone the moment she opened a result and came back — "which is useless".
 * The closet hands its own query to each card as `?from=`, and the item page
 * turns it back into a closet URL. Only the closet's own keys survive, so
 * `from` can never point anywhere but /closet. Client-safe: no imports.
 */
const KEYS = ["q", "category", "colour", "season", "for", "state"] as const;

export function closetQuery(params: Record<string, string | undefined>): string {
  const out = new URLSearchParams();
  for (const k of KEYS) if (params[k]) out.set(k, params[k] as string);
  return out.toString();
}

export function closetHref(from: string | undefined): string {
  if (!from) return "/closet";
  const qs = closetQuery(Object.fromEntries(new URLSearchParams(from)));
  return qs ? `/closet?${qs}` : "/closet";
}
