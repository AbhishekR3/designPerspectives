import { useMemo, useState } from "react";
import { api } from "../api";
import { AttachmentsSection } from "../common/Attachments";
import { Discussion } from "../common/comments";
import { StickyList } from "./StickyList";
import { DecisionSection } from "./DecisionSection";
import { CatalogSection, DataSection } from "./DataSections";
import { CodePaths, NewPlannedFile, OpenCodeDiagram } from "./CodePickers";
import { Fields, Section, TagInput, TextField } from "./formParts";
import { formatMoney } from "../colourOverlays";
import { ShapeIcon } from "../canvas/typeSymbols";
import { StylePanel } from "./StylePanel";
import { shownOwner } from "../../../src/shared/owner";
import { subtreeOf, USED_BY_MIN } from "../../../src/shared/usedBy";
import { KeyCodeSection } from "./KeyCodeSection";
import { AppearsInSection } from "./AppearsInSection";
import { CouplingSection } from "./CouplingSection";
import { KIND_LABEL, type ElementSummary } from "../types";
import type { Common } from "./panelProps";
import { rateOne } from "../common/rateOne";
import { HiddenNote, Visibility } from "../common/Visibility";
import { elementSeen } from "../common/visibilityText";
import { HIDDEN_LINKS } from "../../../src/shared/hidingWords";
import { NotesEditor, DetailsEditor, TradeoffsEditor, UsageEditor, SensitiveEditor, ConnectionList, CharacteristicsEditor, CostEditor } from "./listEditors";

