import { useId, useRef, useState } from "react";
import { ROLE_HIDES } from "../../../src/shared/hidingWords";
import { heldGroups } from "../../../src/shared/roleWords";
import type { Permission, SessionUser } from "../types";
import { useDismiss } from "./useDismiss";
import { HeldList, WhatCanDoDialog } from "./WhatCanDo";

/**
 * Who is signed in: name and role in the top bar; a click opens a small menu with what the role can do and
 * Sign out. The role's name comes from the server (`roleName`, else the role id); `viewOnly` marks a person who cannot change anything here
 * (also a read-only server, whatever the users file says).
 */
export function UserChip({
  me,
  viewOnly,
  onSignOut,
  permissions,
  canManagePeople,
  partial = false,
}: {
  me: SessionUser;
  viewOnly: boolean;
  onSignOut(): void;
  /** Inside a project: what the person holds here, for "What can I do here?". */
  permissions?: Permission[];
  /** The People and permissions page is for this person (`HubInfo.canManagePeople`). */
  canManagePeople?: boolean;
  /** Inside a project: the person's role has a "Cannot see" list there. */
  partial?: boolean;
}) {
  const label = me.roleName ?? me.role;
  // Outside a project nothing says whether the person sees all of each one.
  const looks = permissions && !partial ? "You can look at everything but not change it" : "You can look but not change anything";
  const [open, setOpen] = useState(false);
  const [can, setCan] = useState(false);
  const hides = useId();
  const chip = useRef<HTMLButtonElement>(null);
  const wrap = useDismiss<HTMLSpanElement>(open, (why) => {
    setOpen(false);
    // The focused row goes with the menu.
    if (why === "escape") chip.current?.focus();
  });
  return (
    <span className="user-chip-wrap" ref={wrap}>
      {viewOnly && (
        <span className="view-only-badge" title={looks} data-testid="view-only">
          View only
        </span>
      )}
      <button ref={chip} className="ghost user-chip" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} title={`${me.name} (${label})`} data-testid="user-chip">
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
          <p className="muted small">{viewOnly ? `${looks}.` : "What your role allows is set per project (People and permissions)."}</p>
          {partial && (
            <p className="small" id={hides} data-testid="role-hides">
              {ROLE_HIDES}
            </p>
          )}
          {permissions && (
            <button
              role="menuitem"
              // In a menu a screen reader goes from item to item: the line above is heard with the first.
              aria-describedby={partial ? hides : undefined}
              onClick={() => {
                // The dialog gives the focus back to where it was, and this row is gone by then.
                chip.current?.focus();
                setOpen(false);
                setCan(true);
              }}
              data-testid="what-can-i-do"
            >
              What can I do here?
            </button>
          )}
          {canManagePeople && (
            <a role="menuitem" className="button-link" href="#/people" onClick={() => setOpen(false)} data-testid="people-link">
              People and permissions
            </a>
          )}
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
      {can && permissions && (
        <WhatCanDoDialog title="What can I do here?" onClose={() => setCan(false)}>
          <HeldList held={heldGroups(permissions, true, partial)} role={label} hides={partial ? ROLE_HIDES : null} who="you" testId="what-can-i-do-list" />
        </WhatCanDoDialog>
      )}
    </span>
  );
}
