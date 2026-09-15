import type { Metadata, Viewport } from "next";
import { BottomTabs, TopNav } from "@/components/Nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "Clother",
  description: "Your closet, catalogued — and an AI that dresses you from it.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The app is used one-handed while photographing a wardrobe.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf8f5" },
    { media: "(prefers-color-scheme: dark)", color: "#16140f" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh antialiased">
        <header className="sticky top-0 z-10 border-b border-edge bg-canvas/85 backdrop-blur">
          <TopNav />
        </header>
        {/* Bottom padding clears the phone tab bar; sm:pb-6 drops it on desktop. */}
        <main className="mx-auto max-w-6xl px-4 pb-24 pt-6 sm:pb-10">{children}</main>
        <BottomTabs />
      </body>
    </html>
  );
}
