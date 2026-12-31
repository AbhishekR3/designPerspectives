/**
 * Claude Code as a way to an LLM (COD-20), the first of the Connect an LLM card: one press finds the `claude` program on the computer that runs dP, asks
 * it one tiny question and, when that works, writes the settings (`POST /api/bmo/claude`). When it does not, it says why and nothing was changed.
 */

import { useEffect, useRef, useState } from "react";
import { CLAUDE_ADDS } from "../../../src/shared/claudeWords";
import { api } from "../api";
import type { BmoClaude } from "../types";
import { bmoStatusChanged, routeSaved } from "./bmoConnect";
import { errorMessage, notify } from "./notify";

/** "Claude Code (Claude Max)", for a sentence. */
export const claudeName = (c: Pick<BmoClaude, "plan">): string => (c.plan ? `Claude Code (${c.plan})` : "Claude Code");

export function ConnectClaude({ admin, onReady }: { admin: boolean; onReady(): void }) {
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  // The answer can take a minute, and the card can be gone by then: what the person did meanwhile stays as it is.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const connect = async () => {
    if (busy) return;
    setBusy(true);
    setWhy(null);
    try {
      const c = await api.bmoClaude(true);
      if (!c.connected) return setWhy(c.reason);
      if (here.current) routeSaved(c.connected);
      // Without a plan the runs can cost money, which its reason says.
      notify.success(`BMO uses ${claudeName(c)} now.${c.plan ? "" : ` ${c.reason}`}`);
      bmoStatusChanged();
      if (here.current) onReady();
    } catch (e) {
      setWhy(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <strong>Claude Code on this computer</strong> — BMO answers with your own Claude plan, and there is no key to store. dP asks the claude program here, which sends each prompt to Anthropic.{" "}
      {CLAUDE_ADDS}
      {admin ? (
        <div>
          {/* Never `disabled`: it keeps the focus while dP looks. */}
          <button className="primary" onClick={() => void connect()} aria-disabled={busy || undefined} aria-busy={busy || undefined} data-testid="bmo-connect-use-claude">
            Use Claude Code
          </button>
          <span className="muted small" role="status" data-testid="bmo-connect-claude-busy">
            {busy && " Looking for it, then asking it one tiny question…"}
          </span>
          {why && (
            <p className="error-text small" role="alert" data-testid="bmo-connect-claude-why">
              {why}
            </p>
          )}
        </div>
      ) : (
        <>
          {" "}
          <span className="muted small">Someone who may change BMO&apos;s settings can connect it.</span>
        </>
      )}
    </>
  );
}
