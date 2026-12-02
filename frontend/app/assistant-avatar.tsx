"use client";

import dynamic from "next/dynamic";
import { useId } from "react";

const animations = {
  idle: "idle",
  listening: "listening",
  transcribing: "reading",
  thinking: "idle",
  speaking: "streaming",
} as const;

export type AvatarState = keyof typeof animations;

const Character = dynamic(() => import("./drive-character"), { ssr: false });
const thinkingGaze = [0.35, 0.55] as const;

function ThinkingHand() {
  const shading = useId();
  return <svg className="voice-orb-hand" viewBox="0 0 40 40" aria-hidden="true">
    <defs>
      <linearGradient id={shading} x2=".45" y2="1">
        <stop stopColor="#91db33" />
        <stop offset="1" stopColor="#64ac20" />
      </linearGradient>
    </defs>
    <path fill={`url(#${shading})`} stroke="#548e22" strokeWidth="1.1" strokeLinejoin="round"
      d="M26 15 29 7Q30 3 33 4Q37 5 36 9L34 18Q38 21 37 27L36 32Q35 37 29 37L19 36Q13 35 13 32Q13 31 14 30Q10 29 11 26Q11 24 13 23L6 21Q2 20 3 17Q3 14 7 14L24 17Q25 17 26 15Z" />
    <path d="m14 23 6 1m-6 6 5 1" fill="none" stroke="#589923" strokeWidth="1.2" strokeLinecap="round" />
  </svg>;
}

export function AssistantAvatar({ state = "idle", large = false, paused = false }: {
  state?: AvatarState; large?: boolean; paused?: boolean;
}) {
  const processing = state === "transcribing" || state === "thinking";

  return <span className="voice-orb" data-avatar-state={state} aria-hidden="true">
    <Character state={animations[state]} lookAt={!paused && processing ? thinkingGaze : undefined}
      size={large ? 180 : 42} style={{ width: "100%", height: "100%" }}
      paused={paused} settleAfterMs={state === "thinking" ? 500 : state === "idle" ? 3500 : 0} />
    {!paused && state === "listening" &&
      <svg className="voice-orb-waves" viewBox="0 0 100 100" fill="none" aria-hidden="true">
        <path d="M7 39Q0 49 5 59 M13 43Q8 50 11 56" stroke="#426f30" strokeWidth="3.6" strokeLinecap="round" />
      </svg>}
    {state === "thinking" && <ThinkingHand />}
  </span>;
}
