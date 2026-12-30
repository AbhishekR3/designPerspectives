import { isExport } from "../exportMode";
import { codePanelNote, notFoundPaths } from "../common/codeOff";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { CodePaths, NewPlannedFile } from "./CodePickers";
import { Fields, Section } from "./formParts";
import { colourUpdates, commonValue, fieldPatches, resetColourUpdates, listChips, listPatches, symbolEditable, tagPatches, technologyEditable, type ElementPatch, type ListChip } from "./multiEdit";
import { ColorField, StylePanel } from "./StylePanel";
import { plural } from "../common/plural";
import type { LinkedFilesOnly } from "../hooks/useLinkedFilesOnly";
import { CODE_COVERAGE, type AmbiguousImport, type AppState, type DiagramNode, type ElementSummary, type Lens } from "../types";
import type { Common } from "./panelProps";

/** A text field for a value the selected elements may not share: empty with a "Mixed" hint, and saved only after the person typed in it. */
function MultiText({ label, value, mixed, onCommit, testId }: { label: string; value: string; mixed: boolean; onCommit(v: string): void; testId: string }) {
  const [draft, setDraft] = useState(mixed ? "" : value);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    setDraft(mixed ? "" : value);
    setTouched(false);
  }, [value, mixed]);
  const commit = () => {
    if (touched && (mixed || draft !== value)) onCommit(draft);
    setTouched(false);
  };
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="text"
        value={draft}
        placeholder={mixed ? "Mixed" : ""}
        onChange={(e) => (setDraft(e.target.value), setTouched(true))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
            (e.target as HTMLElement).blur();
          } else if (e.key === "Escape") {
            setDraft(mixed ? "" : value);
            setTouched(false);
            (e.target as HTMLElement).blur();
          }
        }}
        data-testid={testId}
      />
    </label>
  );
}

/** Chips for a list every selected element may have a part of: on all, or faded with "on 2 of 3" (a click adds it to all). */
function MultiChips({
  label,
  chips,
  suggestions,
  onAdd,
  onRemove,
  testId,
}: {
  label: string;
  chips: ListChip[];
  suggestions: string[];
  onAdd(item: string): void;
  onRemove(item: string): void;
  testId: string;
}) {
  const [text, setText] = useState("");
  const listId = useRef(`multi-${Math.random().toString(36).slice(2)}`).current;
  const add = (t: string) => {
    if (t.trim()) onAdd(t.trim());
    setText("");
  };
  return (
    <div className="field" data-testid={testId}>
      <span>{label}</span>
      <div className="chips">
        {chips.map((c) => {
          const some = c.count < c.total;
          return (
            <span className={`chip${some ? " some" : ""}`} key={c.item} data-testid={`${testId}-chip-${c.item}`}>
              {some ? (
                <button className="link" onClick={() => onAdd(c.item)} title={`On ${c.count} of ${c.total}. Click to add it to all ${c.total}.`} data-testid={`${testId}-addall-${c.item}`}>
                  {c.item}{" "}
                  <span className="muted small">
                    on {c.count} of {c.total}
                  </span>
                </button>
              ) : (
                c.item
              )}
              <button
                className="icon"
                aria-label={`Remove ${c.item} from all`}
                title={some ? `Remove ${c.item} from the ${c.count} that have it` : `Remove ${c.item} from all ${c.total}`}
                onClick={() => onRemove(c.item)}
              >
                ×
              </button>
            </span>
          );
        })}
        <input
          className="chip-input"
          list={listId}
          value={text}
          placeholder={chips.length ? "Add to all…" : "Add a technology…"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add(text);
            }
          }}
          onBlur={() => add(text)}
          data-testid={`${testId}-input`}
        />
        <datalist id={listId}>
          {suggestions
            .filter((s) => !chips.some((c) => c.item === s))
            .map((s) => (
              <option key={s} value={s} />
            ))}
        </datalist>
      </div>
    </div>
  );
}

/**
 * The right panel while several boxes are selected: how many, Delete (where deleting is allowed) and, where the version can be
 * changed, the fields every selected object has. A field shows the value they share, or "Mixed"; a change applies to all of them
 * as one edit (one undo step). Fields that some of the selected kinds do not have are left out.
 */
