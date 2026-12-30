/**
 * The home page (HUB-03): every project as a card with a picture of its landscape, what needs a look,
 * what is being watched (revisit triggers and dates), the latest decisions, and the shared catalog.
 */

import { encodePart } from "../common/encodePart";
import { plural } from "../common/plural";
import { codeProblemText } from "../common/projectSettingsText";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { StatusBadge } from "./DecisionsPage";
import { Modal } from "../panels/formParts";
import { Icon } from "../common/icons";
import { errorMessage, notify } from "../common/notify";
import { AUTHOR_KEY, HOME_VIEW_KEY, countNewNotices, loadNoticeSeen, noticeSeenKey, storage } from "../preferences";
import { DECISION_KIND_INFO, type AttentionItem, type HomeSummary, type HubInfo, type ProjectCard } from "../types";
import { projectLink } from "../hooks/useNavigation";
import { NewProjectDialog } from "./NewProjectDialog";
import { RemoveProjectDialog } from "./RemoveProjectDialog";
import { ProjectSettingsDialog } from "./ProjectSettingsDialog";
import { ConnectLlm } from "../common/ConnectLlm";
import { connectChoice, onBmoStatusChanged, routeChosen, setConnectChoice } from "../common/bmoConnect";
import { isExport } from "../exportMode";
import { VisibleOnly } from "../common/Visibility";
import type { BmoStatus } from "../types";
import { EmptyNote, EmptyPage } from "../common/Empty";
import { DiagramPictures, LastOpened, ThumbView } from "./DiagramPictures";

/** "3 days ago" for an ISO date. */
export function ago(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (!Number.isFinite(s)) return "";
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"} ago`;
  if (s < 90) return "just now";
  if (s < 3600) return unit(Math.round(s / 60), "minute");
  if (s < 86400) return unit(Math.round(s / 3600), "hour");
  if (s < 86400 * 45) return unit(Math.round(s / 86400), "day");
  if (s < 86400 * 400) return unit(Math.round(s / (86400 * 30)), "month");
  return unit(Math.round(s / (86400 * 365)), "year");
}

/** Where an attention item leads. */
function hrefOf(hub: HubInfo, a: { project: string; target: AttentionItem["target"] }): string | null {
  const pr = hub.mode === "hub" ? a.project : null;
  const t = a.target;
  if (!t) return null;
  if (t.type === "diagram") return projectLink(pr, { key: t.id });
  if (t.type === "decision") return projectLink(pr, { page: `decisions/${t.id}` });
  if (t.type === "draft") return projectLink(pr, { model: `draft:${t.id}`, compare: "base" });
  if (t.type === "element") return projectLink(pr, { reveal: t.id });
  if (t.type === "page") return projectLink(pr, { page: t.id });
  return `#/catalog?a=${encodePart(t.id)}`;
}

const SEV_ICON = { error: "warning", warn: "warning", info: "dots" } as const;

