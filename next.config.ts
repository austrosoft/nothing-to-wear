import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: {
    // Every bottom corner sits on a tab in the phone tab bar, and dev mode on
    // a phone is exactly how this app is used. Top-right is the only corner
    // with no tap target under it.
    position: "top-right",
  },
};

export default nextConfig;
