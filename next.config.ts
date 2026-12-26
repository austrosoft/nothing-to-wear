import { execSync } from "node:child_process";
import os from "node:os";
import type { NextConfig } from "next";

/**
 * Every private IPv4 address this machine answers on.
 *
 * Next blocks cross-origin requests to dev assets, and only allows `localhost`
 * plus the hostname the server started with. A phone reaching the dev server at
 * `http://192.168.1.108:3000` is therefore refused the JavaScript bundles: the
 * page renders from server HTML, the camera still opens because a label and a
 * file input need no script — and nothing else works, because React never
 * loaded. It looks exactly like a broken camera.
 */
function lanOrigins() {
  const addresses = Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === "IPv4" && !a.internal)
    .map((a) => a!.address);

  return [
    // Loopback by literal IP: the implicit allowance covers the hostname
    // "localhost", not 127.0.0.1, and `next dev -H 0.0.0.0` means the start
    // hostname is neither of them.
    ...new Set([
      "localhost",
      "127.0.0.1",
      ...addresses,
      // A safety net for when DHCP hands this machine a new address and the
      // server has not been restarted. One `*` stands for one label, which is
      // how these read against a dotted IP. Deliberately only the two
      // unambiguous private ranges — 172.16/12 cannot be expressed without
      // also matching public 172 space.
      "10.*.*.*",
      "192.168.*.*",
    ]),
  ];
}

/**
 * A build stamp you can read on the device. Chasing a bug that was already
 * fixed — because the phone is showing a cached page from three commits ago —
 * costs more time than any bug does, so every page prints what it is running.
 */
function buildStamp() {
  /*
   * AN EXPLICIT `CLOTHER_VERSION` WINS, and the visual baselines are why it
   * has to. `PageHeader` prints this stamp at the foot of every page, so a
   * baseline screenshot taken against a real commit hash differs on every
   * single commit — which would make the whole visual suite cry wolf within a
   * day, and a suite nobody trusts catches nothing. `npm run visual:server`
   * pins it; see scripts/visual.mjs.
   */
  const explicit = process.env.CLOTHER_VERSION?.trim();
  if (explicit) return explicit;

  /*
   * A deploy platform builds from a tarball, not a git checkout, so `git
   * rev-parse` fails there and the stamp read "nogit" in production — which is
   * the one place it matters. Chasing "is the fix actually live?" without an
   * answer cost real time today, twice.
   *
   * Railway injects the commit it built from; other platforms use the names
   * below. Fall back to git only when none of them is present, which is the
   * local case.
   */
  const fromPlatform =
    process.env.RAILWAY_GIT_COMMIT_SHA ??
    process.env.VERCEL_GIT_COMMIT_SHA ??
    process.env.GITHUB_SHA ??
    process.env.SOURCE_COMMIT;
  if (fromPlatform) {
    const started = new Date().toISOString().replace("T", " ").slice(5, 16);
    return `${fromPlatform.slice(0, 7)} · ${started}`;
  }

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
  /*
   * Resolved by Node at runtime rather than bundled at build time.
   *
   * It ships ~130MB of model weights, which have no business going through a
   * bundler. What makes the dependency genuinely optional is the
   * `turbopackOptional` comment in model-cutout.ts, not this — this just keeps
   * the weights out of the build output.
   */
  serverExternalPackages: ["@imgly/background-removal-node"],

  // Without this the phone gets HTML but no JavaScript. See lanOrigins().
  allowedDevOrigins: lanOrigins(),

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
  poweredByHeader: false,

  async headers() {
    // Production should cache normally; this is purely to stop a phone serving
    // yesterday's page while you are testing today's fix.
    if (process.env.NODE_ENV === "production") {
      // sec-01: the headers a public URL should carry. Nothing here embeds the
      // app in a frame, so DENY costs nothing and closes clickjacking; HSTS
      // because the only way in is HTTPS (Railway); nosniff for the image
      // route, which serves bytes people uploaded.
      return [
        {
          source: "/:path*",
          headers: [
            { key: "Strict-Transport-Security", value: "max-age=31536000" },
            { key: "X-Frame-Options", value: "DENY" },
            { key: "X-Content-Type-Options", value: "nosniff" },
            { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
            // sec-02: a private app has nothing for a search engine, and
            // frame-ancestors is the modern form of X-Frame-Options.
            { key: "X-Robots-Tag", value: "noindex, nofollow" },
            { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          ],
        },
      ];
    }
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
