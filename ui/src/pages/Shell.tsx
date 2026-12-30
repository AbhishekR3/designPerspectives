/** The frame of the hub-level pages: a left rail (pages, projects, the user) and the page (HUB-03). */

import { SettingsButton } from "../common/AppSettings";
import { settingsLinks } from "../common/settingsText";
import { DialogHost } from "../common/dialogs";
import { Icon } from "../common/icons";
import { Toasts } from "../common/notify";
import { NotificationBell } from "../common/Notifications";
import { UserChip } from "../common/UserChip";
import type { HubInfo } from "../types";
import { useArrival } from "../hooks/useArrival";
import { projectLink } from "../hooks/useNavigation";
import { CatalogPage } from "./CatalogPage";
import { CredentialsPage } from "./CredentialsPage";
import { HistoryPage } from "./HistoryPage";
import { HomePage } from "./HomePage";
import { HubHelp } from "./HubHelp";
import { PeoplePage } from "./PeoplePage";
import { HubReferencePage } from "./ReferencePage";

export type HubPage = "home" | "catalog" | "credentials" | "history" | "people" | "reference";

/** `hash`: the address that `page` is of. The one of the browser can be another for a moment, while a move waits for a question about unsaved text. */
export function HubShell({ hub, page, hash, onSignOut, onChanged }: { hub: HubInfo; page: HubPage; hash: string; onSignOut(): void; onChanged(): Promise<void> }) {
  const projects = hub.projects.filter((p) => !p.catalog);
  const catalog = hub.projects.find((p) => p.catalog);
  useArrival(hash);
  const nav = (id: HubPage, href: string, icon: string, label: string, testId: string) => (
    <a className={`rail-link${page === id ? " on" : ""}`} href={href} aria-current={page === id ? "page" : undefined} data-testid={testId}>
      <Icon name={icon} size={16} /> <span>{label}</span>
    </a>
  );
  return (
    <div className="hub" data-testid="hub-shell">
      <nav className="hub-rail" aria-label="designPerspectives">
        <div className="hub-brand">
          <span className="brand-small">designPerspectives</span>
          <strong title={hub.name}>{hub.name}</strong>
          <span className="muted small">{hub.mode === "hub" ? `${projects.length} project${projects.length === 1 ? "" : "s"}` : "One project"}</span>
        </div>
        {nav("home", "#/home", "home", "Home", "rail-home")}
        {nav("catalog", "#/catalog", "database", hub.mode === "hub" ? "Shared catalog" : "Data", "rail-catalog")}
        {hub.mode === "hub" && nav("reference", "#/reference", "document", "Reference notes", "rail-reference")}
        {nav("history", "#/history", "restart", "History", "rail-history")}
        {hub.canManagePeople && nav("people", "#/people", "person", "People and permissions", "rail-people")}
        {hub.credentials != null && nav("credentials", "#/settings/credentials", "key", "Credentials", "rail-credentials")}
        {/* The same page: without the credentials it has BMO's settings alone. */}
        {hub.credentials == null && hub.canSetBmo && nav("credentials", "#/settings/credentials", "comment", "BMO settings", "rail-bmo")}
        <SettingsButton className="rail-link" links={settingsLinks(hub, null)} />
        <div className="rail-heading">{hub.mode === "hub" ? "Projects" : "Project"}</div>
        <div className="rail-projects">
          {projects.map((p) => (
            <a key={p.id} className="rail-link" href={projectLink(hub.mode === "hub" ? p.id : null)} title={p.description || p.name} data-testid={`rail-project-${p.id}`}>
              <Icon name="layers" size={14} /> <span className="truncate">{p.name}</span>
              {p.role && hub.me && p.role !== hub.me.role && <span className="muted small rail-role">{p.role}</span>}
              {p.error && <Icon name="warning" size={12} className="warn-icon" />}
            </a>
          ))}
          {catalog && (
            <a className="rail-link" href={projectLink(catalog.id)} title="Edit the shared elements" data-testid="rail-project-catalog">
              <Icon name="star" size={14} /> <span>{catalog.name}</span>
            </a>
          )}
        </div>
        <span className="grow" />
        {hub.me && (
          <div className="rail-user">
            {/* View only on a read-only server, whatever the users file says. */}
            <UserChip me={hub.me} viewOnly={hub.readOnly} onSignOut={onSignOut} canManagePeople={hub.canManagePeople} />
          </div>
        )}
      </nav>
      <main className="hub-main">
        {page === "home" && <HomePage hub={hub} onChanged={onChanged} />}
        {page === "catalog" && <CatalogPage hub={hub} />}
        {page === "credentials" && <CredentialsPage hub={hub} />}
        {page === "people" && <PeoplePage hub={hub} />}
        {page === "reference" && <HubReferencePage readOnly={hub.readOnly} />}
        {page === "history" && <HistoryPage hub={hub} />}
        <div className="hub-bell">
          <NotificationBell className="float-btn icon" />
          <HubHelp dp={hub.dp} />
        </div>
        <div className="hub-toasts">
          <Toasts />
        </div>
      </main>
      <DialogHost />
    </div>
  );
}
