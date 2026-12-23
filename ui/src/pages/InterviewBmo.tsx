/**
 * Asking BMO about a part of the guided import (COD-17, Wave 15b). dp sends the question (the BMO sheet), or writes it for the
 * person's own coding agent or chat app (`OwnAgent`). Either way the answer goes onto the cards as suggestions: no draft is made,
 * and nothing counts before a person answers a card. An import in parts (`ImportParts`) ends the same way.
 */

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { api } from "../api";
import { BmoCardsResult } from "../common/BmoCards";
import { llmMode } from "../common/bmoConnect";
import { BmoSheet } from "../common/BmoSheet";
import { CopyButton } from "../common/CopyButton";
import { splitReason } from "../common/importPartsText";
import { PasteProblem, PromptBlock, useChatApp } from "../common/PasteBox";
import { LLM_OFF, type HandoffOffer, type ImportCardsResult, type ImportDraftResult } from "../types";
import { ProblemsView, problemsOf, ResultNotice, ToldView, type Problems } from "./ImportBringIn";
import { ImportParts, type ImportPartsHandle } from "./ImportParts";
import { interviewPath } from "./importRoute";
import { askMode, askOf, asksLabels, NO_LLM, partsOf, runText, type AskMode, type AskWhat } from "./interviewBmoText";
import { when, type View } from "./InterviewParts";
import type { BuildHooks } from "./InterviewSection";

const keyOf = (w: AskWhat): string => JSON.stringify(w);

/** `button`: a question's page leads to it. */
export function AskBmo({ v, build, button }: { v: View; build: BuildHooks; button: RefObject<HTMLButtonElement | null> }) {
  const { state, section, bmo, prompts } = v;
  const level = askOf(section);
  const labels: AskWhat | null = asksLabels(section) ? { task: "suggest-labels" } : null;
  // A prompt that was written before the person went on answering is still there.
  const [asked, setAsked] = useState<AskWhat | null>(() => [level, ...(labels ? [labels] : [])].find((w) => prompts.current.has(keyOf(w))) ?? null);
  const [made, setMade] = useState<ImportCardsResult | null>(null);
  const [draft, setDraft] = useState<ImportDraftResult | null>(null);
  const levelParts = useRef<ImportPartsHandle>(null);
  const labelParts = useRef<ImportPartsHandle>(null);
  const result = useRef<HTMLDivElement>(null);
  /** The questions are read again after an answer: the way to the first suggestion waits for them. */
  const read = useRef<Promise<void>>(Promise.resolve());
  const id = useId();
  if (!bmo) return null;
  const mayRun = state.permissions.includes("bmo.run");
  const mode = askMode(bmo, llmMode(bmo), mayRun);
  const runs = v.data.bmo?.runs ?? {};
  const run = runs[section.id];
  const modelName = (x: string) => state.elements.find((e) => e.id === x)?.name;

  const press = (w: AskWhat) => {
    if (mode.how === "off") return;
    setMade(null);
    setDraft(null);
    setAsked(mode.how === "own" && asked && keyOf(asked) === keyOf(w) ? null : w);
  };
  const reload = () => {
    read.current = v.iv.load();
    build.onCards();
  };
  const took = (r: ImportCardsResult) => {
    setDraft(null);
    setMade(r);
    reload();
  };
  /** From the panel: its buttons are gone now, so the focus goes to what came of it. */
  const shown = (what: () => void) => {
    flushSync(() => {
      what();
      setAsked(null);
    });
    (result.current?.querySelector<HTMLElement>("button") ?? result.current)?.focus();
  };
  const goTo = (s: string, page: string) => void read.current.then(() => v.go(interviewPath(s, page), s === section.id ? { replace: true } : undefined));
  const split = (w: AskWhat, route: "direct" | "handoff") => {
    flushSync(() => setAsked(null));
    (w.task === "suggest-labels" ? labelParts : levelParts).current?.plan(route);
  };
  const inParts = (w: AskWhat | null) => (w && mayRun ? partsOf(w) : null);
  const askButton = (w: AskWhat, text: string, testId: string, ref?: RefObject<HTMLButtonElement | null>) => (
    <button
      type="button"
      ref={ref}
      onClick={() => press(w)}
      aria-disabled={mode.how === "off" || undefined}
      aria-expanded={mode.how === "own" ? !!asked && keyOf(asked) === keyOf(w) : undefined}
      aria-describedby={`${id}-w`}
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
      <h3>BMO</h3>
      <div className="row wrap">
        {askButton(level, "Ask BMO about this level", "iv-ask", button)}
        {labels && askButton(labels, "Ask BMO for labels", "iv-ask-labels")}
      </div>
      <p className="muted small" id={`${id}-w`} data-testid="iv-ask-hint">
        {mode.how === "off" ? LLM_OFF : "BMO's suggestions appear next to dp's. You decide on each one. No draft is made."}
      </p>
      {run && (
        <p className="muted small" data-testid="iv-ask-run">
          {runText(run, when(run.at))}
        </p>
      )}
      {asked && mode.how === "own" && (
        <OwnAgent
          key={keyOf(asked)}
          v={v}
          what={asked}
          mode={mode}
          onSplit={inParts(asked) ? () => split(asked, "handoff") : undefined}
          onMade={(r) => shown(() => took(r))}
          onDraft={(r) =>
            shown(() => {
              setMade(null);
              setDraft(r);
              build.onBuilt();
            })
          }
        />
      )}
      {/* Always there, so that what comes into it is read out. */}
      <div role="status" data-testid="iv-ask-result">
        {(made || draft) && (
          <div ref={result} tabIndex={-1} className="iv-built">
            {made && <BmoCardsResult made={made.cards} notes={made.pasteNotes} modelName={modelName} onGoTo={goTo} />}
            {draft && <ResultNotice result={draft} onOpenDraft={v.onOpenDraft} onOpenChecklist={build.onOpenChecklist} pointers={false} />}
          </div>
        )}
      </div>
      {parts(level, levelParts)}
      {parts(labels, labelParts)}
      {asked && mode.how === "sheet" && (
        <BmoSheet
          title={asked.task === "suggest-labels" ? "Ask BMO for labels" : `Ask BMO: ${section.title}`}
          request={{ ...asked, into: "cards" }}
          onClose={() => setAsked(null)}
          onSplit={inParts(asked) ? (route) => split(asked, route) : undefined}
          onDone={(r) => r.output === "import-cards" && took({ cards: r })}
          onGoTo={goTo}
          endName={(x) => modelName(x) ?? x}
        />
      )}
    </div>
  );
}

