/**
 * Import code (COD-02): a page over the diagram. The way in is the guided import (COD-17, `ImportInterview`), which this page
 * also shows, by its address. Below it, folded, the same steps by hand: scan the code, see what is decided and what is left,
 * answer what the code cannot say, then bring one level at a time into the model as a draft (your own coding agent, an import
 * file, or BMO). Nothing here changes the main model: every way ends as a draft that is reviewed first. Above the manual steps
 * stand the digests of the code (COD-13, `ImportDigests`), which are files beside the model.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { api, ApiError } from "../api";
import { unansweredText } from "../../../src/shared/intakeWords";
import { leftWords } from "../../../src/shared/interviewWords";
import { BmoSheet } from "../common/BmoSheet";
import { Icon } from "../common/icons";
import { introText, outOfDateText } from "../common/digestsText";
import { importByAgent } from "../common/importPartsText";
import { errorMessage, notify } from "../common/notify";
import { usePageEscape } from "../common/usePageEscape";
import type { ChipHandlers } from "../common/BmoAnswer";
import { TALK_INTRO } from "../common/talkText";
import { useBmoStatus } from "../hooks/useBmo";
import { useDigests } from "../hooks/useDigests";
import { storage } from "../preferences";
import { CODE_COVERAGE, type Analysis, type ImportDraftResult, type ImportOverview, type LevelAnalysis, type ScanLevel } from "../types";
import { HandoffPanel, PastePanel, ResultNotice, type HandoffRequest } from "./ImportBringIn";
import { DESCRIBE_LINE, pickedNotIn, pickedSum } from "../common/talkText";
import type { DescribeDraft } from "./describeDraft";
import { ImportDigests } from "./ImportDigests";
import { ImportIntake } from "./ImportIntake";
import { ImportInterview, type InterviewPageProps } from "./ImportInterview";
import { ImportParts, SplitByAgent, type ImportPartsHandle } from "./ImportParts";
import { NEEDS_LLM_BADGE, NO_LLM_BADGE, WITHOUT_LLM_BADGE } from "./importBadges";
import { needsText } from "../common/permissionText";
import { canFinalizeImport } from "./importPermissions";
import { importPagePath, interviewPath, opensAtLevel, talkPath, type ImportLevelId, type ImportRoute } from "./importRoute";
import { mayAskBmo } from "./interviewBmoText";
import { TalkPage } from "./TalkPage";
import { addBackAnswer, cardIn, FOLDERS_CARD, leftText, levelsLeft, rejectedText, waitingText } from "./interviewText";
import { EmptyNote } from "../common/Empty";

const LEVEL_NAME: Record<ScanLevel, string> = { c1: "C1 System context", c2: "C2 Containers", c3: "C3 Components", c4: "C4 Code" };
const MAX_DESCRIPTION = 60 * 1024;
const bytesOf = (s: string) => new TextEncoder().encode(s).length;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Whether the manual steps were open when this browser last left them. */
const ADVANCED_KEY = "dp.importAdvanced";

type Props = Omit<InterviewPageProps, "route"> & {
  route: ImportRoute;
  onClose(): void;
  /** Where the chips of an answer of "Talk it through" lead. */
  chips: ChipHandlers;
  /** What the box "Describe the system" holds, kept while the app is open. */
  describeBox: DescribeDraft;
  /** System Testing is on. */
  testing: boolean;
};
type AppState = Props["state"];
type ChecklistApi = Props["checklist"];

/** A line about the checklist: add the import list when it is not all on it yet, and the way to open it. */
function ChecklistBlock({ checklist, onOpen }: { checklist: ChecklistApi; onOpen(): void }) {
  const list = checklist.data?.starters.find((s) => s.id === "import");
  const summary = checklist.data?.summary;
  if (!list || !summary) return null;
  const counted = summary.total - summary.skipped;
  return (
    <p className="row wrap small import-checklist" data-testid="import-checklist">
      {list.added >= list.total && (
        <span data-testid="import-checklist-progress">
          Checklist: {summary.done} of {counted} done
        </span>
      )}
      {list.added < list.total && checklist.can && (
        <button onClick={() => void checklist.addStarter("import")} data-testid="import-add-checklist">
          Add the import checklist
        </button>
      )}
      {(list.added >= list.total || summary.total > 0) && (
        <button className="ghost" onClick={onOpen} data-testid="import-open-checklist">
          Open the checklist
        </button>
      )}
    </p>
  );
}

/** `badge`: whether the step needs an LLM. */
function Section({ id, title, badge, intro, children }: { id: string; title: string; badge?: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section className="import-sec" aria-labelledby={`import-h-${id}`} data-testid={`import-section-${id}`}>
      <div className="row wrap">
        <h2 id={`import-h-${id}`}>{title}</h2>
        {badge && <span className="pill-badge">{badge}</span>}
      </div>
      {intro && <p className="muted small import-intro">{intro}</p>}
      {children}
    </section>
  );
}

