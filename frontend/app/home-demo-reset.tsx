"use client";

import { RotateCcw } from "lucide-react";
import { resetHomeDemoLog } from "./demo-log";
import { resetPreferenceProfile } from "./preference-profile";

export const homeDemoSessionKey = "drive-demo-ride";

export function restartHomeDemo() {
  resetHomeDemoLog(sessionStorage.getItem(homeDemoSessionKey));
  sessionStorage.removeItem(homeDemoSessionKey);
  resetPreferenceProfile();
  window.location.reload();
}

export function HomeDemoReset({ mobile = false }: { mobile?: boolean }) {
  return <button type="button" className="docs-link home-demo-restart" data-mobile={mobile}
    onClick={restartHomeDemo}>
    <RotateCcw size={15} aria-hidden="true" />
    Начать заново
  </button>;
}
