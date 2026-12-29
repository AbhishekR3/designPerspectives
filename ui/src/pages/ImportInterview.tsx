/**
 * The guided import (COD-17): dp shows what the scan found and asks about the rest, one question at a time, and an approved
 * answer becomes part of a draft. Every question is drawn from its data alone (`InterviewCard`), so no file here knows a kind of
 * question. The questions, their order and every count are the server's: nothing moves before an answer is stored.
 *
 * This file is the page: the parts, what is said after a save, the keys (`interviewKey`, while the focus is inside the page) and
 * what comes after a save (`runSave`). The views are `InterviewCard` (one question), `InterviewRows` (a row per question) and
 * `InterviewSection` (a part's own page). Each move puts the focus on the new question, so a keyboard alone is enough.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Icon } from "../common/icons";
import { usePageEscape } from "../common/usePageEscape";
import { useBmoStatus } from "../hooks/useBmo";
import type { ChecklistApi } from "../hooks/useChecklist";
import { useInterview } from "../hooks/useInterview";
import { dialogOpen } from "../panels/formParts";
import type { AppState, InterviewSection } from "../types";
import { needsText } from "../common/permissionText";
import { interviewPath, type ImportRoute } from "./importRoute";
import { useAsks } from "./InterviewBmo";
import { hintsByCard } from "./interviewBmoText";
import { CardView } from "./InterviewCard";
import type { OpenFile } from "./InterviewFields";
import { keepFocus, targetOf, useHeadFocus, type KeyMap, type View } from "./InterviewParts";
import { RowsPage } from "./InterviewRows";
import { heldMoves, runSave } from "./interviewSave";
import { SectionPage, type BuildHooks } from "./InterviewSection";
import { BMO_SECTION, canGrow, cardNames, cardsOf, cardsText, doneOf, growText, interviewKey, placeIn, savedText, sectionWords, standingText, startOf } from "./interviewText";

export interface InterviewPageProps {
  state: AppState;
  route: Extract<ImportRoute, { view: "interview" }>;
  /** Show another address of the Import page. `app`: dp moves by itself, so it never asks about unsaved text. False: the move did not happen. */
  go(page: string, o?: { replace?: boolean; app?: boolean }): Promise<boolean>;
  refresh(): Promise<unknown>;
  onOpenDraft(draftId: string): void;
  checklist: ChecklistApi;
  onOpenChecklist(): void;
  onOpenFile: OpenFile;
}

const NO_KEYS: KeyMap["state"] = { view: "section", locked: true, choices: 0, enter: null };
const NOTHING_SAID = { text: "", lines: [] as string[] };