/** The page of an address: the guided import, or the Import page itself. */
export function ImportPage({ route, onClose, chips, ...rest }: Props) {
  if (route.view === "talk")
    return (
      <TalkPage
        state={rest.state}
        go={rest.go}
        onClose={onClose}
        element={route.element}
        chips={chips}
        checklist={rest.checklist}
        refresh={rest.refresh}
        describeBox={rest.describeBox}
        testing={rest.testing}
      />
    );
  return route.view === "interview" ? <ImportInterview {...rest} route={route} /> : <ImportHome {...rest} route={route} onClose={onClose} />;
}

function ImportHome({
  state,
  route,
  go,
  refresh,
  onClose,
  onOpenDraft,
  checklist,
  onOpenChecklist,
  onOpenFile,
  describeBox,
}: Omit<Props, "route" | "chips"> & { route: Extract<ImportRoute, { view: "page" }> }) {
  const [overview, setOverview] = useState<ImportOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [example, setExample] = useState<string | null>(null);
  const [made, setMade] = useState<ImportDraftResult | null>(null);
  const canImport = state.can.import;
  const canFinal = canFinalizeImport(state);
  const { status: bmo } = useBmoStatus();
  // Digests tell of the whole code: the server refuses them, as this whole page, to a role that cannot see parts of the model.
  // A scan, a closed path and an ignored one change where the digests stand, and no version of the model.
  const [rules, setRules] = useState(0);
  const rulesChanged = () => setRules((n) => n + 1);
  // They are about main, and `version` is of what is shown: with a draft on screen, how far main moved on from each draft tells of a change of main.
  const main = state.model.ref === "main" ? "" : state.drafts.map((d) => d.behind).join(" ");
  const digests = useDigests(`${state.version} ${main} ${rules}`, !state.partial);

  const load = useCallback(async () => {
    try {
      setOverview(await api.importOverview());
      setLoadError(null);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }, []);
  // A draft made elsewhere (a build of the guided import that ended after the person left it) changes no version of the model.
  const drafts = state.drafts.map((d) => d.id).join(" ");
  useEffect(() => {
    void load();
  }, [load, state.version, drafts]);
  useEffect(() => {
    let live = true;
    api.importExample().then(
      (x) => live && setExample(x.available ? x.text : null),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [state.version]);

  /** A draft was made: let the sidebar and the overview know. */
  const changed = () => {
    void checklist.reload();
    void refresh().catch(() => undefined);
    void load();
  };
  const drafted = (r: ImportDraftResult) => {
    setMade(r);
    changed();
  };
  const parts = {
    state,
    bmo,
    onChanged: changed,
    onOpenDraft,
    onOpenChecklist,
    // The same answers can go beside the questions of the guided import instead: no draft, and everyone in the project sees them.
    ...(canImport ? { cards: { into: false, onMade: () => void checklist.reload(), onGoTo: (section: string, page: string) => void go(interviewPath(section, page)) } } : {}),
  };
  /** Run a route that answers with the overview (scan, ignore). */
  const act = async (fn: () => Promise<ImportOverview>): Promise<boolean> => {
    try {
      setOverview(await fn());
      rulesChanged();
      return true;
    } catch (e) {
      notify.error(errorMessage(e));
      return false;
    }
  };
  const scan = async () => {
    setScanning(true);
    await act(() => api.importScan());
    setScanning(false);
  };

  const analysis = overview?.analysis ?? null;
  const ev = overview?.evidence ?? null;

  // The manual steps: folded, unless the address names a level or this browser left them open.
  const [advanced, setAdvanced] = useState(() => route.level !== null || !!route.describe || storage.get(ADVANCED_KEY) === "1");
  const bring = useRef<HTMLDivElement>(null);
  const loaded = overview !== null;
  /** The address the page made itself, when a level was picked on it. */
  const picked = useRef<string | null>(null);
  const [shown, setShown] = useState(0);
  // An address with a level shows the page there, whether it was just opened or is on screen already.
  useEffect(() => {
    if (!loaded) return;
    const opens = opensAtLevel(route, picked.current);
    picked.current = null;
    if (!opens) return;
    setAdvanced(true);
    setShown((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the address by its two values: the route is a new object for the same address
  }, [loaded, route.level, route.container]);
  // Once the fold is open on screen.
  useEffect(() => {
    if (shown > 0) bring.current?.scrollIntoView({ block: "start" });
  }, [shown]);

  const talkCard = state.permissions.includes("bmo.run") && (
    <Section id="talk" title="Talk it through" badge={NEEDS_LLM_BADGE} intro={TALK_INTRO}>
      <div className="row wrap">
        <button onClick={() => void go(talkPath())} data-testid="import-talk">
          Talk it through
        </button>
      </div>
    </Section>
  );

  // Escape closes the page, as the other pages over the diagram. A field keeps the key: there it is the way out of the field.
  const root = useRef<HTMLDivElement>(null);
  usePageEscape(root, onClose, { button: '[data-testid="open-import"]', notFromFields: true });

  // Back from the guided import or a talk, the button that was pressed is gone: the focus goes to this page's heading.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus();
  }, []);

  // The address of the description box opens the fold and stands in the box.
  const describeAt = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!loaded || !route.describe) return;
    setAdvanced(true);
    const t = window.setTimeout(() => {
      describeAt.current?.scrollIntoView({ block: "start" });
      describeAt.current?.querySelector("textarea")?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(t);
  }, [loaded, route.describe]);

  return (
    <div ref={root} className="page import-page" data-testid="import-page">
      <header className="page-head">
        <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="import-close">
          <Icon name="back" size={14} /> Diagram
        </button>
        <h1 ref={heading} tabIndex={-1}>
          Import code
        </h1>
        <span className="muted small page-sub">Turn a codebase into a draft of the model, one level at a time</span>
      </header>
      <div className="import-body">
        {loadError && (
          <p className="error-text" data-testid="import-load-error">
            Could not load: {loadError}
          </p>
        )}
        {!overview && !loadError && <p className="muted">Loading…</p>}
        {/* A role that does not see all of the project has the talk and not the rest of this page. */}
        {!overview && loadError && talkCard}
        {!canImport && overview && (
          <p className="muted small" data-testid="import-readonly">
            {state.readOnlyServer ? "This server is read-only: nothing can be scanned or imported." : `Your role cannot scan or import here.${needsText(state, "import")}`} You can read what is on this
            page.
          </p>
        )}
        {overview && (
          <>
            <Section
              id="guide"
              title="Guided import"
              badge={WITHOUT_LLM_BADGE}
              intro={`dp reads the code, shows what it found and asks you about the rest. Your answers become a draft that you review.${
                mayAskBmo(bmo, state) ? " You can ask BMO for suggestions along the way." : ""
              }`}
            >
              <div className="row wrap">
                <button className="primary" onClick={() => void go(interviewPath())} data-testid="import-guide">
                  Guide me
                </button>
                <span className="small" data-testid="import-questions">
                  {overview.interview?.problem ?? (ev && overview.interview ? waitingText(overview.interview) : (state.codeOff ?? "Scan the code to get the questions."))}
                </span>
              </div>
            </Section>

            {talkCard}

            <Section id="drafts" title="Import drafts" badge={NO_LLM_BADGE}>
              {overview.importDrafts.length === 0 ? (
                <EmptyNote testId="import-drafts-empty">No import drafts yet. What is brought in goes into one first, for a person to review.</EmptyNote>
              ) : (
                <ul className="import-drafts" data-testid="import-drafts">
                  {overview.importDrafts.map((d) => (
                    <li key={d.draftId} data-testid={`import-draft-${d.draftId}`}>
                      <div>
                        <strong>{d.title}</strong>
                        <div className="muted small">
                          {d.author ? `by ${d.author} · ` : ""}
                          {plural(d.total, "item")}: {d.byLevel.verified} verified, {d.byLevel.partly} partly verified, {d.byLevel.unverified} unverified · {d.byDecision.accepted} accepted,{" "}
                          {d.byDecision.pending} pending, {d.byDecision.rejected} rejected
                          {d.lowConfidence > 0 && ` · ${d.lowConfidence} low confidence waiting`}
                        </div>
                      </div>
                      <button onClick={() => onOpenDraft(d.draftId)} data-testid={`import-draft-open-${d.draftId}`}>
                        Open
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <ChecklistBlock checklist={checklist} onOpen={onOpenChecklist} />

            {!state.partial && (
              <Section id="digests" title="Digests of the code" badge={WITHOUT_LLM_BADGE} intro={introText(state.permissions.includes("bmo.run"))}>
                <ImportDigests digests={digests} state={state} bmo={bmo} onOpenFile={onOpenFile} />
              </Section>
            )}

            {/* A native fold: what is in it stays mounted, so an import in parts keeps going while it is closed. */}
            <details
              className="import-advanced"
              open={advanced}
              onToggle={(e) => {
                const open = e.currentTarget.open;
                // The browser reports the first state too: only a person's own press is remembered.
                if (open === advanced) return;
                setAdvanced(open);
                storage.set(ADVANCED_KEY, open ? "1" : "0");
              }}
              data-testid="import-advanced"
            >
              <summary>Advanced: the scan, the readiness report and the manual steps</summary>
              <div className="import-advanced-body">
                <Section id="scan" title="What the scan found" badge={NO_LLM_BADGE} intro="The scan reads only files, never BMO. The same code and settings always give the same numbers.">
                  <div className="row wrap">
                    <button
                      className="primary"
                      onClick={() => !state.codeOff && void scan()}
                      disabled={!canImport || scanning}
                      aria-disabled={state.codeOff ? true : undefined}
                      aria-describedby={state.codeOff ? "import-code-off" : undefined}
                      aria-busy={scanning}
                      data-testid="import-scan"
                    >
                      {ev ? "Scan again" : "Run scan"}
                    </button>
                    {!ev && <span className="muted small">The code has not been scanned yet.</span>}
                    {state.codeOff && (
                      <span className="small" id="import-code-off" data-testid="import-code-off">
                        {state.codeOff}
                      </span>
                    )}
                  </div>
                  {ev && analysis && <ScanResult overview={overview} analysis={analysis} />}
                </Section>

                {analysis && (
                  <Section
                    id="ready"
                    title="How much is left"
                    badge={NO_LLM_BADGE}
                    intro="Done means decided: in the model, rejected in the guided import, or ignored. Finalizing a level says you are happy with it."
                  >
                    <Readiness overview={overview} analysis={analysis} canFinalize={canFinal} onOverview={setOverview} digests={outOfDateText(digests.data)} />
                    <Candidates
                      overview={overview}
                      analysis={analysis}
                      canIgnore={canFinal}
                      why={state.readOnlyServer ? "This server is read-only: the ignore list cannot be changed." : `Your role cannot change the ignore list.${needsText(state, "import.final")}`}
                      act={act}
                    />
                    <SkippedFolders overview={overview} canImport={canImport} codeOff={state.codeOff} scanning={scanning} onScan={() => void scan()} onChanged={() => void load()} />
                  </Section>
                )}

                <Section id="about" title="About this system" badge={NO_LLM_BADGE} intro="Answers the code cannot give. They go into every prompt, so BMO does not have to guess them.">
                  <ImportIntake
                    key={JSON.stringify(overview.intake)}
                    intake={overview.intake}
                    storedErrors={overview.intakeErrors}
                    disabled={!canImport}
                    onSaved={() => {
                      rulesChanged();
                      void load();
                    }}
                  />
                </Section>

                <div ref={bring}>
                  <Section id="bring" title="Bring in a level" intro="Pick a level. It becomes a draft you review item by item; nothing reaches the main model until you apply it.">
                    <BringIn
                      parts={parts}
                      state={state}
                      bmoUsable={!!bmo?.canRun.ok}
                      example={example}
                      disabled={!canImport}
                      onDraft={drafted}
                      onOpenDraft={onOpenDraft}
                      level={route.level ?? "c1"}
                      container={route.container}
                      onPick={(level, container) => {
                        const to = importPagePath({ view: "page", level, container });
                        picked.current = to;
                        void go(to, { replace: true });
                      }}
                    />
                    {made && <ResultNotice result={made} onOpenDraft={onOpenDraft} onOpenChecklist={onOpenChecklist} />}
                  </Section>
                </div>

                <div ref={describeAt}>
                  <Section id="describe" title="From a description" badge={NEEDS_LLM_BADGE} intro="No code to read yet? Describe the system in words (up to 60 KB) and get a draft to review.">
                    <Describe box={describeBox} state={state} disabled={!canImport} onDraft={drafted} onOpenDraft={onOpenDraft} />
                  </Section>
                </div>

                <Section id="labels" title="Better labels" badge={NEEDS_LLM_BADGE} intro="Connections with no label, or only “Uses”, say little. BMO can suggest what flows.">
                  <Labels parts={parts} disabled={!canImport} onDraft={drafted} onOpenDraft={onOpenDraft} />
                </Section>
              </div>
            </details>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 1. what the scan found

function ScanResult({ overview, analysis }: { overview: ImportOverview; analysis: Analysis }) {
  const ev = overview.evidence!;
  const langs = Object.entries(ev.files.byLanguage)
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");
  return (
    <div data-testid="scan-result">
      {ev.stale && (
        <p className="warn-note" data-testid="scan-stale">
          This scan was made by another version of dp. Scan again: it can now find more languages, project files and components.
        </p>
      )}
      <div className="table-wrap">
        <table className="home-table" data-testid="scan-counts">
          <thead>
            <tr>
              <th>Level</th>
              <th>Facts found</th>
              <th>Candidates</th>
            </tr>
          </thead>
          <tbody>
            {analysis.levels.map((l) => (
              <tr key={l.level} data-testid={`scan-count-${l.level}`}>
                <td>{LEVEL_NAME[l.level]}</td>
                <td>{ev.facts[l.level]}</td>
                <td>{l.level === "c4" ? `${l.candidates} source files` : l.candidates}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small" data-testid="scan-files">
        {plural(ev.files.total, "file")} scanned{langs ? ` (${langs})` : ""}; {ev.imports} folder-to-folder import{ev.imports === 1 ? "" : "s"} found; {ev.files.binary} binary, {ev.files.skipped}{" "}
        skipped by a rule.
        {ev.ambiguousImports > 0 &&
          (ev.ambiguousImports === 1 ? " 1 import matches several files, so it is not counted." : ` ${ev.ambiguousImports} imports match several files, so they are not counted.`)}
      </p>
      <p className="muted small" data-testid="scan-coverage">
        {CODE_COVERAGE}
      </p>
      {ev.limits.length > 0 && (
        <details className="import-details" data-testid="scan-limits">
          <summary>Limits hit ({ev.limits.length})</summary>
          <ul>
            {ev.limits.map((l, i) => (
              <li key={i}>
                {l.path && <code>{l.path}</code>} {l.detail}
              </li>
            ))}
          </ul>
        </details>
      )}
      {ev.notParsed.length > 0 && (
        <details className="import-details" data-testid="scan-not-parsed">
          <summary>Not parsed ({ev.notParsed.length})</summary>
          <ul>
            {ev.notParsed.map((n, i) => (
              <li key={i}>
                <code>{n.path}</code> {n.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 2. readiness

function Readiness({
  overview,
  analysis,
  canFinalize,
  onOverview,
  digests,
}: {
  overview: ImportOverview;
  analysis: Analysis;
  canFinalize: boolean;
  onOverview(o: ImportOverview): void;
  /** What to say of digests that are out of date; null when none is. */
  digests: string | null;
}) {
  const [refused, setRefused] = useState<{ level: ScanLevel; message: string; unmet: string[] } | null>(null);
  const t = analysis.totals;
  const finalize = async (level: ScanLevel, final: boolean) => {
    setRefused(null);
    try {
      onOverview(await api.importLevel(level, final));
    } catch (e) {
      if (e instanceof ApiError && Array.isArray(e.data?.unmet)) setRefused({ level, message: e.message, unmet: e.data!.unmet as string[] });
      else notify.error(errorMessage(e));
    }
  };
  const row = (l: LevelAnalysis) => {
    const final = overview.state.levels[l.level];
    return (
      <tr key={l.level} data-testid={`level-row-${l.level}`} className={l.inScope ? undefined : "out-of-scope"}>
        <td>{LEVEL_NAME[l.level]}</td>
        <td>{l.level === "c4" ? `${l.candidates} files` : l.candidates}</td>
        <td>{l.decided}</td>
        <td data-testid={`level-left-${l.level}`}>{leftWords(l) || "nothing"}</td>
        <td data-testid={`level-state-${l.level}`}>{l.inScope ? l.state : "outside the depth you chose"}</td>
        {overview.bmoSize && <td className="small">{l.level === "c4" || l.tokens === 0 ? "nothing" : `about ${l.tokens.toLocaleString()} tokens, ${plural(l.passes, "pass", "passes")}`}</td>}
        <td className="nowrap">
          {canFinalize && l.inScope && (
            <button className="small" onClick={() => void finalize(l.level, !final)} data-testid={`${final ? "reopen" : "finalize"}-${l.level}`}>
              {final ? "Reopen" : "Finalize"}
            </button>
          )}
        </td>
      </tr>
    );
  };
  const fired = analysis.recommendation.rules.filter((r) => r.fired);
  return (
    <div data-testid="readiness">
      <div className="table-wrap">
        <table className="home-table" data-testid="readiness-table">
          <thead>
            <tr>
              <th>Level</th>
              <th>Candidates</th>
              <th>Decided</th>
              <th>Left</th>
              <th>State</th>
              {overview.bmoSize && <th>BMO would read</th>}
              <th />
            </tr>
          </thead>
          <tbody>{analysis.levels.map(row)}</tbody>
        </table>
      </div>
      {refused && (
        <div className="warn-note stack" role="alert" data-testid="finalize-refused">
          <strong>{LEVEL_NAME[refused.level]} cannot be finalized yet.</strong>
          <ul data-testid="finalize-unmet">
            {refused.unmet.map((u, i) => (
              <li key={i}>{u}</li>
            ))}
          </ul>
        </div>
      )}
      <p data-testid="readiness-totals">
        <strong>{leftText(levelsLeft(analysis.levels))}</strong>; {plural(analysis.cannotSee.length, "kind")} of thing not counted.
        {overview.bmoSize &&
          ` BMO would read about ${t.tokens.toLocaleString()} tokens in ${plural(t.passes, "pass", "passes")}${overview.bmoSize.cost === null ? "" : `, about ${overview.bmoSize.cost.toFixed(4)} for the input`}.`}
      </p>
      <details className="import-details" data-testid="scan-cannot-see">
        <summary>What the scan cannot see</summary>
        <ul>
          {analysis.cannotSee.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      </details>
      {overview.rejected.length > 0 && (
        <p className="small" data-testid="readiness-rejected">
          {plural(overview.rejected.length, "candidate was", "candidates were")} rejected, so {overview.rejected.length === 1 ? "it counts as decided and stays" : "they count as decided and stay"} out
          of the model when a level is final: {rejectedText(overview.rejected)}.
        </p>
      )}
      {t.intakeUnanswered.length > 0 && (
        <p className="small" data-testid="readiness-unanswered">
          Not answered yet in “About this system”: {unansweredText(t.intakeUnanswered)}.
        </p>
      )}
      {digests !== null && (
        <p className="small" data-testid="readiness-digests">
          {digests}
        </p>
      )}
      {analysis.broken.length > 0 && (
        <ul className="warn-note stack" data-testid="readiness-broken">
          {analysis.broken.map((b, i) => (
            <li key={i}>{b}</li>
          ))}
        </ul>
      )}
      <div data-testid="recommendation">
        <p>
          <strong>{analysis.recommendation.mode === "step-by-step" ? "Recommended: one level at a time (C1, then C2, then C3)." : "A small repository: you can bring in everything in one go."}</strong>
        </p>
        {fired.length > 0 ? (
          <ul className="small" data-testid="recommendation-rules">
            {fired.map((r, i) => (
              <li key={i}>
                {r.rule} ({r.value}, limit {r.threshold})
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">No rule asked for step by step.</p>
        )}
        {analysis.recommendation.mode === "step-by-step" && (
          <p className="muted small">In a very large repository, bring in C2 for all containers first, then C3 only for the containers you choose.</p>
        )}
      </div>
    </div>
  );
}

/** Candidates not decided yet, and the ignore list. */
function Candidates({
  overview,
  analysis,
  canIgnore,
  why,
  act,
}: {
  overview: ImportOverview;
  analysis: Analysis;
  canIgnore: boolean;
  /** Why not, where the ignore list cannot be changed. */
  why: string;
  act(fn: () => Promise<ImportOverview>): Promise<boolean>;
}) {
  const [path, setPath] = useState("");
  const left = analysis.levels.flatMap((l) => l.items.filter((c) => c.status === "left"));
  const unmapped = analysis.levels.find((l) => l.level === "c4")?.unmapped ?? [];
  const unmappedTotal = analysis.levels.find((l) => l.level === "c4")?.unmappedTotal ?? unmapped.length;
  const ignore = overview.state.ignore;
  const add = async (p: string) => (await act(() => api.importIgnore(p))) && setPath("");
  return (
    <div data-testid="candidates">
      {left.length > 0 && (
        <details className="import-details" data-testid="candidates-left">
          <summary>Candidates not decided yet ({left.length})</summary>
          <ul className="import-list">
            {left.slice(0, 80).map((c) => (
              <li key={c.id} data-testid={`candidate-${c.id}`}>
                <span>
                  <strong>{c.name}</strong>{" "}
                  <span className="muted small">
                    {LEVEL_NAME[c.level]} · {c.paths[0] ?? c.id}
                  </span>
                </span>
                {canIgnore && (
                  <button className="tiny" onClick={() => void add(c.id)} data-testid={`ignore-candidate-${c.id}`}>
                    Ignore
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {unmapped.length > 0 && (
        <details className="import-details" data-testid="unmapped-files">
          <summary>Files outside every component ({unmappedTotal})</summary>
          <p className="muted small">An upper bound until C3 is final. Ignore what is not part of the system.</p>
          <ul className="import-list">
            {unmapped.map((f) => (
              <li key={f}>
                <code>{f}</code>
                {canIgnore && (
                  <button className="tiny" onClick={() => void add(f)} data-testid={`ignore-file-${f}`}>
                    Ignore
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="import-details" open={ignore.length > 0} data-testid="ignore-list">
        <summary>Ignore list ({ignore.length})</summary>
        <p className="muted small">Paths, patterns or candidate names the scan and BMO leave out.</p>
        {ignore.length === 0 && <EmptyNote>Nothing is ignored.</EmptyNote>}
        <ul className="import-list">
          {ignore.map((p) => (
            <li key={p}>
              <code>{p}</code>
              {canIgnore && (
                <button className="tiny" onClick={() => void act(() => api.importIgnore(p, true))} data-testid={`ignore-remove-${p}`} aria-label={`Stop ignoring ${p}`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        {canIgnore && (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (path.trim()) void add(path.trim());
            }}
          >
            <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="e.g. vendor/** or c2:legacy-job" aria-label="Path to ignore" data-testid="ignore-input" />
            <button type="submit" disabled={!path.trim()} data-testid="ignore-add">
              Ignore
            </button>
          </form>
        )}
        {!canIgnore && (
          <p className="muted small" data-testid="ignore-locked">
            {why}
          </p>
        )}
      </details>
    </div>
  );
}

/** Folders the scan left out of the components by name, each with a way back: the same answer as in the guided import. */
function SkippedFolders({
  overview,
  canImport,
  codeOff,
  scanning,
  onScan,
  onChanged,
}: {
  overview: ImportOverview;
  canImport: boolean;
  codeOff: string | undefined;
  scanning: boolean;
  onScan(): void;
  onChanged(): void;
}) {
  const folders = overview.evidence?.skippedComponents ?? [];
  const total = overview.evidence?.skippedComponentsTotal ?? folders.length;
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  if (folders.length === 0) return null;
  const addBack = async (path: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const { sections } = await api.interview();
      const answer = addBackAnswer(sections?.flatMap((s) => s.cards.flatMap((c) => (c.id === FOLDERS_CARD ? [cardIn(s, c)] : [])))[0], path);
      if (!answer) return notify.error("dp could not add this folder back. Scan again, then try once more.");
      await api.interviewSave({ answers: { [FOLDERS_CARD]: answer } });
      flushSync(() => setAdded((x) => new Set([...x, path])));
      // The button is gone: on to the next folder, or to the scan.
      (list.current?.querySelector("button") ?? again.current)?.focus();
      onChanged();
    } catch (e) {
      notify.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="import-details" data-testid="skipped-folders">
      <summary>Folders left out of the components ({total})</summary>
      <p className="muted small">dp leaves these out by name. Their files still count as evidence.</p>
      {folders.some((f) => added.has(f.path)) && (
        <p className="row wrap small" role="status" data-testid="skipped-rescan">
          <span>Scan again to see the folders you added back.{codeOff ? ` ${codeOff}` : ""}</span>
          <button ref={again} className="tiny" onClick={() => !codeOff && onScan()} disabled={scanning} aria-disabled={codeOff ? true : undefined} aria-busy={scanning}>
            Scan again
          </button>
        </p>
      )}
      <ul className="import-list" ref={list}>
        {folders.map((f) => (
          <li key={f.path}>
            <span>
              <code>{f.path}</code>{" "}
              <span className="muted small">
                · named “{f.segment}”, {plural(f.files, "file")}
              </span>
            </span>
            {added.has(f.path) ? (
              <span className="muted small">Added back</span>
            ) : (
              canImport && (
                <button className="tiny" onClick={() => void addBack(f.path)} aria-disabled={busy || undefined} aria-label={`Add back ${f.path}`} data-testid={`add-back-${f.path}`}>
                  Add back
                </button>
              )
            )}
          </li>
        ))}
      </ul>
      {total > folders.length && <p className="muted small">{total - folders.length} more are not listed.</p>}
    </details>
  );
}

// ---------------------------------------------------------------- 4. bring in a level

type Tab = "handoff" | "paste" | "bmo";
type PartsProps = Omit<Parameters<typeof ImportParts>[0], "of" | "ref">;

function BringIn({
  parts,
  state,
  bmoUsable,
  example,
  disabled,
  onDraft,
  onOpenDraft,
  level,
  container,
  onPick,
}: {
  parts: PartsProps;
  state: AppState;
  bmoUsable: boolean;
  example: string | null;
  disabled: boolean;
  onDraft(r: ImportDraftResult): void;
  onOpenDraft(id: string): void;
  /** The level and the container of the address, so a link can open the page at one of them. */
  level: ImportLevelId;
  container: string | null;
  onPick(level: ImportLevelId, container: string | null): void;
}) {
  const [tab, setTab] = useState<Tab>("handoff");
  const containers = state.elements.filter((e) => e.kind === "container");
  const [sheet, setSheet] = useState(false);
  const needsContainer = level === "c3";
  // A container the address names and the model does not have (any more): the first one.
  const chosen = (container && containers.some((c) => c.id === container) ? container : containers[0]?.id) ?? "";
  const request: HandoffRequest = { task: "import-level", level, ...(needsContainer && chosen ? { container: chosen } : {}) };
  const partsRef = useRef<ImportPartsHandle>(null);
  const drafted = (r: ImportDraftResult) => {
    partsRef.current?.hush();
    onDraft(r);
  };
  // C1 is asked in one request; C3 needs its container.
  const splitOf = level === "c1" || (needsContainer && !chosen) ? null : { task: "import-level" as const, level, ...(needsContainer ? { container: chosen } : {}) };
  const tabs: { id: Tab; label: string }[] = [
    { id: "handoff", label: "Use your own coding agent" },
    { id: "paste", label: "Paste an import file" },
    ...(bmoUsable ? [{ id: "bmo" as const, label: "Ask BMO" }] : []),
  ];
  return (
    <div data-testid="bring-in">
      <div className="row wrap">
        <label className="field inline">
          <span>Level</span>
          <select value={level} onChange={(e) => onPick(e.target.value as ImportLevelId, null)} disabled={disabled} data-testid="bring-level">
            <option value="c1">C1 System context</option>
            <option value="c2">C2 Containers</option>
            <option value="c3">C3 Components</option>
          </select>
        </label>
        {needsContainer && (
          <label className="field inline">
            <span>Container</span>
            <select value={chosen} onChange={(e) => onPick("c3", e.target.value)} disabled={disabled} data-testid="bring-container">
              {containers.length === 0 && <option value="">No containers yet</option>}
              {containers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="seg import-tabs" role="tablist" aria-label="How to bring it in">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`small${tab === t.id ? " active" : ""}`} onClick={() => setTab(t.id)} data-testid={`tab-${t.id}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="import-panel">
        {tab === "handoff" && (
          <>
            <span className="pill-badge import-badge">{NEEDS_LLM_BADGE}: your own agent or chat app</span>
            <HandoffPanel request={request} label="Write the prompt" disabled={disabled || (needsContainer && !chosen)} onDraft={drafted} idPrefix="bring" />
            {splitOf && <SplitByAgent disabled={disabled} onSplit={() => partsRef.current?.plan("handoff")} />}
          </>
        )}
        {tab === "paste" && (
          <>
            <span className="pill-badge import-badge">{NO_LLM_BADGE}</span>
            <PastePanel example={example} disabled={disabled} onDraft={drafted} />
          </>
        )}
        {tab === "bmo" && (
          <div data-testid="bmo-panel">
            <span className="pill-badge import-badge">{NEEDS_LLM_BADGE}</span>
            <p className="muted small">BMO reads the files the scan found for this level and writes an import file. You see exactly what is sent before it goes.</p>
            <button className="primary" onClick={() => setSheet(true)} disabled={needsContainer && !chosen} data-testid="bmo-import-level">
              Ask BMO to import {level.toUpperCase()}
            </button>
          </div>
        )}
      </div>
      {sheet && (
        <BmoSheet
          title={`Ask BMO: import ${level.toUpperCase()}`}
          request={{ task: "import-level", level, ...(needsContainer && chosen ? { container: chosen } : {}) }}
          permissions={state.permissions}
          onClose={() => setSheet(false)}
          handoffNote="Use the “Use your own coding agent” tab instead: BMO writes the prompt and you run it yourself."
          refusedActions={(d) => ownAgentButton(d, () => (setSheet(false), setTab("handoff")))}
          onOpenDraft={onOpenDraft}
          onDone={(r) => r.output === "import-file" && drafted(r)}
          onSplit={
            splitOf
              ? (route) => {
                  setSheet(false);
                  partsRef.current?.plan(route);
                }
              : undefined
          }
        />
      )}
      {/* Keyed: another level, container or version shown starts with nothing open. */}
      {splitOf && <ImportParts key={`${level} ${splitOf.container ?? ""} ${state.model.ref}`} ref={partsRef} of={splitOf} {...parts} />}
    </div>
  );
}

// ---------------------------------------------------------------- 5. from a description, 6. labels

/** Under the refusal of an import for the person's own agent: the way that works, which is on this page behind the window. */
const ownAgentButton = (detail: string, onOpen: () => void): ReactNode =>
  importByAgent(detail) && (
    <button type="button" className="primary" onClick={onOpen} data-testid="bmo-own-agent">
      Use your own coding agent instead
    </button>
  );

function Describe({ box, state, disabled, onDraft, onOpenDraft }: { box: DescribeDraft; state: AppState; disabled: boolean; onDraft(r: ImportDraftResult): void; onOpenDraft(id: string): void }) {
  const [text, setTyped] = useState(box.text);
  const setText = (next: string) => {
    box.text = next;
    if (!next.trim()) box.fromTalk = null;
    setTyped(next);
  };
  const [sheet, setSheet] = useState(false);
  const [own, setOwn] = useState(false);
  const size = bytesOf(text);
  const tooBig = size > MAX_DESCRIPTION;
  return (
    <div data-testid="describe">
      {box.fromTalk && (
        <div className="small" id="describe-from-talk" data-testid="describe-from-talk">
          <p>{DESCRIBE_LINE}</p>
          {pickedNotIn(pickedSum(box.fromTalk.picked)) && <p>{pickedNotIn(pickedSum(box.fromTalk.picked))}</p>}
        </div>
      )}
      <label className="field">
        <span>Describe the system</span>
        <textarea
          aria-describedby={box.fromTalk ? "describe-from-talk" : undefined}
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Who uses it, what it is made of, what talks to what."
          aria-invalid={tooBig ? true : undefined}
          data-testid="describe-text"
        />
        <span className={tooBig ? "field-error" : "muted small"} data-testid="describe-size">
          {(size / 1024).toFixed(1)} KB of 60 KB{tooBig ? ": too long" : ""}
        </span>
      </label>
      <div className="row wrap">
        <button className="primary" onClick={() => setSheet(true)} disabled={!text.trim() || tooBig} data-testid="describe-bmo">
          Ask BMO
        </button>
      </div>
      <details className="import-details" open={own} onToggle={(e) => setOwn(e.currentTarget.open)}>
        <summary>Use your own coding agent instead</summary>
        <HandoffPanel request={{ task: "describe-to-model", text }} label="Write the prompt" disabled={disabled || !text.trim() || tooBig} onDraft={onDraft} idPrefix="describe" />
      </details>
      {sheet && (
        <BmoSheet
          title="Ask BMO: from a description"
          request={{ task: "describe-to-model", text }}
          permissions={state.permissions}
          onClose={() => setSheet(false)}
          handoffNote="You can still use your own coding agent: open “Use your own coding agent instead” below the box."
          refusedActions={(d) => ownAgentButton(d, () => (setSheet(false), setOwn(true)))}
          onOpenDraft={onOpenDraft}
          onDone={(r) => r.output === "import-file" && onDraft(r)}
        />
      )}
    </div>
  );
}

function Labels({ parts, disabled, onDraft, onOpenDraft }: { parts: PartsProps; disabled: boolean; onDraft(r: ImportDraftResult): void; onOpenDraft(id: string): void }) {
  const [sheet, setSheet] = useState(false);
  const [own, setOwn] = useState(false);
  const partsRef = useRef<ImportPartsHandle>(null);
  const split = (route: "direct" | "handoff") => {
    setSheet(false);
    partsRef.current?.plan(route);
  };
  const drafted = (r: ImportDraftResult) => {
    partsRef.current?.hush();
    onDraft(r);
  };
  return (
    <div data-testid="labels">
      <div className="row wrap">
        <button onClick={() => setSheet(true)} data-testid="suggest-labels">
          Suggest labels
        </button>
      </div>
      <details className="import-details" open={own} onToggle={(e) => setOwn(e.currentTarget.open)}>
        <summary>Use your own coding agent instead</summary>
        <HandoffPanel request={{ task: "suggest-labels" }} label="Write the prompt" disabled={disabled} onDraft={drafted} idPrefix="labels" />
        <SplitByAgent disabled={disabled} onSplit={() => split("handoff")} />
      </details>
      {sheet && (
        <BmoSheet
          title="Suggest labels"
          request={{ task: "suggest-labels" }}
          permissions={parts.state.permissions}
          onClose={() => setSheet(false)}
          handoffNote="You can still use your own coding agent: open “Use your own coding agent instead” on this page."
          refusedActions={(d) => ownAgentButton(d, () => (setSheet(false), setOwn(true)))}
          onOpenDraft={onOpenDraft}
          onDone={(r) => r.output === "import-file" && drafted(r)}
          onSplit={split}
        />
      )}
      <ImportParts key={parts.state.model.ref} ref={partsRef} of={{ task: "suggest-labels" }} {...parts} />
    </div>
  );
}
