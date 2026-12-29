/** The list of changes against the compared version, their field details, and the read-only panel of a removed object. */
import { ratingsChangeText, SAME_STARS } from "../../../src/shared/characteristics";
import { impactWords } from "../common/impactText";
import { plural } from "../common/plural";
import { CHANGE_GROUPS, GROUP_LABEL, kindLabel, stepsChangeText } from "./changeWords";
import { lineOffDiagram, onlyOffDiagram } from "./ghostText";
import { CHANGE_LABEL } from "../colourOverlays";
import { useColours } from "../hooks/useTheme";
import { fileChangeWords } from "../../../src/shared/codeChangeWords";
import { conditionText } from "../../../src/shared/conditions";
import { contractListText } from "../../../src/shared/contractText";
import { accessListText } from "../../../src/shared/dataAccess";
import { KIND_LABEL, type AppState, type ChangeSet, type Condition, type ContractRef, type DataAccess, type DiagramEdge, type DiagramNode, type FieldChange, type ObjectChange } from "../types";
import { EmptyNote } from "../common/Empty";

/** A file that is in both versions, when only its place in the model came or went. */

/**
 * Every change, grouped by type. Clicking one opens the diagram that shows it (a decision: the decision).
 * `partial`: this person's role has a "Cannot see" list, so an empty list is not the same as no change.
 */
