"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Order matters: this is also the bottom tab order on a phone. */
const LINKS = [
  { href: "/closet", label: "Closet", icon: HangerIcon },
  { href: "/add", label: "Add", icon: CameraIcon },
  { href: "/stylist", label: "Stylist", icon: SparkIcon },
  { href: "/build", label: "Build", icon: GridIcon },
  { href: "/outfits", label: "Outfits", icon: StackIcon },
];

export function TopNav() {
  const active = useActive();
  return (
    <nav className="mx-auto flex max-w-6xl items-center gap-1 px-4 py-3">
      <Link href="/closet" className="mr-auto text-lg font-semibold tracking-tight">
        Clother
      </Link>
      <div className="hidden items-center gap-1 sm:flex">
        {LINKS.map(({ href, label }) => (
          <Link
            key={href}
            href={href}
            aria-current={active(href) ? "page" : undefined}
            className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
              active(href) ? "bg-sunk text-ink" : "text-muted hover:bg-sunk hover:text-ink"
            }`}
          >
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

/**
 * Thumb-reachable tabs, phone only. The app is used standing in front of a
 * wardrobe with a phone in one hand, so navigation belongs at the bottom.
 */
export function BottomTabs() {
  const active = useActive();
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-20 border-t border-edge bg-canvas/95 backdrop-blur sm:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="flex">
        {LINKS.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={active(href) ? "page" : undefined}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium transition-colors ${
              active(href) ? "text-accent" : "text-muted"
            }`}
          >
            <Icon />
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

/** `/closet/abc` should light up the Closet tab, but `/` must not light up all of them. */
function useActive() {
  const pathname = usePathname();
  return (href: string) => pathname === href || pathname.startsWith(`${href}/`);
}

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden {...stroke}>
      {children}
    </svg>
  );
}

function HangerIcon() {
  return (
    <Icon>
      <path d="M12 7a2 2 0 1 1 2-2" />
      <path d="M12 7v2l8 5.5a1.5 1.5 0 0 1-.9 2.7H4.9a1.5 1.5 0 0 1-.9-2.7L12 9" />
    </Icon>
  );
}

function CameraIcon() {
  return (
    <Icon>
      <path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2L8 5h8l1.5 2h2A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z" />
      <circle cx="12" cy="13" r="3.5" />
    </Icon>
  );
}

function SparkIcon() {
  return (
    <Icon>
      <path d="M12 3.5 13.7 9l5.5 1.7-5.5 1.7L12 18l-1.7-5.6L4.8 10.7 10.3 9z" />
      <path d="M18.5 16.5 19 18l1.5.5L19 19l-.5 1.5L18 19l-1.5-.5L18 18z" />
    </Icon>
  );
}

function GridIcon() {
  return (
    <Icon>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <path d="M13.5 17h7M17 13.5v7" />
    </Icon>
  );
}

function StackIcon() {
  return (
    <Icon>
      <path d="M12 3.5 21 8l-9 4.5L3 8z" />
      <path d="M3 12.5 12 17l9-4.5" />
      <path d="M3 17 12 21.5 21 17" />
    </Icon>
  );
}
