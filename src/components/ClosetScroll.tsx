"use client";

import { useEffect } from "react";

/**
 * Coming back from a garment puts the closet where she left it, not at the top
 * ("if you scroll down and you go back, it goes back to the beginning").
 *
 * The chevron is a fresh navigation, which Next scrolls to the top, and a save
 * refreshes the router cache, so neither the browser nor Next restores it.
 * So the closet remembers its own position per URL — search and filters
 * included — when a card is tapped, and puts it back on the next visit to that
 * same URL. Once only: a later tap on the Closet tab starts at the top again.
 */
const KEY = "closet.scroll";

export default function ClosetScroll() {
  useEffect(() => {
    const here = location.pathname + location.search;
    let saved: { url: string; y: number } | null = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
      sessionStorage.removeItem(KEY);
    } catch {}
    if (saved && saved.url === here && saved.y > 0) {
      const y = saved.y;
      // The grid streams in; try again until the page is tall enough.
      let tries = 0;
      const put = () => {
        window.scrollTo(0, y);
        if (Math.abs(window.scrollY - y) > 4 && tries++ < 20) setTimeout(put, 50);
      };
      requestAnimationFrame(put);
    }

    const remember = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href^="/closet/"]');
      if (!a) return;
      try {
        sessionStorage.setItem(KEY, JSON.stringify({ url: here, y: window.scrollY }));
      } catch {}
    };
    document.addEventListener("click", remember, true);
    return () => document.removeEventListener("click", remember, true);
  }, []);
  return null;
}