const NOTHING_PASTED: Problems = { detail: "Paste the reply first.", errors: [], warnings: [], pasteBack: null };

/** The way through the person's own coding agent or chat app: write the prompt, copy it, bring the answer back. dp sends nothing. */
function OwnAgent({
  v,
  what,
  mode,
  onSplit,
  onMade,
  onDraft,
}: {
  v: View;
  what: AskWhat;
  mode: Extract<AskMode, { how: "own" }>;
  /** Ask in several smaller prompts; absent where there are none. */
  onSplit?(): void;
  onMade(r: ImportCardsResult): void;
  onDraft(r: ImportDraftResult): void;
}) {
  const { prompts } = v;
  const key = keyOf(what);
  const [app, setApp] = useChatApp();
  const chat = app === "chat";
  const [kept] = useState(() => prompts.current.get(key));
  const [prompt, setPrompt] = useState<HandoffOffer | null>(kept && kept.chat === chat ? kept.prompt : null);
  const [reply, setReply] = useState(kept?.reply ?? "");
  const [busy, setBusy] = useState<"write" | "cards" | "draft" | null>(null);
  const [problems, setProblems] = useState<Problems | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const t = (s: string) => `iv-own-${s}`;
  useEffect(() => {
    if (prompt) prompts.current.set(key, { prompt, chat, reply });
    else prompts.current.delete(key);
  }, [prompts, key, prompt, chat, reply]);

  const write = async () => {
    if (busy) return;
    setBusy("write");
    setProblems(null);
    try {
      const p = await api.importHandoff({ ...what, ...(chat ? { chat: true as const } : {}) }, true);
      // dp keeps one written prompt at a time: an older one of another part has no answer to come any more.
      prompts.current.clear();
      setPrompt(p);
    } catch (e) {
      setPrompt(null);
      setProblems(problemsOf(e));
    } finally {
      setBusy(null);
    }
  };
  const bring = async (to: "cards" | "draft") => {
    if (busy) return;
    const text = reply.trim() ? reply : undefined;
    // A chat app writes no file that dp could read.
    if (chat && text === undefined) {
      setProblems(NOTHING_PASTED);
      box.current?.focus();
      return;
    }
    setBusy(to);
    setProblems(null);
    try {
      if (to === "cards") {
        const r = await api.importHandoffCards(text);
        prompts.current.delete(key);
        onMade(r);
      } else {
        const r = await api.importHandoffResult(text, true);
        prompts.current.delete(key);
        onDraft(r);
      }
    } catch (e) {
      setProblems(problemsOf(e));
      setBusy(null);
    }
  };
  /** The prompt is another one for a chat app, so the one that was written goes. */
  const pickApp = (on: boolean) => {
    if (busy) return;
    setApp(on ? "chat" : "agent");
    setPrompt(null);
    setProblems(null);
  };

  const cutOff = problems?.problem === "cut-off";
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
        <textarea id={id} ref={box} rows={4} value={reply} onChange={(e) => setReply(e.target.value)} data-testid={t("reply")} />
      </label>
      {prompt && trouble}
      <div className="row wrap">
        <button
          type="button"
          className={prompt ? "primary" : undefined}
          onClick={() => void bring("cards")}
          aria-disabled={busy !== null || undefined}
          aria-busy={busy === "cards"}
          data-testid={t("cards")}
        >
          {busy === "cards" ? "Reading…" : "Put it on the cards"}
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
        <button type="button" className={prompt ? undefined : "primary"} onClick={() => void write()} aria-disabled={busy !== null || undefined} aria-busy={busy === "write"} data-testid={t("write")}>
          {busy === "write" ? "Writing…" : prompt ? "Write the prompt again" : "Write the prompt"}
        </button>
      </div>
      <div role="status">{prompt?.told && <ToldView told={prompt.told} />}</div>
      {!prompt && trouble}
      {prompt ? (
        <>
          {prompt.split && (
            <p className="small row wrap" data-testid={t("split-hint")}>
              <span>{splitReason(prompt.split)}.</span> {splitButton}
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
              <p className="small">2. When it is done, put its answer on the cards.</p>
            </>
          )}
          {answer}
        </>
      ) : (
        // After a reload, or on another day: dp still knows for which part the last prompt was.
        <details className="import-details" data-testid={t("have")}>
          <summary>I have the answer to a prompt I wrote before</summary>
          <div className="stack">{answer}</div>
        </details>
      )}
    </div>
  );
}
