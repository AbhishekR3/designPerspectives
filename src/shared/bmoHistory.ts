/**
 * What goes back to BMO as the earlier turns of a chat (pure; no Node or DOM imports). The chat uses it for a talk that is not
 * stored, the server for a stored conversation (`earlierTurns` in assistant/conversations.ts, Wave 33), so both send the same.
 */

import type { BmoCitedAnswer, BmoTurn } from "./types.js";

/** The latest earlier turns that fit the limits: at most `turns`, each cut to `turnChars`, `historyChars` together. */
export function historyToSend(turns: BmoTurn[], limits: { turns: number; turnChars: number; historyChars: number }): BmoTurn[] {
  const out: BmoTurn[] = [];
  let total = 0;
  for (let i = turns.length - 1; i >= 0 && out.length < limits.turns; i--) {
    let text = turns[i]!.text.trim();
    if (!text) continue;
    if (text.length > limits.turnChars) text = `${text.slice(0, limits.turnChars - 1)}…`;
    if (total + text.length > limits.historyChars) break;
    total += text.length;
    out.unshift({ role: turns[i]!.role, text });
  }
  return out;
}

/** What goes back to BMO as an earlier turn of its own: the shown statements (one per line), then its questions as "BMO asked: …". Held-back claims never go back. */
export function historyText(answer: BmoCitedAnswer): string {
  const lines = answer.shown.map((s) => s.text.replace(/\s+/g, " ").trim()).filter(Boolean);
  for (const u of answer.unknowns) {
    const q = u.replace(/\s+/g, " ").trim();
    if (q) lines.push(`BMO asked: ${q}`);
  }
  return lines.join("\n");
}
