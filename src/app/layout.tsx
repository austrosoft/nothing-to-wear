import type { Metadata, Viewport } from "next";
import { BottomTabs } from "@/components/Nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "Clother",
  description: "Your closet, catalogued — and an AI that dresses you from it.",
  appleWebApp: {
    capable: true,
    title: "Clother",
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
        {children}
        <BottomTabs />
      </body>
    </html>
  );
}
