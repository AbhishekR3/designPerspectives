import { useEffect, useState } from "react";

/** How long nothing changes before it is said. */
const PAUSE_MS = 1000;

/**
 * Says to a screen reader what a search or a filter came to, once and only when it has come to rest: what is on screen changes with every
 * letter. What it opened with is not said. `of`: what the text is about, such as what was typed: a new one is said also when the text is the same.
 */
export function SaidLater({ of, text, testId }: { of: string; text: string; testId: string }) {
  const now = JSON.stringify([of, text]);
  const [said, setSaid] = useState({ now, text: "" });
  useEffect(() => {
    if (said.now === now) return;
    const wait = window.setTimeout(() => setSaid({ now, text }), PAUSE_MS);
    return () => window.clearTimeout(wait);
  }, [now, text, said.now]);
  return (
    <span className="visually-hidden" role="status" data-testid={testId}>
      {said.now === now && said.text}
    </span>
  );
}
