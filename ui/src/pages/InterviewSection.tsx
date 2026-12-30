/** The own page of a part of the guided import (COD-17): how far it is, what to know besides, the draft, and every question of it. */

import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { droppedWords } from "../../../src/shared/interviewWords";
import { plural } from "../common/plural";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import type { InterviewBuildResult, InterviewDropped, InterviewFileRef } from "../types";
import { ResultNotice } from "./ImportBringIn";
import { buildRefusal, canBuildDraft } from "./importPermissions";
import { interviewPath } from "./importRoute";
import { AskBmo } from "./InterviewBmo";
import { askable, CHECK_END, notesOf } from "./interviewBmoText";
import { FileRefs } from "./InterviewFields";
import { GroupPanel, PageList } from "./InterviewGroup";
import { AskLater, focusFree, NO_DRAFTS, Refused, showRefused, useHeadFocus, useKeys, when, type View } from "./InterviewParts";
import { afterBmo, BMO_SECTION, buildText, byWhom, canBuild, cardNames, CONTEXT_MAX, droppedIn, endText, goOnText, nextOpen, nextSection } from "./interviewText";

export interface BuildHooks {
  onBuilt(): void;
  /** BMO's answer is beside the questions, and what it asks is on the checklist. */
  onCards(): void;
  onOpenChecklist(): void;
}

