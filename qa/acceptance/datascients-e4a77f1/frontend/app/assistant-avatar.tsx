"use client";

import dynamic from "next/dynamic";

const animations = {
  idle: "idle",
  listening: "listening",
  transcribing: "reading",
  thinking: "curious",
  speaking: "streaming",
} as const;

export type AvatarState = keyof typeof animations;

const Character = dynamic(() => import("./drive-character"), { ssr: false });

export function AssistantAvatar({ state = "idle", large = false, paused = false }: {
  state?: AvatarState; large?: boolean; paused?: boolean;
}) {
  return <span className="voice-orb" data-avatar-state={state} aria-hidden="true">
    <Character state={animations[state]} face={state === "speaking" ? "happy" : undefined}
      size={large ? 180 : 42} style={{ width: "100%", height: "100%" }}
      paused={paused} settleAfterMs={state === "idle" ? 3500 : 0} />
  </span>;
}
