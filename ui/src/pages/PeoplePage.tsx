/**
 * People and permissions (SEC-04, SEC-05, Wave 26b): who holds which role in which project (the People tab) and what each
 * project's roles allow (the Roles tab). A page of the server, in a hub and in a single project: `#/people?tab=roles&project=<id>`.
 * The tab and the project are in the address, so Back works. The server decides what each person may see and change; the page
 * only shows what the answers carry (never a password, a hash or a session).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Icon } from "../common/icons";
import { errorMessage } from "../common/notify";
import type { HubInfo, PeopleList } from "../types";
import { PeopleTab } from "./PeopleTab";
import { RolesTab } from "./RolesTab";

export type PeopleTabId = "people" | "roles";

/** The address of the page: a tab, and for the Roles tab the project (its ID in a hub). */
export const peopleLink = (tab: PeopleTabId, project?: string | null): string => `#/people?tab=${tab}${project ? `&project=${encodeURIComponent(project)}` : ""}`;

const TABS: { id: PeopleTabId; label: string }[] = [
  { id: "people", label: "People" },
  { id: "roles", label: "Roles" },
];

export function PeoplePage({ hub }: { hub: HubInfo }) {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    return () => {
      window.removeEventListener("hashchange", on);
      window.removeEventListener("popstate", on);
    };
  }, []);
  const q = new URLSearchParams(hash.split("?")[1] ?? "");
  const tab: PeopleTabId = q.get("tab") === "roles" ? "roles" : "people";
  const project = q.get("project");

  const [list, setList] = useState<PeopleList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!hub.canManagePeople) return Promise.resolve();
    return api.people().then(
      (l) => (setList(l), setError(null)),
      (e) => setError(errorMessage(e)),
    );
  }, [hub.canManagePeople]);
  useEffect(() => void load(), [load]);

  const tabs = useRef<(HTMLAnchorElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    // The arrows move between the tabs; Enter opens the one in focus (a move that may ask about unsaved changes).
    const to = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    tabs.current[to]?.focus();
  };

  if (!hub.canManagePeople)
    return <p className="page-pad muted">You do not have permission to see this page. It is for people who can manage people in a project (people.manage) or hold the hub permission hub.admin.</p>;

  return (
    <div className="home people-page" data-testid="people-page">
      <header className="home-head">
        <div>
          <h1>People and permissions</h1>
          <p className="muted">Who can do what, in each project. A role is a set of permissions that a project defines; a person holds one role per project.</p>
        </div>
      </header>
      <div className="tabbar" role="tablist" aria-label="People and permissions">
        {TABS.map((t, i) => (
          <a
            key={t.id}
            ref={(el) => void (tabs.current[i] = el)}
            role="tab"
            id={`people-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`people-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={`tab${tab === t.id ? " on" : ""}`}
            href={peopleLink(t.id, t.id === "roles" ? project : null)}
            onKeyDown={(e) => onKey(e, i)}
            data-testid={`people-tab-${t.id}`}
          >
            {t.label}
          </a>
        ))}
        {hub.readOnly && (
          <span className="muted small tab-note">
            <Icon name="eye" size={12} /> This server is read-only: nothing here can be changed.
          </span>
        )}
      </div>
      {error && !list && (
        <p className="error-text" role="alert">
          Could not load: {error}{" "}
          <button onClick={() => void load()} data-testid="people-retry">
            Retry
          </button>
        </p>
      )}
      {list && (
        <div role="tabpanel" id={`people-panel-${tab}`} aria-labelledby={`people-tab-${tab}`}>
          {tab === "people" ? <PeopleTab hub={hub} list={list} reload={load} /> : <RolesTab hub={hub} list={list} project={project} reloadPeople={load} />}
        </div>
      )}
      {!list && !error && <p className="muted">Loading…</p>}
    </div>
  );
}