export function ObjectPanel({ element, ...p }: Common & { element: ElementSummary }) {
  const { state, lens, mutate, diagram } = p;
  const save = (patch: object) => mutate(() => api.updateElement(element.id, patch));
  const has = (s: (typeof lens.visibleSections)[number]) => lens.visibleSections.includes(s);
  const subtree = subtreeOf(state.elements, element.id);
  const byId = useMemo(() => new Map(state.elements.map((e) => [e.id, e])), [state.elements]);
  const inherited = shownOwner(byId, element.id);
  const users = p.usedBy(element.id);
  const incoming = state.relationships.filter((r) => subtree.has(r.destinationId) && !subtree.has(r.sourceId));
  const outgoing = state.relationships.filter((r) => subtree.has(r.sourceId) && !subtree.has(r.destinationId));
  const groups = state.tagGroups.filter((g) => !lens.hiddenTagGroups.includes(g.name));
  const parent = element.parentId ? state.elements.find((e) => e.id === element.parentId) : null;
  const [newLink, setNewLink] = useState({ label: "", url: "" });
  const drill = element.kind === "softwareSystem" ? `containers-${element.id}` : element.kind === "container" ? `components-${element.id}` : null;
  const style = state.styles[element.id] ?? {};
  // Same rule as the rest of this panel: nothing is edited in a version the person cannot change, or on a removed (ghost) box.
  const editable = !state.readOnly && !diagram.nodes.find((n) => n.id === element.id)?.ghost;
  const hasTech = element.kind === "container" || element.kind === "component";
  const seen = elementSeen(state, element.id);

  return (
    <div className="panel-body" data-testid="object-panel" tabIndex={-1}>
      <div className="panel-kind panel-kind-row">
        <span>
          {KIND_LABEL[element.kind]}
          {parent && <span className="muted"> in {parent.name}</span>} {seen && <Visibility seen={seen} focusable testId="element-seen" />}
        </span>
        <span className="row">
          {p.onAsk && (
            <button className="ghost tiny" onClick={() => p.onAsk!({ element: element.id })} title="Ask BMO a question about this (opens the chat)" data-testid="ask-element">
              Ask
            </button>
          )}
          {p.onExplain && (
            <button className="ghost tiny" onClick={() => p.onExplain!({ element: element.id }, element.name)} title="Ask BMO to explain this" data-testid="explain-element">
              Explain
            </button>
          )}
        </span>
      </div>
      {state.partial?.elements.includes(element.id) && <HiddenNote words={HIDDEN_LINKS} testId="element-hidden-links" />}
      <Fields loose>
        <TextField label="Name" value={element.name} onCommit={(v) => p.onRename(element.id, v)} testId="field-name" autoFocus={!state.readOnly && p.focusName} />
        <TextField
          label="Description"
          value={element.description}
          multiline
          onCommit={(v) => save({ description: v })}
          testId="field-description"
          hint={editable && !element.description.trim() ? p.hint("descriptions", element.id) : undefined}
        />
        {element.kind !== "person" && (
          <label className="field">
            <span>Symbol</span>
            <div className="row">
              <ShapeIcon type={element.archType || "box"} />
              <select value={element.archType || "box"} onChange={(e) => save({ archType: e.target.value })} data-testid="field-arch" style={{ flex: 1 }}>
                {state.enums.archTypes.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
          </label>
        )}
        {hasTech && has("technology") && (
          <TagInput
            label="Technology"
            value={element.technologies}
            suggestions={state.technologies}
            onChange={(v) => save({ technology: v })}
            testId="field-technology"
            hint={editable && !element.technologies.length ? p.hint("technology", element.id) : undefined}
          />
        )}
        <TextField
          label="Owner"
          value={element.owner}
          // With no owner of its own the field shows the inherited one as its placeholder; typing overrides it, clearing goes back to it.
          placeholder={!element.owner.trim() && inherited.from ? inherited.owner : undefined}
          onCommit={(v) => save({ owner: v })}
          testId="field-owner"
        />
      </Fields>
      {/* Outside the fieldset: the button stays usable in a version that cannot be changed. */}
      {!element.owner.trim() && inherited.from && (
        <p className="muted small inherited-owner" data-testid="owner-inherited">
          Inherited from{" "}
          <button className="link" onClick={() => p.onReveal(inherited.from!.id)} data-testid="owner-inherited-from">
            {inherited.from.name}
          </button>
        </p>
      )}
      <Fields loose>
        {(element.kind === "person" || element.kind === "softwareSystem") && (
          <label className="check">
            <input type="checkbox" checked={element.location === "External"} onChange={(e) => save({ external: e.target.checked })} />
            External (outside our organisation)
          </label>
        )}
        {groups.length > 0 && (
          <div className="tag-fields">
            <h4>Tags</h4>
            {groups.map((g) => (
              <label className="field inline" key={g.name}>
                <span>{g.name}</span>
                <select
                  value={element.tags[g.name] ?? ""}
                  data-testid={`tag-${g.name}`}
                  title={g.description || undefined}
                  aria-description={g.description || undefined}
                  onChange={(e) => save({ tags: { [g.name]: e.target.value || null } })}
                >
                  <option value="">—</option>
                  {g.values.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
      </Fields>
      {p.catalog && <CatalogSection key={`cat-${element.catalogId}`} element={element} catalog={p.catalog} mutate={p.mutate} readOnly={state.readOnly} />}
      {element.kind !== "person" && <DataSection key={`data-${JSON.stringify(element.data)}`} element={element} catalog={p.catalog} mutate={p.mutate} />}
      <AppearsInSection id={element.id} element appearsIn={p.appearsIn} lens={p.lens} diagram={diagram} onOpen={p.onOpen} />
      {p.coupling && element.kind !== "person" && <CouplingSection element={element} state={state} coupling={p.coupling} onReveal={p.onReveal} />}
      <DecisionSection id={element.id} name={element.name} state={state} mutate={p.mutate} onOpenDecision={p.onOpenDecision} />
      <Discussion target={{ type: "element", id: element.id }} diagramKey={diagram.key} />
      <StickyList diagram={diagram} about={element.id} />
      {element.kind !== "person" && !state.readOnly && (
        <Section title="Running system" count={(element.runUrl ? 1 : 0) + (element.otelService ? 1 : 0)} testId="sec-running">
          <TextField label="Address it runs at" value={element.runUrl} placeholder="http://localhost:3000/" onCommit={(v) => save({ runUrl: v })} testId="field-run-url" />
          <TextField label="Service name in trace files" value={element.otelService} placeholder={element.id} onCommit={(v) => save({ otelService: v })} testId="field-otel-service" />
          <p className="muted small">
            A local or test address. It is saved with the model. System testing forwards calls for this element here. In trace files, spans match this element by the file they ran in (its code paths)
            or by this service name (default: its ID or name).
          </p>
        </Section>
      )}

      {has("characteristics") && element.kind !== "person" && (
        <Section
          title="Characteristics"
          count={element.characteristics.length}
          testId="sec-characteristics"
          plain
          footer={
            p.onOpenTable &&
            (element.kind === "softwareSystem" || element.kind === "container") && (
              <button className="link" onClick={() => p.onOpenTable!(element.id)} data-testid="open-characteristics">
                Open the table
              </button>
            )
          }
        >
          <CharacteristicsEditor
            element={element}
            system={element.kind === "container" ? byId.get(element.parentId ?? "") : undefined}
            defs={state.characteristics}
            onRate={(patch) => rateOne(mutate, state.model.ref, element.id, patch)}
          />
        </Section>
      )}
      {has("cost") && element.kind !== "person" && (
        <Section title={`Cost${element.costRollup ? ` · ${formatMoney(element.costRollup, state.costSettings.currency)}/mo` : ""}`} count={element.cost.length} testId="sec-cost">
          <CostEditor element={element} currency={state.costSettings.currency} partial={!!state.partial} onSave={(r) => save({ cost: r })} />
        </Section>
      )}
      {has("details") && (
        <Section title="Details" count={element.details.length} testId="sec-details">
          <DetailsEditor tables={element.details} onSave={(t) => save({ details: t })} />
        </Section>
      )}
      {has("notes") && (
        <Section title="Notes" count={element.notes ? 1 : 0} testId="sec-notes">
          <NotesEditor value={element.notes} onSave={(v) => save({ notes: v })} canAttach={editable && !!state.can.attach} />
        </Section>
      )}
      {has("notes") && <AttachmentsSection target={{ type: "element", id: element.id }} items={element.attachments} canEdit={editable} canAttach={!!state.can.attach} mutate={p.mutate} />}
      {has("tradeoffs") && (
        <Section title="Tradeoffs" count={element.tradeoffs.length} testId="sec-tradeoffs">
          <TradeoffsEditor rows={element.tradeoffs} onSave={(r) => save({ tradeoffs: r })} />
        </Section>
      )}
      {has("usage") && (
        <Section title="Usage" count={element.usage.length} testId="sec-usage">
          <UsageEditor rows={element.usage} frequencies={state.enums.frequencies} onSave={(r) => save({ usage: r })} />
        </Section>
      )}
      {has("sensitive") && (
        <Section title="Sensitive information" count={element.sensitive.length} testId="sec-sensitive">
          <SensitiveEditor rows={element.sensitive} levels={state.enums.sensitivity} onSave={(r) => save({ sensitive: r })} />
        </Section>
      )}
      {has("code") && (
        <Section
          title="Code"
          count={element.codePaths.length}
          testId="sec-code"
          footer={element.kind !== "person" && element.codePaths.length > 0 ? <OpenCodeDiagram onOpen={() => p.onOpen(`code-${element.id}`)} /> : undefined}
        >
          <CodePaths paths={element.codePaths} onSave={(paths) => save({ codePaths: paths })} />
          {(element.kind === "component" || element.kind === "container") && state.model.ref.startsWith("draft:") && !state.readOnly && (
            <NewPlannedFile ownerId={element.id} paths={element.codePaths} mutate={mutate} onOpenFile={p.onOpenFile} />
          )}
        </Section>
      )}
      {has("code") && <KeyCodeSection element={element} editable={editable} save={(patch) => save(patch)} onOpenFile={p.onOpenFile} onPropose={p.onProposeKeyCode} modelRef={state.model.ref} />}
      <Section title="Links" count={element.links.length + (element.url ? 1 : 0)}>
        <Fields>
          <TextField label="Main link (URL)" value={element.url} onCommit={(v) => save({ url: v })} placeholder="https://" />
          <ul className="links">
            {element.links.map((l, i) => (
              <li key={i}>
                <a href={l.url} target="_blank" rel="noreferrer">
                  {l.label || l.url}
                </a>
                <button className="icon edit-only" aria-label="Remove link" title="Remove link" onClick={() => save({ links: element.links.filter((_, j) => j !== i) })}>
                  ×
                </button>
              </li>
            ))}
          </ul>
          <div className="row edit-only">
            <input placeholder="Label" value={newLink.label} onChange={(e) => setNewLink({ ...newLink, label: e.target.value })} />
            <input placeholder="https://" value={newLink.url} onChange={(e) => setNewLink({ ...newLink, url: e.target.value })} />
            <button
              disabled={!newLink.url.trim()}
              onClick={async () => {
                if (await save({ links: [...element.links, newLink] })) setNewLink({ label: "", url: "" });
              }}
            >
              Add
            </button>
          </div>
        </Fields>
      </Section>
      {!state.readOnly && (
        <Section title="Appearance" count={Object.keys(style).length} testId="sec-style">
          <StylePanel target={element.id} style={style} edge={false} mutate={mutate} />
        </Section>
      )}

      {users.length >= USED_BY_MIN && (
        <div className="connections used-by" data-testid="used-by-list">
          <p className="small">
            Used by {users.length}:{" "}
            {users.map((u, i) => (
              <span key={u}>
                {i > 0 && ", "}
                <button className="link" onClick={() => p.onReveal(u)} data-testid={`used-by-user-${u}`}>
                  {byId.get(u)?.name ?? u}
                </button>
              </span>
            ))}
          </p>
        </div>
      )}
      <ConnectionList
        title="Incoming"
        direction="incoming"
        rels={incoming}
        other={(r) => r.sourceId}
        inside={(r) => r.destinationId}
        self={element}
        state={state}
        onReveal={p.onReveal}
        testId="incoming"
        editable={editable}
        showTechnology={has("technology")}
        mutate={mutate}
      />
      <ConnectionList
        title="Outgoing"
        direction="outgoing"
        rels={outgoing}
        other={(r) => r.destinationId}
        inside={(r) => r.sourceId}
        self={element}
        state={state}
        onReveal={p.onReveal}
        testId="outgoing"
        editable={editable}
        showTechnology={has("technology")}
        mutate={mutate}
      />
      <div className="panel-actions">
        {drill && <button onClick={() => p.onOpen(drill)}>Open {element.kind === "softwareSystem" ? "containers" : "components"}</button>}
        {element.kind === "softwareSystem" && <button onClick={() => p.onOpen(`context-${element.id}`)}>Open context</button>}
        {!state.readOnly && (
          <button onClick={() => p.onDuplicate(element.id)} data-testid="duplicate-element">
            Duplicate
          </button>
        )}
        {(element.kind === "container" || element.kind === "component") && !state.readOnly && !diagram.compare?.removed && !diagram.nodes.find((n) => n.id === element.id)?.ghost && (
          <button onClick={() => p.onMove(element.id)} title={`Move to another ${element.kind === "container" ? "software system" : "container"}`} data-testid="move-element">
            Move to…
          </button>
        )}
        {!state.readOnly && (
          <button className="danger" data-testid="delete-element" onClick={() => p.onDeleteElement(element.id)}>
            Delete
          </button>
        )}
      </div>
    </div>
  );
}
