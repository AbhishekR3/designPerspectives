/** The Help button of the pages of the server, beside the bell, with the card it opens: the same one as above a diagram, without what is only about diagrams. */

import { useCallback, useEffect, useState } from "react";
import { HelpCard } from "../common/HelpCard";
import { Icon } from "../common/icons";
import { dialogOpen, isTyping, plainInput } from "../panels/formParts";

export function HubHelp({ dp }: { dp?: string }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  // The same key as in a project (hooks/useShortcuts.ts).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (dialogOpen() || (isTyping(e.target) && !plainInput(e.target))) return;
      e.preventDefault();
      setOpen((o) => !o);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <button className={`float-btn icon${open ? " on" : ""}`} onClick={() => setOpen(!open)} aria-label="Help" aria-expanded={open} title="Help (?)" data-testid="help" data-help-button>
        <Icon name="help" />
      </button>
      {open && <HelpCard onClose={close} at="server" dp={dp} />}
    </>
  );
}
