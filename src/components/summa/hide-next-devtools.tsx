"use client";

import { useEffect } from "react";

/**
 * El badge «N / Insights» de Next.js DevTools usa Shadow DOM.
 * Además del CSS sobre `nextjs-portal`, lo removemos del DOM en desarrollo.
 */
export function HideNextDevtools() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;

    const remove = () => {
      document.querySelectorAll("nextjs-portal").forEach((node) => {
        node.remove();
      });
    };

    remove();
    const observer = new MutationObserver(remove);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return null;
}
