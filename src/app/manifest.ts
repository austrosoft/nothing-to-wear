import type { MetadataRoute } from "next";

/**
 * Added to the home screen, iOS runs the app standalone — no address bar, no
 * toolbar, which is roughly 120px of a 932px screen given back to the wardrobe.
 * That is the intended way to use Clother on a phone.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Clother",
    short_name: "Clother",
    description: "Your closet, catalogued — and an AI that dresses you from it.",
    start_url: "/closet",
    display: "standalone",
    orientation: "portrait",
    background_color: "#faf8f5",
    theme_color: "#faf8f5",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
