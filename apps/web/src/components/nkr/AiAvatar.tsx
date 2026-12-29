import { FlaskConicalIcon, UserIcon, UsersIcon } from "lucide-react";
import { useId } from "react";

import { ClaudeAI, OpenAI } from "../Icons";
import { cn } from "../../lib/utils";

export type Speaker = "claude" | "chatgpt" | "gemini" | "tests" | "you" | "system";

/** Gemini's four-point spark, in its blue-to-violet gradient. */
function GeminiMark(props: { readonly className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 24 24" className={props.className} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#4f8df7" />
          <stop offset="0.55" stopColor="#7b6cf6" />
          <stop offset="1" stopColor="#d56ad3" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${id})`}
        d="M12 0C12.6 6.4 17.6 11.4 24 12C17.6 12.6 12.6 17.6 12 24C11.4 17.6 6.4 12.6 0 12C6.4 11.4 11.4 6.4 12 0Z"
      />
    </svg>
  );
}

const TILE: Record<Speaker, string> = {
  claude: "bg-[#d97757]/15 ring-[#d97757]/30",
  chatgpt: "bg-foreground text-background ring-foreground/20",
  gemini: "bg-indigo-500/10 ring-indigo-500/25",
  tests: "bg-violet-500/15 text-violet-600 ring-violet-500/25 dark:text-violet-300",
  you: "bg-primary text-primary-foreground ring-primary/30",
  system: "bg-muted text-muted-foreground ring-border",
};

/** The round badge of whoever speaks in a Conseil: the AI's own logo, or a plain icon. */
export function AiAvatar(props: { readonly speaker: Speaker; readonly size?: "sm" | "lg" }) {
  const large = props.size === "lg";
  const mark = large ? "size-6" : "size-4";
  return (
    <div
      className={cn(
        "grid shrink-0 place-items-center rounded-full ring-1",
        large ? "size-12" : "size-8",
        TILE[props.speaker],
      )}
      aria-hidden
    >
      {props.speaker === "claude" ? <ClaudeAI className={mark} /> : null}
      {props.speaker === "chatgpt" ? <OpenAI className={mark} /> : null}
      {props.speaker === "gemini" ? <GeminiMark className={mark} /> : null}
      {props.speaker === "tests" ? <FlaskConicalIcon className={mark} /> : null}
      {props.speaker === "you" ? <UserIcon className={mark} /> : null}
      {props.speaker === "system" ? <UsersIcon className={mark} /> : null}
    </div>
  );
}

/** Claude, ChatGPT and Gemini side by side: the Conseil at a glance. */
export function CouncilMarks(props: { readonly size?: "sm" | "lg" }) {
  return (
    <div className="flex -space-x-2">
      {(["claude", "chatgpt", "gemini"] as const).map((speaker) => (
        <div key={speaker} className="rounded-full bg-background">
          <AiAvatar speaker={speaker} {...(props.size ? { size: props.size } : {})} />
        </div>
      ))}
    </div>
  );
}
