import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: {
    // Default is bottom-left, which sits directly on top of the first tab in
    // the phone tab bar — and the phone is the primary way this app is used.
    position: "bottom-right",
  },
};

export default nextConfig;
