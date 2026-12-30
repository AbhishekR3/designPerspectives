/**
 * Asking BMO about a part of the guided import (COD-17, Wave 15b). dp sends the question (the BMO sheet), or writes it for the
 * person's own coding agent or chat app (`OwnAgent`). Either way the answer goes beside the questions as suggestions: no draft is made,
 * and nothing counts before a person answers a question. An import in parts (`ImportParts`) ends the same way.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { api } from "../api";
import { BmoCardsResult } from "../common/BmoCards";
import { llmMode } from "../common/bmoConnect";
import { BmoSheet } from "../common/BmoSheet";
import { ConnectedLlm } from "../common/ConnectLlm";
import { CopyButton } from "../common/CopyButton";
import { lostText, splitReason } from "../common/importPartsText";
import { PasteProblem, PromptBlock, useChatApp } from "../common/PasteBox";
import { holdsText } from "../common/serverVersion";
import { isTyping } from "../panels/formParts";
import { LLM_OFF } from "../types";
import { ProblemsView, problemsOf, ResultNotice, ToldView, type Problems } from "./ImportBringIn";
import { ImportParts, type ImportPartsHandle } from "./ImportParts";
import { interviewPath } from "./importRoute";
import { NEEDS_LLM_BADGE } from "./importBadges";
import { askMode, askOf, asksLabels, NO_LLM, partsOf, partWords, runText, type AskMode, type AskWhat } from "./interviewBmoText";
import { focusFree, when, type Asks, type AskResult, type OwnAsk, type View } from "./InterviewParts";
import type { BuildHooks } from "./InterviewSection";

const keyOf = (w: AskWhat): string => JSON.stringify(w);

const NOTHING: OwnAsk = { prompt: null, gone: null, reply: "", busy: null, problems: null };
/** There is something to come back to. */
const isKept = (a: OwnAsk | undefined): boolean => !!a && (a.prompt !== null || a.gone !== null || a.reply.trim() !== "" || a.busy !== null || a.problems !== null);

/** What the page keeps of asking BMO, for as long as it is open. */
export function useAsks(): Asks {
  const [own, setOwn] = useState<ReadonlyMap<string, OwnAsk>>(new Map());
  const [results, setResults] = useState<ReadonlyMap<string, AskResult>>(new Map());
  const read = useRef<Promise<void>>(Promise.resolve());
  // A pasted reply is kept while its box is not on the page.
  const kept = useRef(own);
  kept.current = own;
  useEffect(() => holdsText(() => [...kept.current.values()].some((a) => a.reply.trim() !== "")), []);
  const change = useCallback<Asks["change"]>(
    (key, now) =>
      setOwn((all) => {
        // dp keeps one written prompt at a time: an older one of another part is gone, and its place says so. A pasted reply stays.
        const about = now?.prompt?.about;
        const next = new Map(about ? [...all].map(([k, a]) => [k, a.prompt ? { ...a, prompt: null, gone: about } : a] as const) : all);
        if (now) next.set(key, { ...(all.get(key) ?? NOTHING), ...now });
        else next.delete(key);
        return next;
      }),
    [],
  );
  const end = useCallback<Asks["end"]>(
    (section, result) =>
      setResults((all) => {
        const next = new Map(all);
        if (result) next.set(section, result);
        else next.delete(section);
        return next;
      }),
    [],
  );
  return { own, results, change, end, read };
}

