"use client";

import { useEffect, useState, type RefObject } from "react";

const seenKey = "drive-mobile-assistant-intro";
let seenOnPage = false;

export function useMobileAssistantIntro(ref: RefObject<HTMLButtonElement | null>, expanded: boolean) {
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!hint) return;
    const timer = window.setTimeout(() => setHint(false), 5000);
    return () => window.clearTimeout(timer);
  }, [hint]);
  useEffect(() => {
    const button = ref.current;
    const map = button?.closest<HTMLElement>(".ride-map-area");
    const phone = map?.closest<HTMLElement>(".driver-phone");
    if (!button || !map || !phone || expanded || seenOnPage) return;
    try { if (sessionStorage.getItem(seenKey)) return; } catch { /* Storage may be disabled. */ }
    const mobile = matchMedia("(max-width: 880px), (pointer: coarse) and (max-height: 500px)");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let flight: Animation | undefined;

    function remember() {
      seenOnPage = true;
      try { sessionStorage.setItem(seenKey, "1"); } catch { /* The in-page flag still applies. */ }
    }
    function dismiss() {
      if (!mobile.matches) return;
      remember();
      flight?.cancel();
      observer.disconnect();
      setHint(false);
    }
    function land() {
      remember();
      setHint(true);
    }
    function start() {
      if (!mobile.matches || seenOnPage || flight) return;
      const orb = button?.querySelector<HTMLElement>(".voice-orb:has(svg)");
      if (!orb || !map || !orb.getClientRects().length) return;
      observer.disconnect();
      if (reduced.matches) { land(); return; }
      const area = map.getBoundingClientRect();
      const target = orb.getBoundingClientRect();
      const x = area.left + area.width / 2 - target.left - target.width / 2;
      const y = area.top + area.height / 2 - target.top - target.height / 2;
      flight = orb.animate([
        { transform: `translate(${x}px, ${y}px) scale(1.45)` },
        { transform: `translate(${x * .55}px, ${y * .55 - 16}px) scale(1.2)`, offset: .45 },
        { transform: "none" },
      ], { duration: 500, easing: "ease-in-out" });
      flight.onfinish = land;
    }
    // The avatar SVG loads asynchronously, after its button is already usable.
    const observer = new MutationObserver(start);
    observer.observe(button, { childList: true, subtree: true });
    start();
    mobile.addEventListener("change", start);
    reduced.addEventListener("change", dismiss);
    phone.addEventListener("pointerdown", dismiss, true);
    phone.addEventListener("keydown", dismiss, true);
    return () => {
      observer.disconnect();
      flight?.cancel();
      mobile.removeEventListener("change", start);
      reduced.removeEventListener("change", dismiss);
      phone.removeEventListener("pointerdown", dismiss, true);
      phone.removeEventListener("keydown", dismiss, true);
    };
  }, [ref, expanded]);
  return hint && !expanded;
}
