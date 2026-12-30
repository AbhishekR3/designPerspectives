import { useEffect, useRef, useState } from "react";
import { Icon } from "../common/icons";
import { TechName } from "../common/TechLogo";
import {
  NONE,
  bandRange,
  counts,
  encodeSpec,
  formatMoney,
  isRated,
  legendItems,
  noValueLabel,
  overlayable,
  overlayOf,
  sameSpec,
  specLabel,
  techColors,
  type Filter,
  type FindingMarks,
  type OverlaySpec,
} from "../colourOverlays";
import { COUNTED_ON, coverageNote, FIGURES, METRIC_FIGURES } from "../../../src/shared/metricFigures";
import type { MetricMarks } from "../common/metricsText";
import type { AppState, Diagram, MetricLevel, MetricsResponse, TagGroup } from "../types";
import { diagramCost } from "../diagramCost";
import { plural } from "../common/plural";
import { againstStart, inDraft, statusOf } from "../common/draftStatus";
import { VisibleOnly } from "../common/Visibility";
import { removedLabel } from "../drafts/ghostText";
import { useColours } from "../hooks/useTheme";
import { shownColour } from "../colours";
import { EmptyNote } from "../common/Empty";

type Tab = "tags" | "tech" | "char" | "cost" | "findings" | "coupling" | "changes" | "status";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "tags", label: "Tags", icon: "tag" },
  { id: "tech", label: "Technology", icon: "code" },
  { id: "char", label: "Characteristics", icon: "gauge" },
  { id: "cost", label: "Cost", icon: "coin" },
  { id: "findings", label: "Findings", icon: "warning" },
  { id: "coupling", label: "Coupling", icon: "metrics" },
];
/** What each tab does, for the hover text. */
const TAB_HINT: Record<Tab, string> = {
  tags: "Tags: colour the objects by a tag group, such as Team or Lifecycle",
  tech: "Technology: colour the objects by the technology they use",
  char: "Characteristics: colour the objects by a rating such as scalability or security",
  cost: "Cost: colour the objects by monthly cost, and see the total of this diagram",
  findings: "Findings: colour the objects by what dp found about them or inside them",
  coupling: "Coupling: colour the objects by how many depend on them, how many they depend on, instability or cycles",
  changes: "Changes: colour the objects by what changed against the version you compare with",
  status: "Status: colour the objects by what this draft does to them: Live, Future, Deprecated or Removed",
};
const CHANGES_TAB = { id: "changes" as Tab, label: "Changes", icon: "layers" };
const STATUS_TAB = { id: "status" as Tab, label: "Status", icon: "clock" };

const tabOf = (s: OverlaySpec | null): Tab | null => (s ? (s.kind === "tag" ? "tags" : s.kind === "metric" ? "coupling" : s.kind === "gap" ? "char" : s.kind) : null);

/** The level whose lines a diagram's figures are counted from; null where boxes of several levels can stand side by side. */
const levelOf = (d: Diagram): MetricLevel | null => (d.level === "landscape" || d.level === "context" ? "system" : d.level === "container" || d.level === "component" ? d.level : null);

/**
 * Overlay controls at the bottom left of the canvas: pick what colours
 * the objects, read the counts per value, and Focus on or Hide the objects with one value.
 */