/** `button`: a question's page leads to it. `unsaved`: the box above holds text that is not saved, and `onSave` saves it. */
export function AskBmo({ v, build, button, unsaved, onSave }: { v: View; build: BuildHooks; button: RefObject<HTMLButtonElement | null>; unsaved: boolean; onSave(next: () => void): void }) {
  const { state, section, bmo, asks } = v;
  const level = askOf(section);
  const labels: AskWhat | null = asksLabels(section) ? { task: "suggest-labels" } : null;
  // What was begun before the person went on answering is still there.
  const [asked, setAsked] = useState<AskWhat | null>(() => [level, ...(labels ? [labels] : [])].find((w) => isKept(asks.own.get(keyOf(w)))) ?? null);
  // Asked on this visit: steps kept from an earlier one come back as steps, and never as a sheet that opens by itself.
  const [pressed, setPressed] = useState(false);
  const came = asks.results.get(section.id) ?? null;
  const levelParts = useRef<ImportPartsHandle>(null);
  const labelParts = useRef<ImportPartsHandle>(null);
  const result = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const [, rerouted] = useState(0);
  const id = useId();
  // The steps close when their answer is there, also for a person who went to a question meanwhile and came back first.
  const [seen, setSeen] = useState(came);
  if (seen !== came) {
    setSeen(came);
    if (came?.own && asked && keyOf(asked) === came.own) setAsked(null);
  }
  /** Their buttons are gone then, so the focus goes to what came of them. Not to what was there when the page opened. */
  const shown = useRef(came);
  useLayoutEffect(() => {
    if (shown.current === came) return;
    shown.current = came;
    if (came?.own && focusFree()) (result.current?.querySelector<HTMLElement>("button") ?? result.current)?.focus();
  }, [came]);
  if (!bmo) return null;
  const mayRun = state.permissions.includes("bmo.run");
  const mode = askMode(bmo, llmMode(bmo), mayRun);
  const runs = v.data.bmo?.runs ?? {};
  const run = runs[section.id];
  const modelName = (x: string) => state.elements.find((e) => e.id === x)?.name;

  const press = (w: AskWhat) => {
    if (mode.how === "off") return;
    asks.end(section.id, null);
    // The steps of the own agent are no sheet: the choice can change in another tab while they are open.
    setPressed(mode.how === "sheet");
    setAsked(mode.how === "own" && asked && keyOf(asked) === keyOf(w) ? null : w);
  };
  const reload = () => {
    asks.read.current = v.iv.load();
    build.onCards();
  };
  const took = (r: AskResult) => {
    asks.end(section.id, r);
    levelParts.current?.hush();
    labelParts.current?.hush();
    if (r.made) reload();
    else build.onBuilt();
  };
  /** Not once the person began to type while the questions were read: the way there stays on the page. */
  const goTo = (s: string, page: string) =>
    void asks.read.current.then(() => (isTyping(document.activeElement) ? undefined : v.go(interviewPath(s, page), s === section.id ? { replace: true } : undefined)));
  const split = (w: AskWhat, route: "direct" | "handoff") => {
    flushSync(() => setAsked(null));
    (w.task === "suggest-labels" ? labelParts : levelParts).current?.plan(route);
  };
  const missed = unsaved && mode.how !== "off";
  /** The line and its button go with the save, so the focus goes to the button the line is about. A person who went on typing stays there. */
  const saveBox = () =>
    onSave(() => {
      const at = document.activeElement;
      if (at === document.body || line.current?.contains(at)) button.current?.focus();
    });
  const aboutOf = (w: AskWhat) => (w.task === "suggest-labels" ? "Labels" : section.title);
  /** BMO answered it before, and dp keeps one answer of each. */
  const again = (w: AskWhat) => mode.how !== "off" && !!(w.task === "suggest-labels" ? runs.labels : run);
  const inParts = (w: AskWhat | null) => (w && mayRun ? partsOf(w) : null);
  const askButton = (w: AskWhat, text: string, testId: string, ref?: RefObject<HTMLButtonElement | null>) => (
    <button
      type="button"
      ref={ref}
      onClick={() => press(w)}
      aria-disabled={mode.how === "off" || undefined}
      aria-expanded={mode.how === "own" ? !!asked && keyOf(asked) === keyOf(w) : undefined}
      aria-describedby={[`${id}-w`, again(w) && `${id}-r`, missed && `${id}-u`].filter(Boolean).join(" ")}
      data-testid={testId}
    >
      {text}
    </button>
  );
  const parts = (w: AskWhat | null, ref: RefObject<ImportPartsHandle | null>) => {
    const of = inParts(w);
    return (
      of && (
        <ImportParts
          ref={ref}
          of={of}
          state={state}
          bmo={bmo}
          onChanged={build.onBuilt}
          onOpenDraft={v.onOpenDraft}
          onOpenChecklist={build.onOpenChecklist}
          cards={{ into: true, onMade: reload, onGoTo: goTo }}
        />
      )
    );
  };
  return (
    <div className="iv-group" data-testid="iv-ask-bmo">
      <div className="row wrap">
        <h3>BMO</h3>
        <span className="pill-badge">{NEEDS_LLM_BADGE}</span>
      </div>
      <div className="row wrap">
        {askButton(level, "Ask BMO about this level", "iv-ask", button)}
        {labels && askButton(labels, "Ask BMO for labels", "iv-ask-labels")}
      </div>
      <p className="muted small" id={`${id}-w`} data-testid="iv-ask-hint">
        {mode.how === "off" ? LLM_OFF : `BMO's suggestions appear next to dp's. You decide on each one.${came?.draft ? "" : " No draft is made."}`}
      </p>
      {missed && (
        <div className="row wrap" ref={line}>
          <p className="small" id={`${id}-u`} data-testid="iv-ask-unsaved">
            {UNSAVED_TEXT}
          </p>
          <button type="button" className="tiny" onClick={saveBox} aria-disabled={v.busy || undefined} aria-describedby={`${id}-u`} data-testid="iv-ask-save">
            Save
          </button>
        </div>
      )}
      {run && (
        <p className="muted small" data-testid="iv-ask-run">
          {runText(run, when(run.at))}
        </p>
      )}
      {(again(level) || (labels && again(labels))) && (
        <p className="muted small" id={`${id}-r`} data-testid="iv-ask-again">
          A new answer replaces BMO's last one. Suggestions you have not used go away.
        </p>
      )}
      {/* Taken with the steps below open, the sheet opens in their place, with its preview. */}
      <ConnectedLlm status={bmo} makesImport onChange={() => (setPressed(!!asked), rerouted((n) => n + 1))} />
      {asked && mode.how === "own" && (
        <OwnAgent key={keyOf(asked)} v={v} what={asked} about={aboutOf(asked)} mode={mode} onSplit={inParts(asked) ? () => split(asked, "handoff") : undefined} onDone={took} />
      )}
      {/* Always there, so that what comes into it is read out. */}
      <div role="status" data-testid="iv-ask-result">
        {came && (
          <div ref={result} tabIndex={-1} className="iv-built">
            {came.made && <BmoCardsResult made={came.made.cards} notes={came.made.pasteNotes} part={came.about} modelName={modelName} onGoTo={goTo} />}
            {came.draft && <ResultNotice result={came.draft} part={came.about} live={false} onOpenDraft={v.onOpenDraft} onOpenChecklist={build.onOpenChecklist} pointers={false} />}
          </div>
        )}
      </div>
      {parts(level, levelParts)}
      {parts(labels, labelParts)}
      {asked && pressed && mode.how === "sheet" && (
        <BmoSheet
          title={asked.task === "suggest-labels" ? "Ask BMO for labels" : `Ask BMO: ${section.title}`}
          request={{ ...asked, into: "cards" }}
          permissions={state.permissions}
          onClose={() => setAsked(null)}
          onRerouted={() => (setPressed(false), rerouted((n) => n + 1))}
          onSplit={inParts(asked) ? (route) => split(asked, route) : undefined}
          onDone={(r) => r.output === "import-cards" && took({ own: null, about: aboutOf(asked), made: { cards: r }, draft: null })}
          onGoTo={goTo}
          endName={(x) => modelName(x) ?? x}
        />
      )}
    </div>
  );
}