export function SectionPage({ v, gone, build }: { v: View; gone: boolean; build: BuildHooks }) {
  const { data, section, go, toAsk } = v;
  const head = useHeadFocus();
  const box = useRef<HTMLElement>(null);
  const ask = useRef<HTMLButtonElement>(null);
  const [unsaved, setUnsaved] = useState(false);
  const saveContext = useRef<ContextSave>(() => undefined);
  // After the heading took the focus: who asked for BMO on a question's page comes for its button.
  useEffect(() => {
    if (!toAsk.current) return;
    ask.current?.focus();
    ask.current?.scrollIntoView({ block: "center" });
    toAsk.current = false;
  }, [toAsk]);
  const notes = notesOf(data.bmo, section.id);
  useKeys(v.keys, { state: { view: "section", locked: v.locked, choices: 0, enter: null }, act: () => undefined });
  const open = nextOpen(section, null);
  const asked = section.state === "open" || section.state === "final";
  // The drafts a waiting part waits for were made from the parts before it.
  const earlier = asked ? [] : data.sections!.slice(0, data.sections!.indexOf(section)).filter((s) => s.draft);
  const dropped = droppedIn(data.sections!, section.id, data.dropped);
  const toHead = () => head.current?.focus();
  const takeAway = (d: InterviewDropped) => {
    if (v.busy) return;
    const ids = [d.id, ...(d.also ?? [])];
    const said = ids.length > 1 ? "The answers are taken away." : "The answer is taken away.";
    v.save({ body: { answers: Object.fromEntries(ids.map((id) => [id, null])) }, at: "dropped", answers: ids.length, said, on: box, next: toHead });
  };
  return (
    <section className="iv-card" ref={box} data-testid="iv-section" data-section={section.id}>
      <h2 className="iv-question" tabIndex={-1} ref={head} data-testid="iv-question">
        {section.title}
      </h2>
      {gone && (
        <p className="warn-note" role="alert" data-testid="iv-gone">
          That question is not in the list any more.
        </p>
      )}
      {notes.length > 0 && (
        <ul className="warn-note stack small" aria-label="About BMO's answers" data-testid="iv-bmo-notes">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      {section.state !== "open" && (
        <p data-testid="iv-why-not">
          {section.waiting ?? section.blocked ?? (section.state === "off" ? "This part is deeper than the levels you chose at the start." : "Nothing can be answered here now.")}
        </p>
      )}
      {earlier.length > 0 && (
        <div className="row wrap">
          {earlier.map((s) => (
            <button key={s.id} type="button" onClick={() => v.onOpenDraft(s.draft!.draftId)}>
              Open the draft “{s.draft!.title}”
            </button>
          ))}
        </div>
      )}
      {asked && (
        <>
          <p data-testid="iv-end">{endText(section.counts, !v.locked && canBuild(section))}</p>
          {open !== null && !v.locked && (
            <div className="row">
              <button
                type="button"
                className={section.counts.left > 0 && !section.draft ? "primary" : undefined}
                onClick={() => void go(interviewPath(section.id, open), { replace: true })}
                data-testid="iv-first-open"
              >
                Go to the first open question
              </button>
            </div>
          )}
          {section.id === BMO_SECTION ? (
            <CheckEnd v={v} />
          ) : (
            <>
              <BuildPanel v={v} {...build} />
              <AskLater v={v} />
              <ContextBox v={v} onDirty={setUnsaved} save={saveContext} />
              {askable(section) && v.state.can.import && <AskBmo v={v} build={build} button={ask} unsaved={unsaved} onSave={(next) => saveContext.current(next)} />}
            </>
          )}
          {section.groups.map((g) => {
            const pages = section.pages.filter((p) => p.group === g.id);
            if (pages.length === 0) return null;
            return pages.length > 1 && !pages.some((p) => p.rows) ? (
              <GroupPanel key={g.id} v={v} group={g.id} page={null} drafts={NO_DRAFTS} next={toHead} />
            ) : (
              <div key={g.id} className="iv-group">
                <h3>{g.title}</h3>
                <PageList v={v} pages={pages} />
              </div>
            );
          })}
        </>
      )}
      {!!section.unplaced?.length && (
        <details className="import-details" data-testid="iv-unplaced">
          <summary>Folders below no container ({section.unplaced.length})</summary>
          <p className="muted small">dp found parts in these folders, but no container of the model has them in its code paths.</p>
          <ul>
            {section.unplaced.map((p) => (
              <li key={p}>
                <code>{p}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
      {dropped.length > 0 && (
        <details className="import-details" data-testid="iv-dropped">
          <summary>Answers without a question ({dropped.length})</summary>
          <p className="muted small">
            What these were about is not in the scan or the model any more, or another question asks about it now. No draft uses them. They are kept because they count again when it comes back, for
            example when a closed path is open again and scanned. {data.rescan ? "Scan again before you remove one." : "Remove only what you do not need any more."}
          </p>
          <ul className="import-list">
            {dropped.map((d) => (
              <li key={d.id}>
                <span>
                  {droppedWords(d)}{" "}
                  <span className="muted small">
                    {byWhom("answered", d.by, when(d.at))}
                    {d.noCode && ". dp finds no code of its own at its code path in the model: with the path put right, this is asked again"}
                  </span>
                </span>
                {!v.locked && !data.rescan && (
                  <button
                    type="button"
                    className="tiny"
                    onClick={() => takeAway(d)}
                    aria-disabled={v.busy || undefined}
                    aria-label={`Remove the ${d.also ? "answers" : "answer"} about ${droppedWords(d)}`}
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
          {v.iv.failed?.at === "dropped" && <Refused failed={v.iv.failed} />}
        </details>
      )}
    </section>
  );
}

/** The end of BMO's own part: its questions are items of the checklist, so no draft is made of them and dp keeps no text about them here. */
function CheckEnd({ v }: { v: View }) {
  const { state, data, section, go } = v;
  const next = afterBmo(data.sections!, canBuildDraft(state));
  return (
    <div className="iv-group" data-testid="iv-check-end">
      <p className="muted small">{CHECK_END}</p>
      {next && (
        <div className="row">
          <button type="button" className={section.counts.left === 0 ? "primary" : undefined} onClick={() => void go(interviewPath(next.to.id, nextOpen(next.to, null)))} data-testid="iv-go-next">
            {next.text}
          </button>
        </div>
      )}
    </div>
  );
}

interface ContextDraft {
  text: string;
  files: InterviewFileRef[];
}
const differs = (a: ContextDraft, b: ContextDraft) => a.text.trim() !== b.text.trim() || JSON.stringify(a.files) !== JSON.stringify(b.files);

/** Save the box. `next`: once it is stored, where the page is still the same. */
type ContextSave = (next?: () => void) => void;

/** Text and files about the whole part: for the reader and for BMO, never proof of an item. */
function ContextBox({ v, onDirty, save }: { v: View; /** It holds something that is not saved, or does not any more. */ onDirty(dirty: boolean): void; save: RefObject<ContextSave> }) {
  const { iv, section, busy, locked } = v;
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const stored = v.data.context[section.id];
  const base = useMemo<ContextDraft>(() => ({ text: stored?.text ?? "", files: stored?.files ?? [] }), [stored]);
  const [draft, setDraft] = useState(base);
  const latest = useRef(draft);
  latest.current = draft;
  const [seen, setSeen] = useState(base);
  if (seen !== base) {
    setSeen(base);
    if (!differs(draft, seen)) setDraft(base);
  }
  const dirty = !locked && differs(draft, base);
  useEffect(() => onDirty(dirty), [onDirty, dirty]);
  const at = `context:${section.id}`;
  const failed = iv.failed?.at === at ? iv.failed : null;
  const change = (d: ContextDraft) => {
    if (failed) iv.clearFailed();
    setDraft(d);
  };
  useUnsavedGuard(dirty, { scope: "page:import", message: "The context is not saved.", onDiscard: () => change(base) });
  if (locked && !stored) return null;
  if (locked)
    return (
      <div className="iv-group" data-testid="iv-context">
        <h3>What dp should know besides</h3>
        <p className="iv-text">{stored!.text}</p>
        <FileRefs files={stored!.files ?? []} onChange={null} onOpenFile={v.onOpenFile} />
        <p className="muted small">{byWhom("Written", stored!.by, when(stored!.at))}</p>
      </div>
    );
  const store: ContextSave = (next) => {
    if (busy || !dirty) return;
    const text = draft.text.trim();
    v.save({
      body: { context: { [section.id]: !text && draft.files.length === 0 ? null : { text, ...(draft.files.length ? { files: draft.files } : {}) } } },
      at,
      answers: 1,
      said: "The context is saved.",
      on: box,
      settle: (_, result) => {
        const now = result.context[section.id];
        // Typed after the press: it stays, and is not saved.
        if (latest.current === draft) flushSync(() => setDraft({ text: now?.text ?? "", files: now?.files ?? [] }));
        return true;
      },
      next,
      refused: () => showRefused(box.current),
    });
  };
  save.current = store;
  return (
    <div className="iv-group" ref={box} data-testid="iv-context">
      <label className="field" htmlFor={id}>
        <span>Anything else dp should know?</span>
        <textarea
          id={id}
          rows={4}
          value={draft.text}
          maxLength={CONTEXT_MAX}
          onChange={(e) => change({ ...draft, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault();
            store();
          }}
          aria-describedby={`${id}-h`}
          data-testid="iv-context-text"
        />
      </label>
      <p className="muted small" id={`${id}-h`}>
        {draft.text.length.toLocaleString("en-US")} of {CONTEXT_MAX.toLocaleString("en-US")} characters. Saved in the project and committed with it. dp never uses it as proof of anything.
      </p>
      <FileRefs files={draft.files} onChange={(files) => change({ ...draft, files })} onOpenFile={v.onOpenFile} />
      {failed && <Refused failed={failed} onRetry={() => store()} />}
      <div className="row">
        <button type="button" onClick={() => store()} aria-disabled={busy || !dirty || undefined} data-testid="iv-context-save">
          Save
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the draft of a part

function BuildPanel({ v, onBuilt, onOpenChecklist }: { v: View } & BuildHooks) {
  const { iv, data, section, busy, go } = v;
  const [built, setBuilt] = useState<InterviewBuildResult | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const failed = iv.failed?.at === section.id ? iv.failed : null;
  const c1 = data.sections!.find((s) => s.id === "c1");
  const names = useMemo(() => cardNames(section.cards), [section.cards]);
  const cardLink = (card: string) =>
    names.has(card) ? (
      <button type="button" className="link" onClick={() => void go(interviewPath(section.id, card), { replace: true })}>
        {names.get(card)}
      </button>
    ) : (
      card
    );
  if (section.level === null)
    return (
      <div className="iv-group" data-testid="iv-build">
        <p className="muted small">These answers go into the draft of {c1 ? c1.title : "the first level"} (C1).</p>
        {c1 && (
          <div className="row">
            <button
              type="button"
              className={section.counts.left === 0 ? "primary" : undefined}
              onClick={() => void go(interviewPath(c1.id, c1.state === "open" ? nextOpen(c1, null) : null))}
              data-testid="iv-go-c1"
            >
              Go on with {c1.title}
            </button>
          </div>
        )}
      </div>
    );
  // "Which containers to look inside" writes no draft: each container has its own part.
  if (section.level === "c3" && !section.container) {
    const after = nextSection(data.sections!, section.id);
    const next = after?.id === section.id ? null : after;
    return (
      <div className="iv-group" data-testid="iv-build">
        <p className="muted small">Each container you look inside has a part of its own in the list, and a draft of its own.</p>
        {next && (
          <div className="row">
            <button type="button" className={section.counts.left === 0 ? "primary" : undefined} onClick={() => void go(interviewPath(next.id, nextOpen(next, null)))} data-testid="iv-go-next">
              {goOnText(next)}
            </button>
          </div>
        )}
      </div>
    );
  }
  if (v.locked && !section.draft && !built) return null;
  const why = buildRefusal(v.state) ?? section.blocked ?? (section.ready === 0 ? (section.idle ?? "There is no answer to make a draft of yet.") : null);
  const run = async () => {
    if (busy || why) return;
    v.hush();
    setBuilt(null);
    const r = await iv.build(section.id);
    if (!r) return;
    // The app first: the draft is there, whether this page still is or not.
    onBuilt();
    // The button is gone now: the focus goes to what came of it.
    flushSync(() => setBuilt(r));
    if (focusFree()) box.current?.focus();
  };
  return (
    <div className="iv-group" data-testid="iv-build">
      {section.draft && !built ? (
        <>
          <p>The draft “{section.draft.title}” made from these answers is open. Review it, then apply it or discard it.</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => v.onOpenDraft(section.draft!.draftId)} data-testid="iv-open-draft">
              Open the draft
            </button>
          </div>
        </>
      ) : (
        !built &&
        !v.locked && (
          <>
            <div className="row wrap">
              <button
                type="button"
                className={section.counts.left === 0 ? "primary" : undefined}
                onClick={() => void run()}
                aria-disabled={busy || why !== null || undefined}
                aria-busy={iv.busy === "build"}
                aria-describedby="iv-build-why"
                data-testid="iv-build-run"
              >
                {iv.busy === "build" ? "Building…" : "Build the draft"}
              </button>
              {!why && <span className="muted small">{plural(section.ready, "answer")} ready</span>}
            </div>
            <p className="muted small" id="iv-build-why">
              {why ?? buildText(section, data.sections!)}
            </p>
          </>
        )
      )}
      {failed && (
        <>
          <Refused failed={failed} what="No draft was made" link={cardLink} onRetry={() => void run()} />
          {failed.draftId && (
            <button type="button" onClick={() => v.onOpenDraft(failed.draftId!)}>
              Open that draft
            </button>
          )}
        </>
      )}
      {built && (
        <div ref={box} tabIndex={-1} className="iv-built">
          <ResultNotice result={built} onOpenDraft={v.onOpenDraft} onOpenChecklist={onOpenChecklist} pointers={false} />
          <Built built={built} cardLink={cardLink} />
        </div>
      )}
    </div>
  );
}

/** What a build did with the answers, beside what the draft holds. */
function Built({ built, cardLink }: { built: InterviewBuildResult; cardLink(card: string): ReactNode }) {
  const fold = (id: string, title: string, items: ReactNode[], open = false) =>
    items.length > 0 && (
      <details className="import-details" open={open} data-testid={`iv-built-${id}`}>
        <summary>
          {title} ({items.length})
        </summary>
        <ul>
          {items.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      </details>
    );
  return (
    <div data-testid="iv-built">
      <p className="small">
        {plural(built.accepted, "item is", "items are")} accepted, because a person approved {built.accepted === 1 ? "it" : "them"} here.
        {built.pending > 0 &&
          ` ${plural(built.pending, "item waits", "items wait")} for your look in the draft: approved with “Approve all of these”, but dp could not check ${built.pending === 1 ? "it" : "them"}.`}
      </p>
      {fold(
        "held",
        "Answers that are not in the draft",
        built.held.map((h) => (
          <>
            {cardLink(h.card)} <span className="muted">{h.why}</span>
          </>
        )),
        true,
      )}
      {fold("unchecked", "Accepted, but dp could not check", built.unchecked)}
      {fold(
        "unchanged",
        "In the model already",
        built.unchanged.map((c) => cardLink(c)),
      )}
    </div>
  );
}
