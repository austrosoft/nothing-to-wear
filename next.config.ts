import { execSync } from "node:child_process";
import type { NextConfig } from "next";

/**
 * A build stamp you can read on the device. Chasing a bug that was already
 * fixed — because the phone is showing a cached page from three commits ago —
 * costs more time than any bug does, so every page prints what it is running.
 */
function buildStamp() {
  let sha = "nogit";
  try {
    sha = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
    const dirty = execSync("git status --porcelain", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
    // An uncommitted tree is a different build from the commit it sits on.
    if (dirty) sha += "+";
  } catch {
    /* not a git checkout — the timestamp below still identifies the build */
  }
  const started = new Date().toISOString().replace("T", " ").slice(5, 16);
  return `${sha} · ${started}`;
}

const nextConfig: NextConfig = {
  env: {
    // Inlined into the client bundle, so the browser reports the build it
    // actually loaded rather than the one the server is running.
    CLOTHER_VERSION: buildStamp(),
  },

  /*
   * Off, not repositioned. On a 430px phone every corner has a control under
   * it — the tab bar owns both bottom corners, the page header owns top-left
   * (title or back chevron) and top-right (its action) — so the floating
   * indicator always covers something you need to tap, and dev mode on a phone
   * is exactly how this app is used. Compile and runtime errors still surface.
   */
  devIndicators: false,

  async headers() {
    // Production should cache normally; this is purely to stop a phone serving
    // yesterday's page while you are testing today's fix.
    if (process.env.NODE_ENV === "production") return [];
    return [
      {
        // Everything except the image renditions, which are content-addressed
        // and immutable — re-fetching every thumbnail on every render would
        // make the closet crawl over a LAN for no benefit.
        source: "/:path((?!api/images/).*)",
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0, must-revalidate" },
          { key: "Pragma", value: "no-cache" },
        ],
      },
    ];
  },
};

export default nextConfig;
