"use client";

import { useEffect } from "react";

export function PwaRegistrar(): null {
  useEffect(() => {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Non-blocking PWA service worker registration
      });
    }
  }, []);
  return null;
}
