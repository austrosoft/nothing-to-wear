import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /*
   * Off, not repositioned. On a 430px phone every corner has a control under
   * it — the tab bar owns both bottom corners, the page header owns top-left
   * (title or back chevron) and top-right (its action) — so the floating
   * indicator always covers something you need to tap, and dev mode on a phone
   * is exactly how this app is used. Compile and runtime errors still surface.
   */
  devIndicators: false,
};

export default nextConfig;
