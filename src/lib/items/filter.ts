/**
 * The closet's one Filter: colour, season, work or not. CLIENT-SAFE.
 *
 * Shared by the picker and the closet page so the same choice gives the same
 * garments in both.
 *
 * A garment with NO season on it passes a season filter. Nobody said it is a
 * winter piece, and hiding it would be the app losing her clothes over its own
 * gap. Colour is different: every read garment has one.
 */
import {
  isColorName,
  SEASONS,
  WEAR_FILTERS,
  wearTypesFor,
  DEFAULT_WEAR_TYPE,
  type ColorName,
  type Season,
  type WearFilter,
  type WearType,
} from "@/lib/taxonomy";

export interface ItemFilter {
  colors: ColorName[];
  seasons: Season[];
  wear: WearFilter;
}

export const NO_FILTER: ItemFilter = { colors: [], seasons: [], wear: "any" };

export function filterCount(f: ItemFilter): number {
  return f.colors.length + f.seasons.length + (f.wear === "any" ? 0 : 1);
}

interface Filterable {
  colors: readonly { name: string }[];
  seasons: readonly string[];
  wearType: string | null;
}

/** Any of the colours, AND any of the seasons, AND the work choice. */
export function passesFilter(item: Filterable, f: ItemFilter): boolean {
  if (f.colors.length && !item.colors.some((c) => (f.colors as string[]).includes(c.name))) return false;
  if (f.seasons.length && item.seasons.length && !item.seasons.some((s) => (f.seasons as string[]).includes(s)))
    return false;
  const wear = wearTypesFor(f.wear);
  return !wear || wear.includes((item.wearType ?? DEFAULT_WEAR_TYPE) as WearType);
}

/** To and from the closet's URL: `?colour=black,navy&season=summer&for=work`. */
export function filterToQuery(f: ItemFilter): Record<string, string | undefined> {
  return {
    colour: f.colors.join(",") || undefined,
    season: f.seasons.join(",") || undefined,
    for: f.wear === "any" ? undefined : f.wear,
  };
}

export function filterFromQuery(q: { colour?: string; season?: string; for?: string }): ItemFilter {
  return {
    colors: (q.colour ?? "").split(",").filter(isColorName),
    seasons: (q.season ?? "").split(",").filter((s): s is Season => (SEASONS as readonly string[]).includes(s)),
    wear: WEAR_FILTERS.find((w) => w === q.for) ?? "any",
  };
}
