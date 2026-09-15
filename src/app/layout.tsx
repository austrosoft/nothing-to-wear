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
    <html lang="en">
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