export function Dock({
  state,
  diagram,
  groups,
  overlay,
  setOverlay,
  filters,
  setFilters,
  onEditTagGroup,
  onNewTagGroup,
  onEditCharacteristics,
  onOpenCharacteristics,
  onEditCost,
  findings,
  metrics,
}: {
  state: AppState;
  diagram: Diagram;
  groups: TagGroup[];
  overlay: OverlaySpec | null;
  setOverlay(s: OverlaySpec | null): void;
  filters: Filter[];
  setFilters(f: Filter[]): void;
  onEditTagGroup(g: TagGroup): void;
  onNewTagGroup(): void;
  onEditCharacteristics(): void;
  /** Open the characteristics table. Absent in a static export without it. */
  onOpenCharacteristics?(): void;
  onEditCost(): void;
  /** The findings overlay: its marks, and the number of open findings no box shows. Absent: no tab. */
  findings?: { marks: FindingMarks; elsewhere: number; onOpen(): void };
  /** The metric overlays: their figures. Absent: no tab. */
  metrics?: { marks: MetricMarks; data: MetricsResponse | null; error: string | null; onOpen(): void; onTab(open: boolean): void };
}) {
  const colours = useColours();
  const [tab, setTab] = useState<Tab | null>(tabOf(overlay));
  // The Focus / Hide menu of a value chip. It is fixed to the window (placed from the chip), so the dock panel's own scrolling does not clip it.
  const [menu, setMenu] = useState<{ key: string; label: string; style: React.CSSProperties } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // What the Characteristics tab colours by: the current stars, or how far they are from what is needed.
  const [reading, setReading] = useState<"char" | "gap">(overlay?.kind === "gap" ? "gap" : "char");
  useEffect(() => {
    if (overlay) setTab(tabOf(overlay));
    if (overlay?.kind === "char" || overlay?.kind === "gap") setReading(overlay.kind);
  }, [overlay]);
  /** The other reading, of the characteristic already chosen. */
  const readAs = (kind: "char" | "gap") => {
    setReading(kind);
    setMenu(null);
    if ((overlay?.kind === "char" || overlay?.kind === "gap") && overlay.kind !== kind) setOverlay({ kind, name: overlay.name });
  };
  // The figures are computed only while something shows them: the dock says when its tab does.
  const onTab = metrics?.onTab;
  const coupling = tab === "coupling";
  useEffect(() => {
    if (!coupling || !onTab) return;
    onTab(true);
    return () => onTab(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onTab` is a new function each time; only the tab matters
  }, [coupling]);
  // Comparing stopped: the Changes tab is gone from the row, so its panel goes too.
  useEffect(() => {
    if (!state.compare) setTab((t) => (t === CHANGES_TAB.id ? null : t));
  }, [state.compare]);
  const draft = inDraft(state);
  useEffect(() => {
    if (!draft) setTab((t) => (t === STATUS_TAB.id ? null : t));
  }, [draft]);
  useEffect(() => {
    if (!menu) return;
    // Not for a press on a chip: its click opens another chip's menu, or closes this one.
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && !(e.target as Element).closest?.(".dock-chip") && setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.stopPropagation();
      e.preventDefault();
      setMenu(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [menu]);

  const techs = techColors(diagram, colours);
  const els = overlayable(diagram);

  const subTabs: { spec: OverlaySpec; label: string; count: number; title?: string; description?: string }[] =
    tab === "changes"
      ? [{ spec: { kind: "changes" }, label: `Against: ${state.compare?.title ?? "—"}`, count: els.filter((n) => n.change).length }]
      : tab === "status"
        ? [{ spec: { kind: "status" }, label: "By status", count: els.filter((n) => (statusOf(n, state) ?? "live") !== "live").length }]
        : tab === "tags"
          ? groups.map((g) => ({
              spec: { kind: "tag", name: g.name },
              label: g.name,
              description: g.description || undefined,
              title: g.description || undefined,
              count: els.filter((n) => n.tags[g.name]).length,
            }))
          : tab === "char"
            ? state.characteristics.map((c) => ({
                spec: { kind: reading, name: c.name },
                label: c.name,
                title: c.description,
                count: els.filter((n) =>
                  reading === "gap" ? overlayOf({ kind: "gap", name: c.name }, n, state, techs, colours).key !== null : n.characteristics?.some((r) => r.name === c.name && isRated(r.rating)),
                ).length,
              }))
            : tab === "cost"
              ? [{ spec: { kind: "cost" }, label: "Monthly cost", count: els.filter((n) => n.cost.length || n.costRollup > 0).length }]
              : tab === "tech"
                ? [{ spec: { kind: "tech" }, label: "By technology", count: els.filter((n) => n.technologies?.length).length }]
                : tab === "findings" && findings?.marks
                  ? [{ spec: { kind: "findings" }, label: "By severity", count: els.filter((n) => findings.marks!.has(n.id)).length }]
                  : tab === "coupling" && metrics?.marks
                    ? METRIC_FIGURES.map((f) => ({
                        spec: { kind: "metric", name: f },
                        label: FIGURES[f].name,
                        title: `${FIGURES[f].term}. ${FIGURES[f].formula}`,
                        count: els.filter((n) => (f === "cycle" ? metrics.marks!.get(n.id)?.row.cycle : metrics.marks!.has(n.id))).length,
                      }))
                    : [];

  const active = overlay && tabOf(overlay) === tab ? overlay : null;
  const c = active ? counts(active, diagram, state, techs, findings?.marks, metrics?.marks) : null;
  const legend = active ? legendItems(active, state, diagram, colours) : [];
  const items = active?.kind === "changes" ? legend.map((it) => (it.key === "removed" ? { ...it, label: removedLabel(diagram.nodes, state) } : it)) : legend;
  const spec = active ? encodeSpec(active) : "";
  // The cost of what the diagram is about, with costly boxes around it (other systems) in their own figure.
  const cost = diagramCost(diagram, state.elements);

  const addFilter = (key: string, label: string, mode: Filter["mode"]) => {
    const rest = filters.filter((f) => !(f.spec === spec && f.key === key));
    setFilters([...rest, { spec, key, label: `${active ? specLabel(active) : ""} = ${label}`, mode }]);
    setMenu(null);
  };

  const chip = (key: string, label: string, color: string | null, n: number, title?: string) => {
    const f = filters.find((x) => x.spec === spec && x.key === key);
    return (
      <span className="dock-chip-wrap" key={key}>
        <button
          className={`dock-chip${f ? ` ${f.mode}` : ""}${n === 0 ? " zero" : ""}`}
          style={color ? { ["--chip" as string]: color } : undefined}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const place: React.CSSProperties = r.top > 150 ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 };
            setMenu(menu?.key === key ? null : { key, label, style: { position: "fixed", left: Math.max(8, Math.min(r.left, window.innerWidth - 180)), margin: 0, ...place } });
          }}
          title={title ?? "Focus on or hide the objects with this value"}
          data-testid={`chip-${key}`}
        >
          {color ? <span className="dot" style={{ background: shownColour(color, colours, colours.externalCard, 3.1) }} /> : <span className="dot none" />}
          {active?.kind === "tech" && key !== NONE ? <TechName name={label} onFill /> : label}
          <span className="n">{n}</span>
          {f && <Icon name={f.mode === "focus" ? "focus" : "eyeOff"} size={11} />}
        </button>
        {menu?.key === key && (
          <div className="pop-menu" ref={menuRef} role="menu" style={menu.style}>
            <button role="menuitem" onClick={() => addFilter(key, label, "focus")} title="Show only the objects with this value" data-testid="filter-focus">
              <Icon name="focus" size={14} /> Focus
            </button>
            <button role="menuitem" onClick={() => addFilter(key, label, "hide")} title="Hide the objects with this value" data-testid="filter-hide">
              <Icon name="eyeOff" size={14} /> Hide
            </button>
            {f && (
              <button role="menuitem" onClick={() => (setFilters(filters.filter((x) => x !== f)), setMenu(null))}>
                <Icon name="close" size={14} /> Clear
              </button>
            )}
          </div>
        )}
      </span>
    );
  };

  return (
    <div className="dock" data-testid="dock" data-occludes="bottom">
      <div className="dock-tabs">
        {[...(state.compare ? [CHANGES_TAB] : []), ...(draft ? [STATUS_TAB] : []), ...TABS]
          .filter((t) => (t.id !== "findings" || findings) && (t.id !== "coupling" || metrics))
          .map((t) => (
            <button
              key={t.id}
              className={`float-btn${tab === t.id ? " on" : ""}`}
              onClick={() => setTab(tab === t.id ? null : t.id)}
              title={TAB_HINT[t.id]}
              data-testid={`dock-${t.id}`}
              // The page of the characteristics gives the focus back here when it closes.
              data-page={t.id === "char" && onOpenCharacteristics ? "characteristics" : undefined}
              aria-expanded={tab === t.id}
            >
              <Icon name={t.icon} size={14} /> {t.label}
            </button>
          ))}
      </div>
      {tab && (
        <div className="dock-panel float">
          {tab === "char" && (
            <div className="dock-reading seg" role="group" aria-label="Colour by">
              {(
                [
                  ["char", "Current stars"],
                  ["gap", "Gap"],
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  className={`small${reading === kind ? " active" : ""}`}
                  aria-pressed={reading === kind}
                  onClick={() => readAs(kind)}
                  data-testid={`dock-reading-${kind}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="dock-groups">
            {subTabs.map((s) => (
              <button
                key={encodeSpec(s.spec)}
                className={`dock-group${sameSpec(s.spec, overlay) ? " on" : ""}`}
                onClick={() => setOverlay(sameSpec(s.spec, overlay) ? null : s.spec)}
                aria-pressed={sameSpec(s.spec, overlay)}
                aria-description={s.description}
                title={s.title ?? (sameSpec(s.spec, overlay) ? "Turn the overlay off" : "Colour the objects by this")}
                data-testid={`overlay-${encodeSpec(s.spec)}`}
              >
                {s.label} <span className="n">{s.count}</span>
              </button>
            ))}
            {tab === "tags" && subTabs.length === 0 && <EmptyNote as="span">No tag groups yet.{!state.readOnly && " Add one in the sidebar."}</EmptyNote>}
            {tab === "findings" && !findings?.marks && <EmptyNote as="span">The findings are not known yet.</EmptyNote>}
            {tab === "coupling" && !metrics?.marks && (
              <span role="status">
                <EmptyNote as="span">{metrics?.error ? `Could not load the figures: ${metrics.error}` : "The figures are not known yet."}</EmptyNote>
              </span>
            )}
            <span className="spacer" />
            {tab === "tags" && !state.readOnly && active?.kind === "tag" && (
              <button className="ghost icon" title="Edit this tag group" aria-label="Edit this tag group" onClick={() => onEditTagGroup(groups.find((g) => g.name === active.name)!)}>
                <Icon name="gear" size={14} />
              </button>
            )}
            {tab === "tags" && !state.readOnly && (
              <button className="ghost icon" title="New tag group" aria-label="New tag group" onClick={onNewTagGroup} data-testid="dock-new-tag-group">
                <Icon name="plus" size={14} />
              </button>
            )}
            {tab === "char" && !state.readOnly && (
              <button className="ghost icon" title="Edit the list of characteristics" aria-label="Edit the list of characteristics" onClick={onEditCharacteristics} data-testid="edit-characteristics">
                <Icon name="gear" size={14} />
              </button>
            )}
            {tab === "cost" && !state.readOnly && (
              <button className="ghost icon" title="Currency and cost bands" aria-label="Currency and cost bands" onClick={onEditCost} data-testid="edit-cost">
                <Icon name="gear" size={14} />
              </button>
            )}
          </div>
          {tab === "char" && onOpenCharacteristics && (
            <div className="dock-note small">
              <button className="link" onClick={onOpenCharacteristics} data-testid="dock-characteristics">
                Open the table of needed and current stars
              </button>
            </div>
          )}
          {tab === "cost" && (
            <div className="dock-note small" data-testid="cost-total">
              This diagram: <strong>{formatMoney(cost.total, state.costSettings.currency)}/mo</strong>
              {cost.outside > 0 && (
                <span className="muted">
                  {" "}
                  · {cost.outsideLabel.toLowerCase()}: {formatMoney(cost.outside, state.costSettings.currency)}/mo
                </span>
              )}
              <span className="muted"> · totals include everything inside each object</span> <VisibleOnly on={!!state.partial} />
            </div>
          )}
          {tab === "findings" && findings && findings.elsewhere > 0 && (
            <div className="dock-note small" data-testid="dock-findings-elsewhere">
              {plural(findings.elsewhere, "finding")} {findings.elsewhere === 1 ? "is" : "are"} about lines, diagrams or the project.{" "}
              <button className="link" onClick={findings.onOpen}>
                Open the Findings page
              </button>
            </div>
          )}
          {tab === "coupling" && metrics?.data && (
            <div className="dock-note small muted dock-coupling" data-testid="dock-coupling-note">
              {metrics.data.problem ?? (
                <>
                  {levelOf(diagram)
                    ? `${coverageNote(metrics.data.levels[levelOf(diagram)!].lines)} ${COUNTED_ON[levelOf(diagram)!]}`
                    : "Counted from the modelled lines. A dependency that is not drawn is not counted."}{" "}
                  A box from outside shows the figure from its own diagram.{" "}
                </>
              )}{" "}
              <button className="link" onClick={metrics.onOpen}>
                Open the Metrics page
              </button>
            </div>
          )}
          {tab === "status" && !againstStart(state) && (
            <div className="dock-note small muted" data-testid="dock-status-note">
              Future and Removed show when the draft is compared with the main model it started from.
            </div>
          )}
          {active && c && (
            <div className="dock-values">
              {items.map((it, i) => chip(it.key, it.label, it.color, c.byKey.get(it.key) ?? 0, active.kind === "cost" ? bandRange(i, state.costSettings) : undefined))}
              {/* Every box of a draft has a status, but for one that only another compared version has. */}
              {(active.kind !== "status" || c.none > 0) && chip(NONE, noValueLabel(active), null, c.none)}
              {/* The cost tab says it beside its total. */}
              <VisibleOnly on={!!state.partial && tab !== "cost"} />
            </div>
          )}
          {!active && tab && subTabs.length > 0 && <div className="dock-note muted small">Choose one above to colour the objects.</div>}
        </div>
      )}
      {filters.length > 0 && (
        <div className="filter-row">
          {filters.map((f, i) => (
            <span className={`filter-pill ${f.mode}`} key={i}>
              <Icon name={f.mode === "focus" ? "focus" : "eyeOff"} size={12} /> {f.mode === "focus" ? "Focus" : "Hidden"}: {f.label}
              <button className="ghost icon" aria-label="Remove filter" title="Remove filter" onClick={() => setFilters(filters.filter((_, j) => j !== i))}>
                <Icon name="close" size={11} />
              </button>
            </span>
          ))}
          <button className="ghost small" onClick={() => setFilters([])} data-testid="clear-filters">
            Clear all
          </button>
        </div>
      )}
    </div>
  );
}