export function ChangeList({ changes, onPick, partial = false }: { changes: ChangeSet; onPick?(c: ObjectChange): void; partial?: boolean }) {
  const colours = useColours();
  const groups = CHANGE_GROUPS.filter((g) => changes[g]?.length);
  if (!groups.length && !changes.code.length)
    return (
      <EmptyNote>
        No changes{partial ? " in the parts you can see" : ""}
        {changes.summary.layout ? ` (only ${plural(changes.summary.layout, "layout change")})` : ""}.
      </EmptyNote>
    );
  return (
    <div className="change-list" data-testid="change-list">
      {groups.map((g) => (
        <div key={g}>
          <h4>
            {GROUP_LABEL[g]} <span className="muted">{changes[g].length}</span>
          </h4>
          <ul>
            {changes[g].map((c) => (
              <li key={`${c.type}-${c.id}`}>
                <button
                  className="link change-item"
                  disabled={!onPick || (!c.homeKey && !(c.type === "decision" && c.change !== "removed"))}
                  onClick={() => onPick?.(c)}
                  title={c.fields.map((f) => f.label).join(", ") || undefined}
                  data-testid={`change-${c.id}`}
                >
                  <span className="dot" style={{ background: colours.change[c.change] }} />
                  <span className="change-name">{c.name}</span>
                  <span className="muted small">
                    {kindLabel(c)} · {CHANGE_LABEL[c.change].toLowerCase()}
                    {c.fields.length > 0 && `: ${c.fields.map((f) => f.label.toLowerCase()).join(", ")}`}
                  </span>
                </button>
                {/* An acknowledgement, a mark, a preset and a rule have no panel of their own: the reason, the date, or before and after, is shown here. */}
                {(c.type === "acknowledgement" || c.type === "mark" || (c.type === "setting" && c.kind === "rules")) &&
                  c.fields.filter((f) => f.field !== "content").map((f) => <FieldDiff key={f.field} f={f} />)}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {changes.code.length > 0 && (
        <div data-testid="code-changes">
          <h4>
            Code{" "}
            {changes.summary.code > 0 && (
              <span className="muted">
                {changes.summary.code} file{changes.summary.code === 1 ? "" : "s"}
              </span>
            )}
          </h4>
          <ul>
            {changes.code.map((c) => (
              <li key={c.ownerId || "none"}>
                <button
                  className="link change-item"
                  disabled={!onPick || !c.homeKey}
                  onClick={() => onPick?.({ id: c.ownerId, type: "setting", kind: "code", name: c.ownerName, change: "changed", fields: [], homeKey: c.homeKey })}
                  data-testid={`code-change-${c.ownerId || "none"}`}
                >
                  <span className="dot" style={{ background: colours.change.inner }} />
                  <span className="change-name">{c.ownerName}</span>
                  <span className="muted small">
                    {c.files.map((f) => `${f.path.split("/").pop()} ${fileChangeWords(f)}`).join(", ")}
                    {c.imports.length > 0 && ` · ${c.imports.length} import${c.imports.length === 1 ? "" : "s"} ${[...new Set(c.imports.map((i) => i.change))].join("/")}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Field-by-field changes of one object, shown at the top of its panel. */
export function ChangeDetails({ change, against }: { change: ObjectChange; against: string }) {
  const colours = useColours();
  return (
    <div className={`change-box ${change.change}`} data-testid="change-details" style={{ ["--chip" as string]: colours.change[change.change] }}>
      <div className="change-box-head">
        <span className="dot" style={{ background: colours.change[change.change] }} />
        {CHANGE_LABEL[change.change]} <span className="muted">compared with {against}</span>
      </div>
      {change.fields.map((f) => (
        <FieldDiff key={f.field} f={f} />
      ))}
    </div>
  );
}

/** `added`: the object was not there before, so there is only what it has. */
export function FieldDiff({ f, added = false }: { f: FieldChange; added?: boolean }) {
  if (f.field === "other") return <div className="small muted">{added ? "Other stored data is different." : "Other stored data changed."}</div>;
  if (f.field === "ratingsSetAgain")
    return (
      <div className="field-diff small">
        <div className="muted">{f.label}</div>
        <div>{SAME_STARS}</div>
      </div>
    );
  // The ratings and the steps of a flow in words, only the rows that are not the same on both sides.
  const words = f.field === "characteristics" ? ratingsChangeText(f.before, f.after) : f.field === "steps" ? stepsChangeText(f.before, f.after) : null;
  return (
    <div className={`field-diff small${f.field === "reason" ? " as-typed" : ""}`}>
      <div className="muted">{f.label}</div>
      {/* The colour and the line through say which is which only to the eye. */}
      {!added && (
        <>
          <span className="visually-hidden">Before: </span>
          <div className="before" title="Before">
            {words ? words.before : fieldShown(f, f.before)}
          </div>
          <span className="visually-hidden">After: </span>
        </>
      )}
      <div className="after" title={added ? undefined : "After"}>
        {words ? words.after : fieldShown(f, f.after)}
      </div>
    </div>
  );
}

/** A field's value in words: a condition or data access as dp diff words them, never JSON. */
function fieldShown(f: FieldChange, v: unknown): string {
  if (f.field === "condition") return v ? conditionText(v as Condition) || "none" : "none";
  if (f.field === "impacts") return Array.isArray(v) ? impactWords(v as string[]) || "none" : show(v);
  if (f.field === "dataAccess") return Array.isArray(v) && v.length ? accessListText(v as DataAccess[]) : "none";
  if (f.field === "contracts") return contractListText(Array.isArray(v) ? (v as ContractRef[]) : []);
  return show(v);
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) {
    if (!v.length) return "—";
    if (v.every((x) => typeof x === "string")) return v.join(", ");
    return v
      .map((x) =>
        typeof x === "object" && x
          ? Object.values(x)
              .filter((y) => typeof y === "string" || typeof y === "number")
              .join(" · ")
          : String(x),
      )
      .join("; ");
  }
  if (typeof v === "object") {
    const entries = Object.entries(v as Record<string, unknown>);
    return entries.length ? entries.map(([k, x]) => `${k}: ${String(x)}`).join(", ") : "—";
  }
  return String(v);
}

/** A box or line that only the compared version has. */
export function GhostPanel({ node, edge, state, against }: { node?: DiagramNode; edge?: DiagramEdge; state: AppState; against: string }) {
  const off = node ? onlyOffDiagram(node, state) : !!edge && lineOffDiagram(edge, state);
  return (
    <div className="panel-body" data-testid="ghost-panel">
      <div className="panel-kind">
        {node ? KIND_LABEL[node.kind] : "Relationship"} · {off ? "not on this diagram any more" : "not in this version"}
      </div>
      <h2 className="panel-title">{node ? node.name : edge?.description || "Relationship"}</h2>
      {node?.description && <p>{node.description}</p>}
      {(node?.technologies.length ?? 0) > 0 && <p className="muted small">{node!.technologies.join(", ")}</p>}
      <p className="muted small">{off ? "It is still in the model, and shown on another diagram." : `Removed: it exists in ${against} but not in the version you are looking at.`}</p>
    </div>
  );
}