/** BMO is told what is stored. */
const UNSAVED_TEXT = "What you typed above is not saved, so BMO does not get it.";
const NOTHING_PASTED: Problems = { detail: "Paste the reply first.", errors: [], warnings: [], pasteBack: null };

/** The way through the person's own coding agent or chat app: write the prompt, copy it, bring the answer back. dp sends nothing. */
function OwnAgent({
  v,
  what,
  about,
  mode,
  onSplit,
  onDone,
}: {
  v: View;
  what: AskWhat;
  /** What the result calls it. */
  about: string;
  mode: Extract<AskMode, { how: "own" }>;
  /** Ask in several smaller prompts; absent where there are none. */
  onSplit?(): void;
  onDone(r: AskResult): void;
}) {
  const { asks } = v;
  const key = keyOf(what);
  const [app, setApp] = useChatApp();
  const chat = app === "chat";
  // All of it is the page's: what a request brings is kept there also when these steps are not on screen any more.
  const { prompt: written, gone, reply, busy, problems } = asks.own.get(key) ?? NOTHING;
  const change = (now: Partial<OwnAsk>) => asks.change(key, now);
  const prompt = written && written.chat === chat ? written.offer : null;
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const t = (s: string) => `iv-own-${s}`;

  /** The reply's box stands in another place with a prompt than without one: a person who is in it goes on there. */
  const wrote = (now: Partial<OwnAsk>) => {
    const from = box.current && box.current === document.activeElement ? box.current.selectionStart : null;
    flushSync(() => change({ ...now, busy: null }));
    if (from === null) return;
    box.current?.focus();
    box.current?.setSelectionRange(from, from);
  };
  const write = async () => {
    if (busy) return;
    change({ busy: "write", problems: null });
    try {
      const offer = await api.importHandoff({ ...what, ...(chat ? { chat: true as const } : {}) }, true);
      wrote({ prompt: { offer, chat, about: partWords(what, v.section.container?.name) }, gone: null });
    } catch (e) {
      wrote({ prompt: null, problems: problemsOf(e) });
    }
  };
  const bring = async (to: "cards" | "draft") => {
    if (busy) return;
    const text = reply.trim() ? reply : undefined;
    // A chat app writes no file that dp could read.
    if (chat && text === undefined) {
      change({ problems: NOTHING_PASTED });
      box.current?.focus();
      return;
    }
    change({ busy: to, problems: null });
    asks.end(v.section.id, null);
    try {
      const r: AskResult =
        to === "cards" ? { own: key, about, made: await api.importHandoffCards(what, text), draft: null } : { own: key, about, made: null, draft: await api.importHandoffResult(what, text, true) };
      // What dp did not take is still the person's: the steps stay, with the reply in its box.
      const refused = r.made !== null && !r.made.cards.stored;
      asks.change(key, refused ? { busy: null } : null);
      onDone(refused ? { ...r, own: null } : r);
    } catch (e) {
      change({ busy: null, problems: problemsOf(e) });
    }
  };
  /** The prompt is another one for a chat app, so the one that was written goes. */
  const pickApp = (on: boolean) => {
    if (busy) return;
    setApp(on ? "chat" : "agent");
    change({ prompt: null, problems: null });
  };

  const cutOff = problems?.problem === "cut-off" && problems.split;
  const splitButton = onSplit && (
    <button type="button" className="small" onClick={onSplit} data-testid={t("split")}>
      Ask in parts
    </button>
  );
  const trouble = problems && (
    <>
      {problems.problem ? (
        <PasteProblem problem={problems.problem} message={problems.detail} pasteBack={problems.pasteBack} t={t} />
      ) : (
        <ProblemsView problems={problems} testId={t("problems")} plain />
      )}
      {cutOff && splitButton && <div className="row">{splitButton}</div>}
    </>
  );
  const answer = (
    <>
      <label className="field" htmlFor={id}>
        <span>{chat ? "The reply" : "The answer (optional: without it dp reads the file your agent wrote)"}</span>
        <textarea id={id} ref={box} rows={4} value={reply} onChange={(e) => change({ reply: e.target.value })} data-testid={t("reply")} />
      </label>
      {prompt && trouble}
      <div className="row wrap">
        <button type="button" onClick={() => void bring("cards")} aria-disabled={busy !== null || undefined} aria-busy={busy === "cards"} data-testid={t("cards")}>
          {busy === "cards" ? "Reading…" : "Add it to the questions"}
        </button>
        {v.state.permissions.includes("draft.create") && (
          <button type="button" onClick={() => void bring("draft")} aria-disabled={busy !== null || undefined} aria-busy={busy === "draft"} data-testid={t("draft")}>
            {busy === "draft" ? "Reading…" : "Make a draft instead"}
          </button>
        )}
      </div>
    </>
  );
  return (
    <div className="stack iv-own" data-testid="iv-own">
      {mode.why && (
        <p className="small" data-testid={t("why")}>
          {!mode.connect ? (
            mode.why
          ) : v.bmo?.canAdmin ? (
            <>
              {NO_LLM}, or <a href="#/settings/credentials">connect an LLM</a>.
            </>
          ) : (
            `${NO_LLM}.`
          )}
        </p>
      )}
      <p className="muted small">dp writes a prompt. You give it to your own coding agent or chat app, and bring the answer back here. dp sends nothing.</p>
      <label className="check">
        <input type="checkbox" checked={chat} onChange={(e) => pickApp(e.target.checked)} data-testid={t("chat")} />
        <span>I use a chat app that cannot open files</span>
      </label>
      <div className="row wrap">
        <button type="button" onClick={() => void write()} aria-disabled={busy !== null || undefined} aria-busy={busy === "write"} data-testid={t("write")}>
          {busy === "write" ? "Writing…" : prompt ? "Write the prompt again" : "Write the prompt"}
        </button>
      </div>
      <div role="status">{prompt?.told && <ToldView told={prompt.told} />}</div>
      {!prompt && trouble}
      {!prompt && !problems && gone && (
        <p className="warn-note small" data-testid={t("gone")}>
          The prompt you wrote here is gone: dp keeps one at a time, and the last one was for {gone}. Press “Write the prompt” here first. An answer you have already can be pasted after that.
        </p>
      )}
      {prompt ? (
        <>
          {prompt.split && (
            <p className="small row wrap" data-testid={t("split-hint")}>
              <span>{splitReason(prompt.split)}.</span> {splitButton}
            </p>
          )}
          {!prompt.split && prompt.lost && (
            <p className="warn-note small" data-testid={t("lost")}>
              {lostText(prompt)}
            </p>
          )}
          {chat ? (
            <>
              <p className="small">1. Copy this prompt into your chat app.</p>
              <PromptBlock prompt={prompt.prompt} estTokens={prompt.estTokens} modelLimit={null} t={t} />
              <p className="small">2. Paste the reply here.</p>
            </>
          ) : (
            <>
              <p className="small">1. Give your coding agent this one line. The prompt is in {prompt.folder}.</p>
              <div className="row wrap">
                <code className="handoff-line" data-testid={t("line")}>
                  {prompt.instruction}
                </code>
                <CopyButton text={prompt.instruction} label="Copy the line" testId={t("copy-line")} />
              </div>
              <p className="small">2. When it is done, add its answer to the questions.</p>
            </>
          )}
          {answer}
        </>
      ) : (
        // After a reload, or on another day: dp still knows for which part the last prompt was.
        <Have pasted={reply !== ""} testId={t("have")}>
          {answer}
        </Have>
      )}
    </div>
  );
}

/** The way back with an answer to a prompt that is not on the page. It is open when it comes with a reply in it; after that it is the person's to open and close. */
function Have({ pasted, testId, children }: { pasted: boolean; testId: string; children: ReactNode }) {
  const [open] = useState(pasted);
  return (
    <details className="import-details" open={open} data-testid={testId}>
      <summary>I have the answer to a prompt I wrote before</summary>
      <div className="stack">{children}</div>
    </details>
  );
}