export function ImportInterview({ state, route, go, refresh, onOpenDraft, checklist, onOpenChecklist, onOpenFile }: InterviewPageProps) {
  const iv = useInterview(state.version);
  const { data, clearFailed } = iv;
  const [said, setSaid] = useState(NOTHING_SAID);
  const keys = useRef<KeyMap | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [moves] = useState(heldMoves);
  const { status: bmo } = useBmoStatus();
  const hints = useMemo(() => hintsByCard(data?.bmo), [data]);
  const toAsk = useRef(false);
  const asks = useAsks();
  useEffect(() => root.current?.focus({ preventScroll: true }), []);

  const mayAnswer = state.can.import;
  const busy = iv.busy !== null;
  const place = data?.sections && route.section !== null ? placeIn(data.sections, route.section, route.page) : null;
  const section = place?.section ?? null;
  // BMO's questions are items of the checklist, with the permission of the checklist.
  const checks = section?.id === BMO_SECTION;

  // The bare address opens where the person left off.
  useEffect(() => {
    if (route.section !== null || !data?.sections) return;
    const to = startOf(data);
    if (to) void go(interviewPath(to.section, to.page), { replace: true, app: true });
  }, [route.section, data, go]);

  const hush = useCallback(() => setSaid(NOTHING_SAID), []);
  /** A move the person makes waits for a save that runs. Once it is made, what was said about the last save or refused is over. */
  const walk = useCallback<InterviewPageProps["go"]>(
    (page, o) => {
      const now = async () => {
        const went = await go(page, o);
        if (went && !o?.app) {
          hush();
          clearFailed();
        }
        return went;
      };
      if (o?.app) return now();
      return new Promise<boolean>((done) => {
        const make = () => void now().then(done);
        if (!moves.hold(make, () => done(false))) make();
      });
    },
    [go, hush, clearFailed, moves],
  );

  // One step back, as the button "Import page". A field keeps the key.
  usePageEscape(root, () => void walk("import"), { notFromFields: true });

  const save: View["save"] = (s) => {
    if (!section) return;
    hush();
    const partOf = (r: { sections: readonly InterviewSection[] | null }) => r.sections?.find((x) => x.id === section.id) ?? section;
    void runSave(moves, {
      send: () => iv.save(s.body, s.at),
      stored: (r) => {
        // "I don't know" puts a question on the checklist, and another answer takes it off.
        void checklist.reload();
        const now = partOf(r);
        const names = cardNames(now.cards);
        setSaid({
          text: s.said ?? savedText(s.answers - r.skipped.length, section.counts.total, now.counts.total),
          lines: [...r.notes, ...r.skipped.map((x) => `${names.get(x.id) ?? x.id}: ${x.why}`)],
        });
      },
      here: () => s.on.current !== null,
      settle: (r) => s.settle?.(partOf(r), r) ?? true,
      next: (r) => s.next?.(partOf(r)),
      refused: (f) => s.refused?.(f),
      asking: dialogOpen,
    });
  };

  const scan = async () => {
    hush();
    if (!(await iv.scan("scan"))) return;
    flushSync(() => setSaid({ text: "The scan is done.", lines: [] }));
    // The line with the button is gone after a scan.
    if (document.activeElement === document.body) root.current?.querySelector<HTMLElement>(".iv-question")?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const r = interviewKey(
      { key: e.key, mod: e.ctrlKey || e.metaKey, alt: e.altKey, shift: e.shiftKey, repeat: e.repeat, skip: e.defaultPrevented || e.nativeEvent.isComposing, target: targetOf(e.target) },
      { ...(keys.current?.state ?? NO_KEYS), busy, dialog: dialogOpen() },
    );
    if (r.prevent) e.preventDefault();
    if (r.keep) e.stopPropagation();
    if (r.action) keys.current?.act(r.action);
  };

  // A browser brings only the line with the cursor into view: the rest of a text box would stay behind the bar at the bottom.
  const onFocus = (e: FocusEvent) => e.target instanceof HTMLTextAreaElement && e.target.scrollIntoView({ block: "nearest" });

  const scanFailed = iv.failed?.at === "scan" ? iv.failed : null;
  const scanButton = (label: string, primary: boolean) => (
    <button
      className={primary ? "primary" : undefined}
      onClick={() => !busy && !state.codeOff && void scan()}
      aria-disabled={busy || !!state.codeOff || undefined}
      aria-describedby={state.codeOff ? "iv-code-off" : undefined}
      aria-busy={iv.busy === "scan"}
      data-testid="iv-scan"
    >
      {iv.busy === "scan" ? "Scanning…" : label}
    </button>
  );

  const view: View | null = data &&
    section && {
      iv,
      state,
      bmo,
      hints,
      toAsk,
      asks,
      data,
      section,
      locked: (checks ? !state.can.checklist : !mayAnswer || data.problem !== null) || section.state !== "open",
      busy,
      go: walk,
      hold: moves.hold,
      save,
      hush,
      keys,
      onOpenFile,
      onOpenDraft,
    };

  return (
    <div className="page iv-page" data-testid="interview-page" ref={root} tabIndex={-1} onKeyDown={onKeyDown} onFocus={onFocus} onClick={(e) => keepFocus(e.currentTarget, e.target)}>
      <header className="page-head">
        <button className="ghost" onClick={() => void walk("import")} title="Back to the Import page" data-testid="iv-close">
          <Icon name="back" size={14} /> Import page
        </button>
        <h1>Guided import</h1>
        <span className="muted small page-sub">Your answers become a draft that you review</span>
      </header>
      {iv.loadError && (
        <p className="error-text iv-note" role="alert" data-testid="iv-load-error">
          Could not load: {iv.loadError}{" "}
          <button className="tiny" onClick={() => void iv.load()}>
            Try again
          </button>
        </p>
      )}
      {data && (checks ? !state.can.checklist : !mayAnswer) && (
        <p className="muted small iv-note" data-testid="iv-readonly">
          {state.readOnlyServer
            ? "This server is read-only: answers and drafts are refused."
            : checks
              ? `Your role cannot answer these.${needsText(state, "checklist")}`
              : `Your role cannot ${data.sections === null ? "scan or " : ""}answer here.${needsText(state, "import")}${data.sections === null ? "" : " You can read the answers so far."}`}
        </p>
      )}
      {data?.problem && (
        <p className="warn-note iv-note" data-testid="iv-problem">
          {data.problem}
        </p>
      )}
      {data?.rescan && data.sections && (
        <div className="warn-note iv-note" data-testid="iv-rescan">
          <span>{data.rescan}</span>
          {mayAnswer && scanButton("Scan again", false)}
          {state.codeOff && <span id="iv-code-off">{state.codeOff}</span>}
        </div>
      )}
      {scanFailed && (
        <p className="error-text iv-note" role="alert" data-testid="iv-scan-failed">
          The scan did not work: {scanFailed.message}
        </p>
      )}
      {!data && !iv.loadError && <p className="muted iv-note">Loading…</p>}
      {data && data.sections === null && (
        <div className="iv-main">
          <ScanFirst button={mayAnswer ? scanButton("Scan the code", true) : null} codeOff={state.codeOff} />
        </div>
      )}
      {data?.sections && (
        <div className="iv-body">
          <SectionNav sections={data.sections} now={section} go={walk} />
          <div className="iv-main">
            <div role="status" className="iv-said" data-testid="iv-said">
              {said.text && <p className="small">{said.text}</p>}
              {said.lines.length > 0 && (
                <ul className="warn-note stack small" data-testid="iv-said-lines">
                  {said.lines.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              )}
            </div>
            {!place && route.section !== null && <p data-testid="iv-no-part">This part is not in the list any more. Pick another one.</p>}
            {view && place && (
              <PlaceView
                v={view}
                at={place.at}
                row={place.row}
                gone={place.gone}
                build={{
                  onOpenChecklist,
                  onCards: () => void checklist.reload(),
                  onBuilt: () => {
                    void checklist.reload();
                    void refresh().catch(() => undefined);
                  },
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ScanFirst({ button, codeOff }: { button: ReactNode; codeOff: string | undefined }) {
  const head = useHeadFocus();
  return (
    <section className="iv-card" data-testid="iv-scan-first">
      <h2 className="iv-question" tabIndex={-1} ref={head}>
        First dp reads the code.
      </h2>
      <p>It reads files only, with no LLM and no network.</p>
      {codeOff && (
        <p id="iv-code-off" data-testid="iv-code-off">
          {codeOff}
        </p>
      )}
      {button && <div className="row">{button}</div>}
    </section>
  );
}

/** The parts, with how far each is. The numbers under the list are the open part's. */
function SectionNav({ sections, now, go }: { sections: readonly InterviewSection[]; now: InterviewSection | null; go: InterviewPageProps["go"] }) {
  const grows = !!now && canGrow(now);
  const lines = now && now.counts.total > 0 ? [grows && growText(now.counts.total), cardsText(now.counts, !grows), standingText(now.counts.standing)].filter(Boolean) : [];
  return (
    <nav className="iv-nav" aria-label="Parts of the import">
      <ul>
        {sections.map((s) => {
          const words = sectionWords(s);
          const share = s.counts.total > 0 ? Math.round((doneOf(s.counts) / s.counts.total) * 100) : 0;
          return (
            <li key={s.id}>
              <button
                className={`iv-part${s.id === now?.id ? " active" : ""}`}
                aria-current={s.id === now?.id ? "true" : undefined}
                aria-label={`${s.title}: ${s.state === "open" ? `${words} answered` : words}`}
                onClick={() => void go(interviewPath(s.id), s.id === now?.id ? { replace: true } : undefined)}
                data-testid={`iv-part-${s.id}`}
              >
                <span className="iv-part-name">{s.title}</span>
                <span className="muted small">{words}</span>
                {s.counts.total > 0 && (
                  <span className="cl-bar" aria-hidden="true">
                    <span style={{ width: `${share}%` }} />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {lines.length > 0 && (
        <div className="iv-nav-note muted small" data-testid="iv-counts">
          {lines.map((l, i) => (
            <p key={i}>{l}</p>
          ))}
        </div>
      )}
    </nav>
  );
}

/** One view per address: another question starts afresh. */
function PlaceView({ v, at, row, gone, build }: { v: View; at: number | null; row: string | null; gone: boolean; build: BuildHooks }) {
  const page = at === null ? null : (v.section.pages[at] ?? null);
  const cards = page ? cardsOf(v.section, page) : [];
  if (!page || at === null || cards.length === 0) return <SectionPage key={v.section.id} v={v} gone={gone} build={build} />;
  return page.rows || cards.length > 1 ? (
    <RowsPage key={`${v.section.id} ${page.id}`} v={v} page={page} at={at} cards={cards} row={row} />
  ) : (
    <CardView key={`${v.section.id} ${page.id}`} v={v} page={page} at={at} card={cards[0]!} />
  );
}
