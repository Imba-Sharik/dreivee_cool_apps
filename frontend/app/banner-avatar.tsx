"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AssistantAvatar } from "./assistant-avatar";

type Flight = { workspace: HTMLElement; style: CSSProperties };

export function BannerAvatar() {
  const source = useRef<HTMLSpanElement>(null);
  const [flight, setFlight] = useState<Flight | null>(null);
  const [landed, setLanded] = useState(false);

  useEffect(() => {
    const workspace = flight?.workspace ?? source.current?.closest(".demo-workspace");
    if (!workspace || landed) return;
    const skip = () => setLanded(true);
    const usePhone = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".driver-phone")) skip();
    };
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motion.matches) skip();
    motion.addEventListener("change", skip);
    workspace.addEventListener("pointerdown", usePhone, true);
    workspace.addEventListener("focusin", usePhone);
    if (flight) window.addEventListener("resize", skip);
    return () => {
      motion.removeEventListener("change", skip);
      workspace.removeEventListener("pointerdown", usePhone, true);
      workspace.removeEventListener("focusin", usePhone);
      window.removeEventListener("resize", skip);
    };
  }, [flight, landed]);

  function fly() {
    const banner = source.current;
    const workspace = banner?.closest<HTMLElement>(".demo-workspace");
    const target = workspace?.querySelector<HTMLElement>('.assistant-entry[aria-expanded="false"] .voice-orb');
    if (!banner || !workspace || !target?.getClientRects().length) {
      setLanded(true);
      return;
    }
    const from = banner.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    const origin = workspace.getBoundingClientRect();
    setFlight({ workspace, style: {
      left: from.left - origin.left,
      top: from.top - origin.top,
      width: from.width,
      height: from.height,
      "--flight-x": `${to.left - from.left + (to.width - from.width) / 2}px`,
      "--flight-y": `${to.top - from.top + (to.height - from.height) / 2}px`,
      "--flight-scale": to.width / from.width,
    } as CSSProperties });
  }

  if (landed) return null;
  if (flight) return createPortal(
    <span className="avatar-flight" aria-hidden="true" style={flight.style}
      onAnimationEnd={event => { if (event.animationName === "avatar-land") setLanded(true); }}>
      <AssistantAvatar large paused />
    </span>, flight.workspace);
  return <span className="banner-avatar" ref={source}
    onAnimationEnd={event => { if (event.animationName === "banner-sway") fly(); }}>
    <AssistantAvatar large paused />
  </span>;
}