export function HomePage({ hub, onChanged }: { hub: HubInfo; onChanged(): Promise<void> }) {
  const [home, setHome] = useState<HomeSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"grid" | "list">(() => (storage.get(HOME_VIEW_KEY) === "list" ? "list" : "grid"));
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const [settings, setSettings] = useState<{ id: string; name: string } | null>(null);
  // After a removal the button that opened the dialog goes with its card: the focus goes to "New project" instead.
  const newProject = useRef<HTMLButtonElement>(null);
  const removed = useRef(false);
  // An effect of the page runs after the closed dialog has given the focus back, so this one has the last word.
  useEffect(() => {
    if (removing || !removed.current) return;
    removed.current = false;
    newProject.current?.focus();
  }, [removing]);
  const [showAll, setShowAll] = useState(false);
  // Wave 25a: the quiet "BMO has no LLM yet" line, until a route is chosen on this machine. A static export asks nothing.
  const [bmo, setBmo] = useState<BmoStatus | null>(null);
  const [connecting, setConnecting] = useState(false);
  // The line whose button opened "Connect an LLM" is gone once one is connected or put off: the focus goes to the page's heading.
  const title = useRef<HTMLHeadingElement>(null);
  const settled = useRef(false);
  useEffect(() => {
    if (connecting || !settled.current) return;
    settled.current = false;
    title.current?.focus();
  }, [connecting]);
  const [, chose] = useState(0);
  const settle = () => {
    settled.current = true;
    setConnecting(false);
    chose((n) => n + 1);
  };
  useEffect(() => {
    if (isExport()) return;
    const ask = () => void api.bmoHub().then(setBmo, () => setBmo(null));
    ask();
    return onBmoStatusChanged(ask);
  }, []);
  const showConnectLine = !isExport() && !!bmo && bmo.enabled && !routeChosen(bmo) && connectChoice() !== "later";

  // What is on screen, for the failure below: a refresh that fails keeps the page that is loaded.
  const loaded = useRef(false);
  // Wave 34: how many notices are new per project (this browser's record against the server's list). Quiet when it fails.
  const [newCounts, setNewCounts] = useState<Record<string, number>>({});
  const signedIn = hub.me?.name ?? null;
  const noticeSeq = useRef(0); // only the answer to the latest request counts (an older one may come last)
  const loadNotices = useCallback(
    (h: HomeSummary) => {
      if (isExport()) return;
      const seq = ++noticeSeq.current;
      const recs = h.projects.map((c) => loadNoticeSeen(noticeSeenKey(c.noticeScope, signedIn)));
      const opened = recs.map((r) => r?.opened ?? null);
      const since = opened.length > 0 && opened.every((o) => o !== null) ? opened.reduce((a, b) => (Date.parse(b!) < Date.parse(a!) ? b : a)) : null;
      const me = signedIn ? null : storage.get(AUTHOR_KEY)?.trim() || null;
      api.homeNotices(since, me).then(
        (n) => {
          if (seq !== noticeSeq.current) return;
          const counts: Record<string, number> = {};
          for (const p of n.projects) counts[p.id] = countNewNotices(p.notices, loadNoticeSeen(noticeSeenKey(p.scope, signedIn)));
          setNewCounts(counts);
        },
        () => seq === noticeSeq.current && setNewCounts({}),
      );
    },
    [signedIn],
  );
  const load = useCallback(() => {
    api.home().then(
      (h) => ((loaded.current = true), setHome(h), setError(null), loadNotices(h)),
      (e) => (loaded.current ? notify.error(`The home page could not be refreshed: ${errorMessage(e)}`) : setError(errorMessage(e))),
    );
  }, [loadNotices]);
  useEffect(() => {
    load();
    // Others change the models too: look again when the window gets the focus back.
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);

  const names = useMemo(() => new Map(hub.projects.map((p) => [p.id, p.name])), [hub]);
  const projectName = (id: string) => (hub.mode === "hub" ? (names.get(id) ?? id) : null);
  if (error && !home)
    return (
      <p className="page-pad error-text">
        Could not load: {error}{" "}
        <button onClick={() => load()} data-testid="home-retry">
          Try again
        </button>
      </p>
    );
  if (!home) return <p className="page-pad muted">Loading…</p>;

  const q = query.trim().toLowerCase();
  const cards = home.projects.filter((p) => !q || `${p.name} ${p.description} ${p.id}`.toLowerCase().includes(q));
  const setV = (v: "grid" | "list") => (storage.set(HOME_VIEW_KEY, v), setView(v));
  const problems = home.attention.length;

  return (
    <div className="home" data-testid="home-page">
      <header className="home-head">
        <div>
          <h1 ref={title} tabIndex={-1}>
            {home.name}
          </h1>
          <p className="muted" data-testid="home-summary">
            {home.mode === "hub"
              ? `${plural(home.projects.filter((p) => !p.catalog).length, "project")}${home.projects.some((p) => p.catalog) ? " and a shared catalog" : ""}`
              : "Overview of the model"}
            {problems > 0 ? ` · ${plural(problems, "thing")} ${problems === 1 ? "needs" : "need"} a look` : " · nothing needs a look"}
          </p>
          {showConnectLine && (
            <p className="muted small" data-testid="home-bmo-connect-line">
              BMO has no LLM yet:{" "}
              <button className="ghost small" onClick={() => setConnecting(true)} data-testid="home-bmo-connect">
                Connect
              </button>{" "}
              <button
                className="ghost small"
                onClick={() => {
                  setConnectChoice("later");
                  chose((n) => n + 1);
                }}
                data-testid="home-bmo-not-now"
              >
                Not now
              </button>
            </p>
          )}
        </div>
        <span className="grow" />
        {hub.mode === "hub" && hub.canAdmin && (
          <button ref={newProject} className="primary" onClick={() => setCreating(true)} data-testid="project-new">
            <Icon name="plus" size={14} /> New project
          </button>
        )}
      </header>

      <div className="home-grid">
        <div>
          <LastOpened hub={hub} home={home} />
          <section className="home-projects" aria-label="Projects">
            <div className="home-toolbar">
              <h2>{home.mode === "hub" ? "Projects" : "Project"}</h2>
              <span className="grow" />
              {home.projects.length > 3 && <input type="search" placeholder="Find a project…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find a project" />}
              <div className="seg" role="group" aria-label="View">
                <button className={`ghost icon${view === "grid" ? " on" : ""}`} onClick={() => setV("grid")} aria-pressed={view === "grid"} title="Cards" data-testid="view-grid">
                  <Icon name="layout" size={14} />
                </button>
                <button className={`ghost icon${view === "list" ? " on" : ""}`} onClick={() => setV("list")} aria-pressed={view === "list"} title="List" data-testid="view-list">
                  <Icon name="panel" size={14} />
                </button>
              </div>
            </div>
            {cards.length === 0 ? (
              q ? (
                <EmptyNote testId="home-no-match">No project matches “{query.trim()}”.</EmptyNote>
              ) : (
                <EmptyPage title="No projects yet" picture="cards" testId="home-empty">
                  {hub.canAdmin ? "Press New project to make the first one." : "None is here that you can open. Someone who runs the hub can add one, or give you a role in one."}
                </EmptyPage>
              )
            ) : view === "grid" ? (
              <div className="p-cards">
                {cards.map((p) => (
                  <ProjectTile
                    key={p.id}
                    p={p}
                    hub={hub}
                    newCount={newCounts[p.id] ?? 0}
                    role={hub.projects.find((x) => x.id === p.id)?.role ?? null}
                    onRemove={setRemoving}
                    onSettings={setSettings}
                  />
                ))}
              </div>
            ) : (
              <ProjectTable cards={cards} hub={hub} newCounts={newCounts} onRemove={setRemoving} onSettings={setSettings} />
            )}

            {home.decisions.length > 0 && (
              <>
                <h2 className="home-h2">Latest decisions</h2>
                <table className="home-table" data-testid="home-decisions">
                  <tbody>
                    {home.decisions.slice(0, 10).map((d) => (
                      <tr key={`${d.project}/${d.file}`}>
                        <td className="muted nowrap">{d.date}</td>
                        {hub.mode === "hub" && <td className="muted">{projectName(d.project)}</td>}
                        <td>
                          <a href={projectLink(hub.mode === "hub" ? d.project : null, { page: `decisions/${d.id}` })}>
                            <span className="dec-num">{d.id}</span> {d.title}
                          </a>
                        </td>
                        <td className="muted small nowrap">{DECISION_KIND_INFO[d.kind]?.label}</td>
                        <td>
                          <StatusBadge status={d.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </section>
        </div>

        <aside className="home-side">
          <section className="home-box" data-testid="home-attention">
            <h2>Needs a look</h2>
            {home.attention.length === 0 ? (
              <p className="muted small">Nothing: no model problems, no drafts behind, no decisions due.</p>
            ) : (
              <ul className="attn">
                {(showAll ? home.attention : home.attention.slice(0, 30)).map((a, i) => {
                  const href = hrefOf(hub, a);
                  const body = (
                    <>
                      <Icon name={SEV_ICON[a.severity]} size={14} className={`sev-${a.severity}`} />
                      <span>
                        {projectName(a.project) && <span className="muted">{projectName(a.project)} · </span>}
                        {a.text}
                      </span>
                    </>
                  );
                  return (
                    <li key={i} className={`attn-item sev-${a.severity}`} data-kind={a.kind}>
                      {href ? <a href={href}>{body}</a> : <span>{body}</span>}
                    </li>
                  );
                })}
              </ul>
            )}
            {home.attention.length > 30 && (
              <p className="small">
                <button className="link" onClick={() => setShowAll(!showAll)} aria-expanded={showAll} data-testid="home-attention-toggle">
                  {showAll ? "Show fewer" : `Show all ${home.attention.length}`}
                </button>
              </p>
            )}
          </section>

          {home.shared && (
            <section className="home-box" data-testid="home-shared">
              <h2>Shared catalog</h2>
              <dl className="facts">
                <dt>Shared elements</dt>
                <dd>{home.shared.elements}</dd>
                <dt>Copies in projects</dt>
                <dd>{home.shared.linkedCopies}</dd>
                <dt>Tables and topics</dt>
                <dd>{home.shared.assets}</dd>
                <dt>Used by several projects</dt>
                <dd>{home.shared.sharedAssets}</dd>
                <dt>Written by several</dt>
                <dd className={home.shared.multiWriter ? "sev-warn" : ""}>{home.shared.multiWriter}</dd>
              </dl>
              {home.shared.partial && (
                <div>
                  <VisibleOnly on testId="home-shared-visible-only" />
                </div>
              )}
              <a href="#/catalog">Who uses what →</a>
            </section>
          )}

          {home.catalogUpdates.length > 0 && (
            <section className="home-box" data-testid="home-catalog-updates">
              <h2>Catalog changes copied</h2>
              <ul className="watch">
                {home.catalogUpdates.map((u, i) => (
                  <li key={i}>
                    <strong>{u.name}</strong> <span className="muted small">({u.fields.join(", ")})</span> →{" "}
                    {u.projects.map((p, j) => (
                      <span key={p.project}>
                        {j > 0 && ", "}
                        <a href={projectLink(p.project, { reveal: p.elementId })}>{projectName(p.project) ?? p.project}</a>
                      </span>
                    ))}
                    <span className="muted small"> · {ago(u.at)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {home.watch.length > 0 && (
            <section className="home-box" data-testid="home-watch">
              <h2>Watching</h2>
              <ul className="watch">
                {home.watch.slice(0, 20).map((w, i) => (
                  <li key={i}>
                    <a href={projectLink(hub.mode === "hub" ? w.project : null, { page: `decisions/${w.decision}` })}>
                      {w.date ? (
                        <>
                          <span className="date-chip">{w.date}</span> {w.text}: {w.title}
                        </>
                      ) : (
                        <>
                          <Icon name="eye" size={12} /> {w.text}
                        </>
                      )}
                    </a>
                    <span className="muted small"> {[projectName(w.project), w.date ? null : `${w.decision} ${w.title}`].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
      {removing && (
        <RemoveProjectDialog
          project={removing}
          onClose={() => {
            setRemoving(null);
          }}
          onRemoved={async () => {
            removed.current = true;
            await onChanged();
            load();
          }}
        />
      )}
      {settings && (
        <ProjectSettingsDialog
          project={settings}
          onClose={() => setSettings(null)}
          onSaved={() => {
            void onChanged();
            load();
          }}
        />
      )}
      {connecting && bmo && (
        <Modal title="Connect an LLM" onClose={() => setConnecting(false)} testId="home-bmo-connect-dialog">
          <ConnectLlm status={bmo} onReady={settle} onNotNow={settle} />
        </Modal>
      )}
      {creating && (
        <NewProjectDialog
          hub={hub}
          bmo={bmo}
          onConnect={() => chose((n) => n + 1)}
          onClose={() => setCreating(false)}
          onFailed={() => {
            void onChanged();
            load();
          }}
          onCreated={(to) => {
            setCreating(false);
            notify.success("Project created.");
            // The hub's project list first, so the new project is known where the person goes (its page, or People and permissions).
            void onChanged().then(() => (window.location.hash = to));
          }}
        />
      )}
    </div>
  );
}

function stats(p: ProjectCard): string {
  const c = p.counts;
  const parts = [
    [c.systems, "system"],
    [c.containers, "container"],
    [c.decisions, "decision"],
  ] as const;
  return parts
    .filter(([n]) => n)
    .map(([n, w]) => `${n} ${w}${n === 1 ? "" : "s"}`)
    .join(" · ");
}

function Badges({ p, newCount = 0 }: { p: ProjectCard; newCount?: number }) {
  return (
    <span className="badges">
      {newCount > 0 && (
        <span className="pill-badge" title={`${newCount} new since you looked`} data-testid={`project-notices-${p.id}`}>
          {newCount > 9 ? "9+" : newCount} new<span className="sr-only"> since you looked</span>
        </span>
      )}
      {p.problems.errors > 0 && (
        <span className="pill-badge err">
          {p.problems.errors} problem{p.problems.errors === 1 ? "" : "s"}
        </span>
      )}
      {p.drafts.open > 0 && (
        <span className="pill-badge" title={p.drafts.behind ? `${p.drafts.behind} behind main` : undefined}>
          {p.drafts.open} draft{p.drafts.open === 1 ? "" : "s"}
        </span>
      )}
      {p.linked > 0 && <span className="pill-badge shared">{p.linked} shared</span>}
      {p.catalog && <span className="pill-badge shared">Catalog</span>}
    </span>
  );
}

/** May this person change the project's settings here, and remove it: never for the shared catalog. */
const canManage = (hub: HubInfo, p: ProjectCard) => hub.mode === "hub" && hub.canAdmin && !hub.readOnly && !p.catalog;

/** Why the project shows no code (HUB-04), in words and with an icon. */
function CodeProblem({ p, hub }: { p: ProjectCard; hub: HubInfo }) {
  const why = hub.projects.find((x) => x.id === p.id)?.codeProblem;
  return why ? (
    <p className="p-code-problem small" data-testid={`project-code-problem-${p.id}`}>
      <Icon name="warning" size={14} />
      <span>{codeProblemText(why, hub.canAdmin)}</span>
    </p>
  ) : null;
}

interface Manage {
  onRemove(p: { id: string; name: string }): void;
  onSettings(p: { id: string; name: string }): void;
}

function ProjectTile({ p, hub, role, newCount, onRemove, onSettings }: { p: ProjectCard; hub: HubInfo; role: string | null; newCount: number } & Manage) {
  const href = projectLink(hub.mode === "hub" ? p.id : null);
  return (
    <div className={`p-card-wrap${p.pins.length ? " with-pins" : ""}`}>
      <a className={`p-card${p.catalog ? " catalog" : ""}`} href={href} data-testid={`project-${p.id}`}>
        <ThumbView thumb={p.thumb} />
        <div className="p-card-body">
          <div className="p-card-title">
            <strong className="truncate">{p.name}</strong>
            <Badges p={p} newCount={newCount} />
            {role && hub.mode === "hub" && (
              <span className="pill-badge" title="Your role in this project" data-testid={`role-${p.id}`}>
                {role}
              </span>
            )}
          </div>
          {p.error ? <p className="error-text small">{p.error}</p> : p.description ? <p className="muted small clamp2">{p.description}</p> : null}
          <CodeProblem p={p} hub={hub} />
          <p className="muted small p-card-foot">
            {stats(p)}
            {/* Beside the counts, and there when there are none to show: the place must not say whether something is left out. */}
            {p.partial && (stats(p) ? " · " : "")}
            <VisibleOnly on={!!p.partial} testId={`project-visible-only-${p.id}`} />
            {p.lastCommit && (
              <span title={p.lastCommit.subject}>
                {stats(p) || p.partial ? " · changed" : "Changed"} {ago(p.lastCommit.date)} by {p.lastCommit.author}
              </span>
            )}
          </p>
        </div>
      </a>
      {/* Before the pins, as on the screen: they lie over the top of the card. */}
      {canManage(hub, p) && (
        <div className="p-card-tools">
          <button
            className="ghost icon p-card-remove"
            aria-label={`Remove ${p.name} from this hub`}
            title="Remove…"
            onClick={() => onRemove({ id: p.id, name: p.name })}
            data-testid={`project-remove-${p.id}`}
          >
            <Icon name="trash" size={14} />
          </button>
          <button className="ghost small p-card-settings" aria-label={`Settings… (${p.name})`} onClick={() => onSettings({ id: p.id, name: p.name })} data-testid={`project-settings-${p.id}`}>
            Settings…
          </button>
        </div>
      )}
      {p.pins.length > 0 && (
        <div className="p-pins">
          <div className="p-pins-head muted small">
            <span>Pinned</span>
            {p.morePins > 0 && <span>{p.morePins} more</span>}
          </div>
          <DiagramPictures list={p.pins.map((d) => ({ ...d, project: hub.mode === "hub" ? p.id : null }))} label={`Pinned diagrams of ${p.name}`} testId={`pins-${p.id}`} />
        </div>
      )}
    </div>
  );
}

function ProjectTable({ cards, hub, newCounts, onRemove, onSettings }: { cards: ProjectCard[]; hub: HubInfo; newCounts: Record<string, number> } & Manage) {
  return (
    <table className="home-table" data-testid="project-list">
      <thead>
        <tr>
          <th>Name</th>
          <th>Contents</th>
          <th>Last change</th>
          <th />
          <th />
        </tr>
      </thead>
      <tbody>
        {cards.map((p) => (
          <tr key={p.id}>
            <td>
              <a href={projectLink(hub.mode === "hub" ? p.id : null)}>{p.name}</a>
              <CodeProblem p={p} hub={hub} />
            </td>
            <td className="muted small">
              {p.error ?? stats(p)} <VisibleOnly on={!!p.partial} testId={`project-visible-only-row-${p.id}`} />
            </td>
            <td className="muted small">{p.lastCommit ? `${ago(p.lastCommit.date)} · ${p.lastCommit.author}` : "—"}</td>
            <td>
              <Badges p={p} newCount={newCounts[p.id] ?? 0} />
            </td>
            <td>
              {canManage(hub, p) && (
                <span className="p-row-tools">
                  <button className="ghost" onClick={() => onSettings({ id: p.id, name: p.name })} data-testid={`project-settings-row-${p.id}`} aria-label={`Settings… (${p.name})`}>
                    Settings…
                  </button>
                  <button className="ghost" onClick={() => onRemove({ id: p.id, name: p.name })} data-testid={`project-remove-row-${p.id}`} aria-label={`Remove ${p.name} from this hub`}>
                    Remove…
                  </button>
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
