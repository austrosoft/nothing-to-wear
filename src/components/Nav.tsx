"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/closet", label: "Closet", icon: HangerIcon },
  { href: "/add", label: "Add", icon: CameraIcon },
  { href: "/stylist", label: "Stylist", icon: SparkIcon },
  { href: "/build", label: "Build", icon: GridIcon },
  { href: "/outfits", label: "Outfits", icon: StackIcon },
];

/**
 * Shows the tab as selected the instant it is tapped, without waiting for the
 * navigation.
 *
 * This is the whole fix for "the buttons are not responsive". Every page is
 * `force-dynamic` and the server is a long way from the phone, so a tab used to
 * do nothing visible for the best part of a second: `usePathname()` only
 * reports the new route once the navigation has already finished, and
 * `-webkit-tap-highlight-color: transparent` in globals.css removes the
 * browser's own tap flash. Tap, nothing, tap again — which queues a second
 * navigation and makes it worse.
 *
 * `useLinkStatus` reports pending from the moment the tap is handled, and it
 * only works inside a Link's own subtree, which is why this is a child
 * component rather than a prop on the Link.
 */
function TabBody({
  Icon,
  label,
  active,
}: {
  Icon: () => React.ReactElement;
  label: string;
  active: boolean;
}) {
  const { pending } = useLinkStatus();
  // Pending wins: the tap being acknowledged matters more than which route the
  // router currently believes it is on.
  const lit = pending || active;

  return (
    <span
      className={`flex h-[var(--tabs-h)] flex-col items-center justify-center gap-1
                  px-1 text-[10px] font-medium sm:h-14 sm:px-4 sm:text-[11px]
                  ${lit ? "text-accent" : "text-muted"}`}
    >
      <Icon />
      {label}
      {/* A hairline under the tab while its page is on the way. It reserves no
          layout space, so nothing shifts when it appears or goes. */}
      <span
        aria-hidden
        className={`absolute inset-x-3 bottom-1 h-[2px] rounded-full bg-accent
                    transition-opacity duration-150 ${pending ? "opacity-70" : "opacity-0"}`}
      />
    </span>
  );
}

/**
 * Bottom tabs at every width. This is a phone app; on a desktop the bar simply
 * floats as a centred pill rather than becoming a different navigation model.
 */
export function BottomTabs() {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  /*
   * No tab bar on the login screen.
   *
   * Partly because navigation you cannot use is not navigation — every tab
   * there redirects straight back to this page. Mostly because these five
   * Links prefetch: a logged-out login screen was firing about fifteen
   * requests, every one of them answered with a 307, before the person had
   * typed anything. Nothing on this screen benefits from any of it.
   */
  // Same for the signed-out reset screens (reset-01).
  if (pathname === "/login" || pathname === "/forgot" || pathname === "/reset") return null;

  return (
    <nav
      aria-label="Main"
      /*
       * Hidden while any text field is focused (`.typing`, set by
       * KeyboardManager). Focus rather than a measured keyboard inset, because
       * when the browser shrinks the layout viewport for the keyboard the
       * measured inset is ~0 and an inset-driven rule never fires — leaving the
       * Done pill drawn on top of the Outfits tab.
       * Navigation is not what anyone needs mid-sentence, and this is 56px plus
       * the home-indicator inset — the largest single piece of screen the
       * keyboard was competing with. It also stops three fixed bars (this, a
       * sticky save button, and iOS's own autofill bar) stacking on the same
       * 150px.
       */
      className="fixed inset-x-0 bottom-0 z-40 border-t border-edge bg-canvas/90 backdrop-blur-xl
                 [html.typing_&]:pointer-events-none [html.typing_&]:opacity-0
                 sm:inset-x-auto sm:bottom-5 sm:left-1/2 sm:w-auto sm:-translate-x-1/2
                 sm:rounded-full sm:border sm:px-2 sm:shadow-lg"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="flex sm:gap-1">
        {LINKS.map(({ href, label, icon: Icon }) => {
          const active = isActive(href);
          return (
            <li key={href} className="relative flex-1 sm:flex-none">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                /*
                 * Auto, NOT `prefetch` (which means `prefetch={true}`).
                 *
                 * `prefetch={true}` is a *full* prefetch: it captures the
                 * rendered page including its data and keeps that copy for
                 * five minutes, even for a `force-dynamic` route. So the
                 * closet you tapped into was the closet as it stood when the
                 * tab happened to scroll into view — add two garments and the
                 * grid still showed one, while a category chip (a URL that was
                 * never prefetched) showed all three. That is the "All doesn't
                 * show all" bug: nothing was wrong with the query, the page
                 * was simply minutes old.
                 *
                 * Auto still prefetches everything that makes a tap feel
                 * instant — the route's JavaScript and its `loading.tsx`
                 * shell — and stops short of the data, which is the one part
                 * that must never be stale. Feedback is unchanged; only the
                 * data is fetched on tap.
                 */
                className="block active:opacity-60 active:scale-[0.97] transition-transform duration-75"
              >
                <TabBody Icon={Icon} label={label} active={active} />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function Glyph({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" className="size-[22px]" aria-hidden {...stroke}>
      {children}
    </svg>
  );
}

function HangerIcon() {
  return (
    <Glyph>
      <path d="M12 7a2 2 0 1 1 2-2" />
      <path d="M12 7v2l8 5.5a1.5 1.5 0 0 1-.9 2.7H4.9a1.5 1.5 0 0 1-.9-2.7L12 9" />
    </Glyph>
  );
}

function CameraIcon() {
  return (
    <Glyph>
      <path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2L8 5h8l1.5 2h2A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z" />
      <circle cx="12" cy="13" r="3.4" />
    </Glyph>
  );
}

function SparkIcon() {
  return (
    <Glyph>
      <path d="M12 3.5 13.7 9l5.5 1.7-5.5 1.7L12 18l-1.7-5.6L4.8 10.7 10.3 9z" />
      <path d="M18.6 16.6 19 18l1.4.4-1.4.4-.4 1.4-.4-1.4-1.4-.4 1.4-.4z" />
    </Glyph>
  );
}

function GridIcon() {
  return (
    <Glyph>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <path d="M13.5 17h7M17 13.5v7" />
    </Glyph>
  );
}

function StackIcon() {
  return (
    <Glyph>
      <path d="M12 3.5 21 8l-9 4.5L3 8z" />
      <path d="M3 12.5 12 17l9-4.5" />
      <path d="M3 17 12 21.5 21 17" />
    </Glyph>
  );
}
