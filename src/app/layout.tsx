import type { Metadata, Viewport } from "next";
import { BottomTabs } from "@/components/Nav";
import KeyboardManager from "@/components/KeyboardManager";
import ProgressBar from "@/components/ProgressBar";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nothing to Wear",
  description: "Your closet, catalogued — and an AI that dresses you from it.",
  appleWebApp: {
    capable: true,
    title: "Nothing to Wear",
    // The status bar text sits over our own canvas colour in standalone mode.
    statusBarStyle: "default",
  },
  icons: { apple: "/apple-icon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Without viewport-fit: cover every env(safe-area-inset-*) resolves to 0, and
  // the tab bar ends up under the home indicator on every notched iPhone.
  viewportFit: "cover",
  /*
   * Ask the browser to shrink the layout viewport when the keyboard opens.
   *
   * By default iOS overlays the keyboard on the visual viewport and leaves the
   * layout viewport at full height, so `dvh`, `vh` and `position: fixed` all
   * keep measuring the whole screen — a sheet at 88dvh keeps its bottom third
   * underneath the keyboard, unreachable, which is what "I can't scroll" meant.
   *
   * Support is uneven, so `useKeyboardInset` publishes --kb from
   * visualViewport as well. This costs one line and degrades to today's
   * behaviour where it is not honoured.
   */
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf8f5" },
    { media: "(prefers-color-scheme: dark)", color: "#16140f" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Extensions inject attributes (password managers, remote-desktop and
    // form-filling tools add things like __gcruniqueid) into the markup before
    // React hydrates, which React then reports as a server/client mismatch.
    // It is not ours and nothing is broken by it.
    //
    // suppressHydrationWarning only covers THIS element's own attributes and
    // text, not its descendants, so an extension that decorates a <form> or an
    // <input> still warns in dev. There is no root-level switch for that; the
    // warning is dev-only and harmless, and scattering the prop over every
    // form control to silence someone else's extension is not worth it.
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh antialiased">
        {/*
          No app-name bar. On a phone the tab bar already says where you are,
          and a second row of chrome costs a row of garments. Each page renders
          its own compact <PageHeader/> instead.
        */}
        {/*
          What the closet still owes her, above whatever page she is on.
          Renders nothing when there is nothing outstanding, which is almost
          always — a permanent strip saying "all done" would cost a row of
          garments forever. In normal flow rather than sticky: PageHeader is
          already sticky top-0, and stacking a second sticky layer means
          threading its height through that offset for a bar that is usually
          not there.
        */}
        <ProgressBar />
        {children}
        {/* Keyboard behaviour is app-wide on purpose: a field you can escape on
            one screen and not another is exactly the guessing this removes. */}
        <KeyboardManager />
        <BottomTabs />
      </body>
    </html>
  );
}
