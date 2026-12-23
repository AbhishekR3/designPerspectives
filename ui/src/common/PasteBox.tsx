/**
 * The paste box (Wave 25b): the prompt as one block to copy, its size against the chat app limit the person sets, the kind of
 * chat app they use (remembered, so the steps shown match it), and the named problem of a pasted reply that cannot be used.
 * Everything here stays in this browser (localStorage); nothing is sent anywhere.
 */

import { useState } from "react";
import { BMO_CHAT_APP_KEY, BMO_CHAT_LIMIT_KEY, storage } from "../preferences";
import { CopyButton } from "./CopyButton";

export type ChatApp = "agent" | "chat";

/** The kind of chat app, remembered on this machine: "agent" reads files itself, "chat" is a chat app that gets the prompt pasted. */
export function useChatApp(): [ChatApp, (a: ChatApp) => void] {
  const [app, set] = useState<ChatApp>(() => (storage.get(BMO_CHAT_APP_KEY) === "chat" ? "chat" : "agent"));
  return [
    app,
    (a) => {
      storage.set(BMO_CHAT_APP_KEY, a);
      set(a);
    },
  ];
}

/** The chat app limit in tokens, or null when not set. */
export function useChatLimit(): [number | null, string, (v: string) => void] {
  const [text, setText] = useState<string>(() => storage.get(BMO_CHAT_LIMIT_KEY) ?? "");
  const n = Number(text);
  return [
    text.trim() && Number.isFinite(n) && n > 0 ? Math.floor(n) : null,
    text,
    (v) => {
      const clean = v.replace(/[^\d]/g, "");
      storage.set(BMO_CHAT_LIMIT_KEY, clean);
      setText(clean);
    },
  ];
}

const sizeKb = (s: string): string => `${(new Blob([s]).size / 1024).toFixed(1)} KB`;

/** "Copy the prompt" as one block, with its size and the limit field. `t` makes the test IDs. */
export function PromptBlock({ prompt, estTokens, modelLimit, t }: { prompt: string; estTokens: number; modelLimit: number | null; t: (s: string) => string }) {
  const [chatLimit, limitText, setLimit] = useChatLimit();
  // The smaller of the two counts: the chat app's, typed here, and what fits the model's window (from the preview).
  const fromModel = modelLimit !== null && (chatLimit === null || modelLimit < chatLimit);
  const limit = fromModel ? modelLimit : chatLimit;
  const over = limit !== null && estTokens > limit;
  return (
    <div className="prompt-block" data-testid={t("prompt-block")}>
      <div className="row wrap">
        <CopyButton text={prompt} label="Copy the prompt" testId={t("copy-prompt")} />
        <span className="muted small" data-testid={t("prompt-size")}>
          about {estTokens.toLocaleString()} tokens · {sizeKb(prompt)}
          {limit === null ? " · limit not set" : ` · limit ${limit.toLocaleString()} (${fromModel ? "from the model's context window" : "your chat app limit"})`}
        </span>
        <label className="small">
          Chat app limit (tokens) <input type="text" inputMode="numeric" size={8} value={limitText} placeholder="not set" onChange={(e) => setLimit(e.target.value)} data-testid={t("chat-limit")} />
        </label>
      </div>
      {over && (
        <p className="error-text small" role="alert" data-testid={t("chat-limit-warning")}>
          This prompt is larger than {fromModel ? "what fits the model's context window" : "your chat app limit"} ({limit.toLocaleString()} tokens): it may be cut off or refused. Pick a smaller
          diagram or a shorter question{fromModel ? "." : ", or raise the limit if your chat app takes more."}
        </p>
      )}
    </div>
  );
}

/** The named problem of a pasted reply, with the sentence to paste back to the chat app. */
export function PasteProblem({ problem, message, pasteBack, t }: { problem: string; message: string; pasteBack: string | null; t: (s: string) => string }) {
  return (
    <div className="paste-problem" data-testid={t("paste-problem")} data-problem={problem}>
      <p className="error-text" role="alert">
        {message}
      </p>
      {pasteBack && <CopyButton text={pasteBack} label="Copy this message for the chat app" testId={t("paste-copy-back")} />}
    </div>
  );
}