export function MultiPanel({
  state,
  lens,
  ids,
  canDelete,
  canEdit,
  mutate,
  onDelete,
}: {
  state: AppState;
  lens: Lens;
  ids: string[];
  canDelete: boolean;
  /** The shown version and diagram can be changed; the ids passed are the elements (not removed ghosts). */
  canEdit: boolean;
  mutate: Common["mutate"];
  onDelete(): void;
}) {
  const els = ids.map((id) => state.elements.find((e) => e.id === id)).filter((e): e is ElementSummary => !!e);
  const apply = (patches: ElementPatch[]) => (patches.length ? mutate(() => api.updateElements(patches)) : Promise.resolve(true));
  const owner = commonValue(els.map((e) => e.owner));
  const arch = commonValue(els.map((e) => e.archType || "box"));
  const groups = state.tagGroups.filter((g) => !lens.hiddenTagGroups.includes(g.name));
  const colours = (["fill", "stroke", "text"] as const).map((key) => commonValue(els.map((e) => state.styles[e.id]?.[key] ?? "")));
  const setColour = (key: "fill" | "stroke" | "text", value: string | null) => {
    const updates = colourUpdates(
      els.map((e) => e.id),
      state.styles,
      key,
      value,
    );
    return updates.length ? mutate(() => api.styles(updates)) : Promise.resolve(true);
  };
  const resetColours = () => {
    const updates = resetColourUpdates(
      els.map((e) => e.id),
      state.styles,
    );
    return updates.length ? mutate(() => api.styles(updates)) : Promise.resolve(true);
  };
  const canReset = els.some((e) => state.styles[e.id]?.fill !== undefined || state.styles[e.id]?.stroke !== undefined || state.styles[e.id]?.text !== undefined);
  const withTech = canEdit && lens.visibleSections.includes("technology") && technologyEditable(els);
  const withSymbol = canEdit && symbolEditable(els);
  return (
    <div className="panel-body" data-testid="multi-panel">
      <div className="panel-kind">Selection</div>
      <h2 className="panel-title" data-testid="multi-count">
        {ids.length} objects selected
      </h2>
      <ul className="links">
        {els.map((e) => (
          <li key={e.id}>{e.name}</li>
        ))}
      </ul>
      {canEdit && els.length > 1 && (
        <>
          <h4>Change all {els.length} together</h4>
          <Fields loose>
            <MultiText
              label="Owner"
              value={owner.mixed ? "" : owner.value}
              mixed={owner.mixed}
              onCommit={(v) =>
                void apply(
                  fieldPatches(
                    els.map((e) => ({ id: e.id, value: e.owner })),
                    "owner",
                    v.trim(),
                  ),
                )
              }
              testId="multi-owner"
            />
            {withSymbol && (
              <label className="field">
                <span>Symbol</span>
                <select
                  value={arch.mixed ? "" : arch.value}
                  onChange={(e) =>
                    e.target.value &&
                    void apply(
                      fieldPatches(
                        els.map((x) => ({ id: x.id, value: x.archType || "box" })),
                        "archType",
                        e.target.value,
                      ),
                    )
                  }
                  data-testid="multi-arch"
                >
                  {arch.mixed && (
                    <option value="" disabled>
                      Mixed
                    </option>
                  )}
                  {state.enums.archTypes.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {withTech && (
              <MultiChips
                label="Technology"
                chips={listChips(els.map((e) => e.technologies ?? []))}
                suggestions={state.technologies}
                onAdd={(item) =>
                  void apply(
                    listPatches(
                      els.map((e) => ({ id: e.id, list: e.technologies ?? [] })),
                      "technology",
                      { add: item },
                    ),
                  )
                }
                onRemove={(item) =>
                  void apply(
                    listPatches(
                      els.map((e) => ({ id: e.id, list: e.technologies ?? [] })),
                      "technology",
                      { remove: item },
                    ),
                  )
                }
                testId="multi-technology"
              />
            )}
            {groups.length > 0 && (
              <div className="tag-fields">
                <h4>Tags</h4>
                {groups.map((g) => {
                  const v = commonValue(els.map((e) => e.tags[g.name] ?? ""));
                  return (
                    <label className="field inline" key={g.name}>
                      <span>{g.name}</span>
                      <select value={v.mixed ? "__mixed__" : v.value} onChange={(e) => void apply(tagPatches(els, g.name, e.target.value || null))} data-testid={`multi-tag-${g.name}`}>
                        {v.mixed && (
                          <option value="__mixed__" disabled>
                            Mixed
                          </option>
                        )}
                        <option value="">—</option>
                        {g.values.map((x) => (
                          <option key={x.name} value={x.name}>
                            {x.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
            )}
          </Fields>
          <div data-testid="multi-colours">
            <h4>Colours</h4>
            {(["fill", "stroke", "text"] as const).map((key, i) => (
              <ColorField
                key={key}
                label={key === "fill" ? "Fill" : key === "stroke" ? "Border" : "Text"}
                value={colours[i]!.mixed ? undefined : colours[i]!.value || undefined}
                mixed={colours[i]!.mixed}
                onCommit={(v) => void setColour(key, v)}
                testId={`multi-style-${key}`}
              />
            ))}
            <button onClick={() => void resetColours()} disabled={!canReset} data-testid="multi-style-reset">
              Reset
            </button>
          </div>
          {!(technologyEditable(els) && symbolEditable(els)) && (
            <p className="muted small">Technology and Symbol are shown when every selected object can have them: containers and components for Technology, anything but people for Symbol.</p>
          )}
        </>
      )}
      <p className="muted small">{canEdit && "Drag one of them to move them all, or use the arrow keys. "}Click empty canvas to clear the selection.</p>
      {canDelete && (
        <div className="panel-actions">
          <button className="danger" onClick={onDelete} data-testid="multi-delete">
            Delete {ids.length} objects
          </button>
        </div>
      )}
    </div>
  );
}

/** "Only files on a line to another element", and how many files that leaves. */
function LinkedOnly({ linked }: { linked: LinkedFilesOnly }) {
  const reason = useId();
  const none = linked.linked === 0;
  return (
    <div className="code-only-linked">
      <label>
        <input type="checkbox" checked={linked.on} disabled={none} aria-describedby={none ? reason : undefined} onChange={(e) => linked.set(e.target.checked)} data-testid="code-only-linked" /> Only
        files on a line to another element
      </label>
      <p className="muted small" role="status" data-testid="code-linked-count">
        {linked.on ? linked.linked : linked.files} of {plural(linked.files, "file")} shown
      </p>
      {none && (
        <p className="muted small" id={reason}>
          No file here is on a line to another element.
        </p>
      )}
    </div>
  );
}

/** The imports that match more than one file (Wave 5b): no line is drawn for them; BMO can be asked which file is meant. */
function AmbiguousImports({ list, more, onOpenFile, onAsk }: { list: AmbiguousImport[]; more: number; onOpenFile: Common["onOpenFile"]; onAsk?(): void }) {
  if (list.length + more === 0) return null;
  return (
    <details className="code-ambiguous" data-testid="code-ambiguous">
      <summary>Imports that match several files ({list.length + more})</summary>
      <p className="muted small">dp does not guess, so no line is drawn for these.</p>
      <ul>
        {list.map((a) => (
          <li key={`${a.file}:${a.line}:${a.spec}`} data-testid="code-ambiguous-row">
            <button type="button" className="link" onClick={() => onOpenFile(a.file, { from: a.line, to: a.line })}>
              {a.file}:{a.line}
            </button>{" "}
            <code>{a.spec}</code>
            <p className="muted small">
              matches {plural(a.matches, "file")}: {a.candidates.join(", ")}
              {a.matches > a.candidates.length ? `, and ${a.matches - a.candidates.length} more` : ""}
            </p>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="muted small">{plural(more, "more import")} not listed.</p>}
      {onAsk && (
        <button type="button" className="small" onClick={onAsk} data-testid="code-ask-imports">
          Ask BMO
        </button>
      )}
    </details>
  );
}

export function CodeDiagramPanel(p: Common & { linkedOnly?: LinkedFilesOnly; pin?: ReactNode; onResolveImports?(id: string, name: string): void }) {
  const { state, diagram, mutate } = p;
  const ownerId = diagram.scope!;
  const isRel = state.relationships.some((r) => r.id === ownerId);
  const owner = isRel ? state.relationships.find((r) => r.id === ownerId)! : state.elements.find((e) => e.id === ownerId)!;
  if (!owner || !diagram.code) return null;
  const noCode = codePanelNote(diagram.code, state.codeOff ?? null, isExport());
  const notFound = notFoundPaths(diagram.code, isExport());
  const save = (paths: string[]) => mutate(() => (isRel ? api.updateRelationship(ownerId, { codePaths: paths }) : api.updateElement(ownerId, { codePaths: paths })));
  return (
    <div className="panel-body" data-testid="code-panel">
      <div className="panel-kind">Code</div>
      <h2 className="panel-title">{diagram.code.ownerName}</h2>
      {p.pin}
      {!noCode && <p className="muted small">Files appear as boxes; lines between them are imports found by scanning the code. Double-click a file to open it.</p>}
      {!isRel && (
        <p className="muted small" data-testid="code-outside-help">
          Faded boxes are other parts of the model that connect to this one. Each line goes to the file where the call leaves, or arrives. A solid line is a file you set on the relationship, a dashed
          one is guessed from imports, a dotted one ends at this element's own box because no file is known.
          {!state.readOnly && " Click a line and choose “Leaves from file” or “Arrives at file” to set it."}
        </p>
      )}
      <p className="muted small" data-testid="code-coverage">
        {CODE_COVERAGE}
      </p>
      {p.linkedOnly?.offered && <LinkedOnly linked={p.linkedOnly} />}
      {noCode && (
        <p className={isExport() ? "muted" : "warning"} data-testid="code-panel-off">
          {noCode}
        </p>
      )}
      <Fields>
        <CodePaths paths={diagram.code.paths} onSave={save} />
      </Fields>
      {notFound.length > 0 && <p className="warning">Not found in the code folder: {notFound.join(", ")}</p>}
      {diagram.code.truncated && <p className="muted small">Only the first files are shown.</p>}
      <AmbiguousImports
        list={diagram.code.ambiguous ?? []}
        more={diagram.code.ambiguousMore ?? 0}
        onOpenFile={p.onOpenFile}
        onAsk={!isRel && !isExport() && p.onResolveImports ? () => p.onResolveImports!(ownerId, diagram.code!.ownerName) : undefined}
      />
      {state.model.ref.startsWith("draft:") && !state.readOnly && diagram.code.hasRoot && <NewPlannedFile ownerId={ownerId} paths={diagram.code.paths} mutate={mutate} onOpenFile={p.onOpenFile} />}
    </div>
  );
}

export function FilePanel({ node, ...p }: Common & { node: DiagramNode }) {
  const imports = p.diagram.edges.filter((e) => e.source === node.id && e.id.startsWith("file:")).map((e) => e.target);
  const importedBy = p.diagram.edges.filter((e) => e.target === node.id && e.id.startsWith("file:")).map((e) => e.source);
  const name = (id: string) => p.diagram.nodes.find((n) => n.id === id)?.name ?? id;
  // Relationships to other parts of the model that leave from, or arrive at, this file.
  const calls = p.diagram.edges.filter((e) => !e.id.startsWith("file:") && (e.source === node.id || e.target === node.id));
  return (
    <div className="panel-body" data-testid="file-panel">
      <div className="panel-kind">File</div>
      <h2 className="panel-title">{node.name}</h2>
      <div className="muted small">{node.filePath}</div>
      <button className="primary" onClick={() => p.onOpenFile(node.filePath!)} data-testid="open-file">
        {p.state.model.ref.startsWith("draft:") && !p.state.readOnly ? "Open file to plan a change" : "Open file"}
      </button>
      <div className="connections">
        <h4>
          Imports <span className="count">{imports.length}</span>
        </h4>
        <ul>
          {imports.map((i) => (
            <li key={i}>{name(i)}</li>
          ))}
        </ul>
        <h4>
          Imported by <span className="count">{importedBy.length}</span>
        </h4>
        <ul>
          {importedBy.map((i) => (
            <li key={i}>{name(i)}</li>
          ))}
        </ul>
        {calls.length > 0 && (
          <>
            <h4>
              Calls to and from other parts <span className="count">{calls.length}</span>
            </h4>
            <ul data-testid="file-calls">
              {calls.map((e) => (
                <li key={e.id}>
                  {e.source === node.id ? "Leaves to " : "Arrives from "}
                  {name(e.source === node.id ? e.target : e.source)}
                  {e.description ? `: ${e.description}` : ""}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {!p.state.readOnly && (
        <Section title="Appearance">
          <StylePanel target={node.id} style={node.style} edge={false} mutate={p.mutate} />
        </Section>
      )}
    </div>
  );
}
