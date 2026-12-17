import { useEffect, useRef, useState } from "react";
import type { SessionUser } from "../types";

/**
 * Who is signed in: name and role in the top bar; a click opens a small menu with what the role can do and
 * Sign out. The role's name comes from the server (`roleName`, else the role id); `viewOnly` marks a person who cannot change anything here
 * (also a read-only server, whatever the users file says).
 */
export function UserChip({ me, viewOnly, onSignOut }: { me: SessionUser; viewOnly: boolean; onSignOut(): void }) {
  const label = me.roleName ?? me.role;
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpen(false));
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  return (
    <span className="user-chip-wrap" ref={wrap}>
      {viewOnly && (
        <span className="view-only-badge" title="You can look at everything but not change it" data-testid="view-only">
          View only
        </span>
      )}
      <button className="ghost user-chip" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} title={`${me.name} (${label})`} data-testid="user-chip">
        <span className="user-name">{me.name}</span>
        <span className={`role-badge ${me.role}`} data-testid="user-role">
          {label}
        </span>
      </button>
      {open && (
        <div className="float user-menu" role="menu" data-testid="user-menu">
          <p data-testid="user-menu-who">
            Signed in as <strong>{me.name}</strong> ({label})
          </p>
          <p className="muted small">{viewOnly ? "You can look at everything but not change it." : "What your role allows is set per project (People and permissions)."}</p>
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
            data-testid="sign-out"
          >
            Sign out
          </button>
        </div>
      )}
    </span>
  );
}
