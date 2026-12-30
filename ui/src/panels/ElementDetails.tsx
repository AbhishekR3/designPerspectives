/** The Details tab of the element panel: what the element is, and what is written about it. */

import { useMemo, useState } from "react";
import { api } from "../api";
import { AttachmentsSection } from "../common/Attachments";
import { Discussion } from "../common/comments";
import { StickyList } from "./StickyList";
import { CatalogSection, DataSection } from "./DataSections";
import { CodePaths, NewPlannedFile, OpenCodeDiagram } from "./CodePickers";
import { Fields, Section, TagInput, TextField } from "./formParts";
import { formatMoney } from "../colourOverlays";
import { ShapeIcon } from "../canvas/typeSymbols";
import { StylePanel } from "./StylePanel";
import { shownOwner } from "../../../src/shared/owner";
import { KeyCodeSection } from "./KeyCodeSection";
import { CouplingSection } from "./CouplingSection";
import type { ElementSummary } from "../types";
import type { Common } from "./panelProps";
import { rateOne } from "../common/rateOne";
import { DeprecatedField } from "./DeprecatedField";
import { NotesEditor, DetailsEditor, TradeoffsEditor, UsageEditor, SensitiveEditor, CharacteristicsEditor, CostEditor } from "./listEditors";

/** `editable`: the version can be changed and the box is not a removed one. */
export function ElementDetails({ element, editable, ...p }: Common & { element: ElementSummary; editable: boolean }) {
  const { state, lens, mutate, diagram } = p;
  const save = (patch: object) => mutate(() => api.updateElement(element.id, patch));
  const has = (s: (typeof lens.visibleSections)[number]) => lens.visibleSections.includes(s);
  const byId = useMemo(() => new Map(state.elements.map((e) => [e.id, e])), [state.elements]);
  const inherited = shownOwner(byId, element.id);
  const groups = state.tagGroups.filter((g) => !lens.hiddenTagGroups.includes(g.name));
  const [newLink, setNewLink] = useState({ label: "", url: "" });
  const style = state.styles[element.id] ?? {};
  const hasTech = element.kind === "container" || element.kind === "component";

  return (
    <>
      <Fields loose>
        <TextField label="Name" value={element.name} onCommit={(v) => p.onRename(element.id, v)} testId="field-name" part="name" autoFocus={!state.readOnly && p.focusName} />
        <TextField
          label="Description"
          value={element.description}
          multiline
          onCommit={(v) => save({ description: v })}
          testId="field-description"
          part="description"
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
            technologies
            label="Technology"
            value={element.technologies}
            suggestions={state.technologies}
            onChange={(v) => save({ technology: v })}
            testId="field-technology"
            part="technology"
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
          part="dp.owner"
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
      <DeprecatedField element={element} editable={editable} state={state} diagram={diagram} mutate={mutate} />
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
                  data-part={`dp.tag.${g.name}`}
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
      {p.coupling && element.kind !== "person" && <CouplingSection element={element} state={state} coupling={p.coupling} onReveal={p.onReveal} />}
      <Discussion target={{ type: "element", id: element.id }} diagramKey={diagram.key} />
      <StickyList diagram={diagram} about={element.id} />
      {element.kind !== "person" && !state.readOnly && (
        <Section title="Running system" count={(element.runUrl ? 1 : 0) + (element.otelService ? 1 : 0)} testId="sec-running" part="running">
          <TextField label="Address it runs at" value={element.runUrl} placeholder="http://localhost:3000/" onCommit={(v) => save({ runUrl: v })} testId="field-run-url" part="dp.run.url" />
          <TextField
            label="Service name in trace files"
            value={element.otelService}
            placeholder={element.id}
            onCommit={(v) => save({ otelService: v })}
            testId="field-otel-service"
            part="dp.otel.service"
          />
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
          part="dp.characteristics"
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
        <Section title={`Cost${element.costRollup ? ` · ${formatMoney(element.costRollup, state.costSettings.currency)}/mo` : ""}`} count={element.cost.length} testId="sec-cost" part="dp.cost">
          <CostEditor element={element} currency={state.costSettings.currency} partial={!!state.partial} onSave={(r) => save({ cost: r })} />
        </Section>
      )}
      {has("details") && (
        <Section title="Details" count={element.details.length} testId="sec-details" part="dp.details">
          <DetailsEditor tables={element.details} onSave={(t) => save({ details: t })} />
        </Section>
      )}
      {has("notes") && (
        <Section title="Notes" count={element.notes ? 1 : 0} testId="sec-notes" part="notes">
          <NotesEditor value={element.notes} onSave={(v) => save({ notes: v })} canAttach={editable && !!state.can.attach} />
        </Section>
      )}
      {has("notes") && <AttachmentsSection target={{ type: "element", id: element.id }} items={element.attachments} canEdit={editable} canAttach={!!state.can.attach} mutate={p.mutate} />}
      {has("tradeoffs") && (
        <Section title="Tradeoffs" count={element.tradeoffs.length} testId="sec-tradeoffs" part="dp.tradeoffs">
          <TradeoffsEditor rows={element.tradeoffs} onSave={(r) => save({ tradeoffs: r })} />
        </Section>
      )}
      {has("usage") && (
        <Section title="Usage" count={element.usage.length} testId="sec-usage" part="dp.usage">
          <UsageEditor rows={element.usage} frequencies={state.enums.frequencies} onSave={(r) => save({ usage: r })} />
        </Section>
      )}
      {has("sensitive") && (
        <Section title="Sensitive information" count={element.sensitive.length} testId="sec-sensitive" part="dp.sensitive">
          <SensitiveEditor rows={element.sensitive} levels={state.enums.sensitivity} onSave={(r) => save({ sensitive: r })} />
        </Section>
      )}
      {has("code") && (
        <Section
          title="Code"
          count={element.codePaths.length}
          testId="sec-code"
          part="dp.code.paths"
          footer={element.kind !== "person" && element.codePaths.length > 0 ? <OpenCodeDiagram onOpen={() => p.onOpen(`code-${element.id}`)} /> : undefined}
        >
          <CodePaths paths={element.codePaths} onSave={(paths) => save({ codePaths: paths })} />
          {(element.kind === "component" || element.kind === "container") && state.model.ref.startsWith("draft:") && !state.readOnly && (
            <NewPlannedFile ownerId={element.id} paths={element.codePaths} mutate={mutate} onOpenFile={p.onOpenFile} />
          )}
        </Section>
      )}
      {has("code") && <KeyCodeSection element={element} editable={editable} save={(patch) => save(patch)} onOpenFile={p.onOpenFile} onPropose={p.onProposeKeyCode} modelRef={state.model.ref} />}
      <Section title="Links" count={element.links.length + (element.url ? 1 : 0)} part="dp.links">
        <Fields>
          <TextField label="Main link (URL)" value={element.url} onCommit={(v) => save({ url: v })} placeholder="https://" part="url" />
          <ul className="links">
            {element.links.map((l, i) => (
              <li key={i} data-part={i}>
                <a href={l.url} target="_blank" rel="noreferrer">
                  {l.label || l.url}
                </a>
                <button className="icon edit-only" aria-label="Remove link" title="Remove link" onClick={() => save({ links: element.links.filter((_, j) => j !== i) })}>
                  ×
                </button>
              </li>
            ))}
          </ul>
          <div className="row edit-only" data-typed={newLink.label.trim() || newLink.url.trim() ? "true" : undefined}>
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
    </>
  );
}
