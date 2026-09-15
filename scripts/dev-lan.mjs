#!/usr/bin/env node
/**
 * Dev server bound to every interface, plus the LAN URL and a QR code so you
 * can photograph your closet with your phone and have it land in the app.
 *
 * Both devices must be on the same network. If the page doesn't load, the usual
 * culprit is a host firewall blocking the port, not the server.
 */
import { execSync, spawn } from "node:child_process";
import os from "node:os";
import qrcode from "qrcode-terminal";

/** Same stamp the app prints on every page, so the two can be compared. */
function version() {
  try {
    const sha = execSync("git rev-parse --short HEAD", {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
    const dirty = execSync("git status --porcelain", {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
    return dirty ? `${sha}+ (uncommitted changes)` : sha;
  } catch {
    return "unknown";
  }
}

const port = process.env.PORT ?? "3000";

/** Private IPv4 addresses on non-internal interfaces, most likely first. */
function lanAddresses() {
  return Object.entries(os.networkInterfaces())
    .flatMap(([name, addrs]) => (addrs ?? []).map((a) => ({ ...a, name })))
    .filter((a) => a.family === "IPv4" && !a.internal)
    .filter((a) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))
    // Wi-Fi interfaces are the ones a phone can reach; prefer them over docker0 et al.
    .sort((a, b) => score(b.name) - score(a.name))
    .map((a) => ({ address: a.address, name: a.name }));
}

function score(name) {
  if (/^(wl|wlan|wifi|en0|Wi-Fi)/i.test(name)) return 2;
  if (/^(docker|br-|veth|virbr|tun|tap)/i.test(name)) return -1;
  return 1;
}

const addresses = lanAddresses();

const child = spawn("npx", ["next", "dev", "-H", "0.0.0.0", "-p", port], {
  stdio: "inherit",
  env: process.env,
});

// Print after Next's own banner so the QR code is the last thing on screen.
setTimeout(() => {
  const bar = "─".repeat(52);
  console.log(`\n${bar}`);
  console.log(`  Build     ${version()}`);
  console.log(`  Local     http://localhost:${port}`);

  if (!addresses.length) {
    console.log("  Network   no LAN address found — are you on Wi-Fi?");
    console.log(`${bar}\n`);
    return;
  }

  const primary = `http://${addresses[0].address}:${port}`;
  console.log(`  Network   ${primary}  (${addresses[0].name})`);
  for (const extra of addresses.slice(1)) {
    console.log(`            http://${extra.address}:${port}  (${extra.name})`);
  }
  console.log(`${bar}`);
  console.log("  Scan to open on your phone:\n");
  qrcode.generate(primary, { small: true });
  console.log(`${bar}`);
  console.log("  The same build stamp prints at the foot of every page —");
  console.log("  if the phone shows an older one, it is serving a cached page.");
  console.log(`${bar}\n`);
}, 2500);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code) => process.exit(code ?? 0));
