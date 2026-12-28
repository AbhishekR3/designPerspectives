/**
 * "Talk it through" (Wave 20, COD-13): an inner view of the Import page (`p=import/talk[/<element>]`). On the left the rounds dp
 * planned from the main model, one for each part worth asking about; on the right the round of one part (`TalkRound`). What is
 * said belongs to the person who said it and is no part of the model.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChipHandlers } from "../common/BmoAnswer";
import { api as apiClient } from "../api";
import { filesLeft } from "../common/bmoTurnsText";
import { CopyButton } from "../common/CopyButton";
import { confirmDialog } from "../common/dialogs";
import { Icon } from "../common/icons";
import { Visibility } from "../common/Visibility";
import { SEEN_BY_YOU } from "../common/visibilityText";
import {
  addedTo,
  depthOf,
  KIND_WORDS,
  LOST_ANSWER,
  NOT_IN_MAIN,
  NOT_READ,
  progressText,
  roundState,
  shownRound,
  TALK_ABOUT_MAIN,
  TALK_INTRO,
  TALK_PRIVATE,
  talkOver,
  USE_OFF_SERVER,
  waitingTurn,
} from "../common/talkText";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { writtenPrompts } from "../preferences";
import { needsText } from "./importPermissions";
import type { DescribeDraft } from "./describeDraft";
import type { ChecklistApi } from "../hooks/useChecklist";
import { useTalk } from "../hooks/useTalk";
import type { AppState, BmoTalk, BmoTalkQuestion, BmoTalkRound, Decision } from "../types";
import { importPagePath, talkPath } from "./importRoute";
import { TalkRound } from "./TalkRound";
import type { TalkUses, Used } from "./TalkUse";

export interface TalkPageProps {
  state: AppState;
  /** System Testing is on: the model cannot be changed meanwhile. */
  testing: boolean;
  /** The part the address names. */
  element: string | null;
  chips: ChipHandlers;
  go(next: string, o?: { replace?: boolean; app?: boolean }): Promise<boolean>;
  /** Back to the diagram, for a person whose way in was not the Import page. */
  onClose(): void;
  checklist: ChecklistApi;
  refresh(): Promise<unknown>;
  /** What the box "Describe the system" holds. */
  describeBox: DescribeDraft;
}

/** Why the typed answers cannot go into the description box; null: they can. */
function describeOffFor(state: AppState): string | null {
  if (state.partial) return "Your role does not show all of the project, so you cannot bring a description into the model.";
  if (state.readOnlyServer) return USE_OFF_SERVER;
  const missing = (["import", "draft.create"] as const).find((p) => !state.permissions.includes(p));
  if (!missing && state.can.import && state.can.createDraft) return null;
  return `Your role cannot make a draft here.${needsText(state, missing ?? "draft.create")}`;
}

/** A question of the talk; its words are in it, because after a new start another one has its number. */
const questionKey = (turn: number, q: BmoTalkQuestion): string => `${turn}.${q.n} ${q.text}`;

export function TalkPage({ state, testing, element, chips, go, onClose, checklist, refresh, describeBox }: TalkPageProps) {
  const [used, setUsed] = useState<ReadonlyMap<string, Used>>(new Map());
  const at = `${state.model.ref} ${state.version}`;
  // What the decisions say, for which of them was made from an answer: the app's own state holds their titles only.
  const [decisions, setDecisions] = useState<{ ref: string; all: Decision[] } | null>(null);
  useEffect(() => {
    let live = true;
    const { ref } = state.model;
    apiClient.decisions().then(
      (all) => live && setDecisions({ ref, all }),
      () => {},
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `at` changes with the version shown and with each change of it
  }, [at]);
  const main = state.model.ref === "main" ? "" : state.drafts.map((d) => d.behind).join(" ");
  const api = useTalk(`${state.version} ${main}`);
  const talk = api.data;
  const written = (r: BmoTalkRound): boolean => {
    const waiting = waitingTurn(r);
    return !!waiting && !!talk?.conversation && writtenPrompts.has(talk.conversation, waiting.n);
  };
  const mayRun = state.permissions.includes("bmo.run");
  const [said, setSaid] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** The folder with the files for the person's agent that could not be deleted when the talk was started again. */
  const [left, setLeft] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // What is typed and not saved, by question. When the talk is read again and a question is gone, its card goes with the box: the text is shown here then.
  const typing = useRef(new Map<string, { question: string; text: string }>());
  const [lost, setLost] = useState<{ question: string; text: string }[]>([]);
  useUnsavedGuard(lost.length > 0, {
    scope: "page:import",
    message: "What you typed under a question that is gone is not saved.",
    fix: "Copy it, and keep it somewhere else.",
    onDiscard: () => setLost([]),
  });
  useEffect(() => {
    if (!talk) return;
    const there = new Set(talk.rounds.flatMap((r) => r.turns.flatMap((t) => (t.notShown ? [] : (t.asked?.questions ?? []).map((q) => questionKey(t.n, q))))));
    const gone = [...typing.current].filter(([key]) => !there.has(key));
    if (!gone.length) return;
    for (const [key] of gone) typing.current.delete(key);
    setLost((all) => [...all, ...gone.map(([, what]) => what)]);
  }, [talk]);
  // With another version on screen, the part the address names may be only there: the talk knows the main model alone.
  const [inMain, setInMain] = useState<{ id: string; there: boolean } | null>(null);
  const otherVersion = state.model.ref !== "main";
  useEffect(() => {
    if (!otherVersion || element === null) return;
    let live = true;
    apiClient.stateOfMain().then(
      (s) => live && setInMain({ id: element, there: s.elements.some((e) => e.id === element) }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [otherVersion, element, state.version]);
  const checked = otherVersion && inMain?.id === element ? inMain : null;
  const canAdd = state.elements.some((e) => e.id === element) && (!otherVersion || !!checked?.there);
  /** Said again also when the words are the same as the last ones. */
  const say = useCallback((text: string) => {
    setSaid("");
    window.setTimeout(() => setSaid(text), 30);
  }, []);
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus();
  }, []);

  const round = talk ? shownRound(talk.rounds, element) : undefined;
  // The first look picks a round and puts it in the address, so that a save never moves the person to another one.
  const picked = element === null ? round?.id : undefined;
  useEffect(() => {
    if (picked) void go(talkPath(picked), { replace: true, app: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `go` is another function on every draw of the app
  }, [picked]);

  // Another round: the button that led there is often gone with the one before it ("Next part", "Go deeper"), and the focus with it.
  const page = useRef<HTMLDivElement>(null);
  const before = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!talk) return;
    const was = before.current;
    before.current = round?.id ?? null;
    if (was === undefined || was === before.current) return;
    if (document.activeElement === document.body) page.current?.querySelector<HTMLElement>(".talk-main h2")?.focus();
  }, [talk, round?.id]);

  const show = (id: string) => void go(talkPath(id));
  const uses: TalkUses = {
    state,
    testing,
    checklist,
    refresh,
    openDecision: (id) => chips.onOpenDecision?.(id),
    at,
    // Only what the app's state holds too: a decision that was just deleted is not in it any more.
    decisions: decisions?.ref === state.model.ref ? decisions.all.filter((d) => state.decisions.some((s) => s.id === d.id && s.title === d.title)) : [],
    conversation: talk?.conversation ?? "",
    used,
    mark: (key, now) => setUsed((all) => new Map(all).set(key, { ...all.get(key), ...now })),
    say,
  };
  const describe = async (lines: string[], picked: number) => {
    const before = { ...describeBox };
    describeBox.text = addedTo(describeBox.text, lines);
    describeBox.fromTalk = { picked: { ...before.fromTalk?.picked, [round!.id]: picked } };
    // Kept where the person stays, after being asked about an answer that is not saved.
    if (!(await go(importPagePath({ view: "page", level: null, container: null, describe: true })))) Object.assign(describeBox, before);
  };
  const item = checklist.data?.items.find((i) => i.starter === "talk-through" && i.status === "open");
  const tick = async () => {
    if (item && (await checklist.patch(item.id, { status: "done" }))) {
      say("Ticked on the checklist.");
      heading.current?.focus();
    }
  };
  const run = async (work: () => ReturnType<typeof api.change>): Promise<BmoTalk | null> => {
    setError(null);
    const r = await work();
    if (r.ok) {
      setLeft(r.left ?? null);
      return r.talk;
    }
    setError(r.message);
    return null;
  };
  const startAgain = async () => {
    const yes = await confirmDialog({
      title: "Start the talk again?",
      message: "Your conversation is deleted: every question of BMO and every answer of yours. The model does not change.",
      confirmLabel: "Delete and start again",
      danger: true,
    });
    if (!yes) return;
    // Said yes to above: what is typed goes with the questions.
    typing.current.clear();
    if (await run(api.startAgain)) {
      setUsed(new Map());
      setLost([]);
      say("The talk starts again.");
      heading.current?.focus();
      void go(talkPath(), { replace: true, app: true });
    }
  };

  return (
    <div ref={page} className="page import-page talk-page" data-testid="talk-page">
      <header className="page-head">
        {state.can.import ? (
          <button className="ghost" onClick={() => void go(importPagePath({ view: "page", level: null, container: null }))} title="Back to the Import page" data-testid="talk-close">
            <Icon name="back" size={14} /> Import code
          </button>
        ) : (
          <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="talk-close">
            <Icon name="back" size={14} /> Diagram
          </button>
        )}
        <h1 ref={heading} tabIndex={-1}>
          Talk it through
        </h1>
        {state.me && (
          <span className="small row talk-private" data-testid="talk-private">
            <Visibility seen={SEEN_BY_YOU} />
          </span>
        )}
      </header>
      <div className="talk-head">
        <p className="small">
          {TALK_INTRO}
          {state.me ? ` ${TALK_PRIVATE}` : ""}
        </p>
        {state.model.ref !== "main" && (
          <p className="warn-note small" data-testid="talk-about-main">
            {TALK_ABOUT_MAIN}
          </p>
        )}
        {talk && (
          <div className="row wrap">
            <strong className="small" data-testid="talk-progress">
              {progressText(talk, round?.id)}
            </strong>
            {mayRun && (
              <>
                <button
                  type="button"
                  className="small"
                  onClick={() => void run(() => api.change({ do: "enough", enough: !talk.enough })).then((t) => t && say(t.enough ? "Kept. Come back when you like." : "Going on."))}
                  data-testid="talk-enough"
                >
                  {talk.enough ? "Go on" : "That is enough for now"}
                </button>
                {talk.conversation && (
                  <button type="button" className="small" onClick={() => void startAgain()} data-testid="talk-start-again">
                    Start again
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {talk?.enough && (
          <p className="small" data-testid="talk-enough-note">
            You said this is enough for now. Everything is kept.
          </p>
        )}
        {talk && item && checklist.can && talkOver(talk) && (
          <p>
            <button type="button" className="small" onClick={() => void tick()} data-testid="talk-tick">
              Tick it on the checklist
            </button>{" "}
            <span className="muted small">“{item.text}”</span>
          </p>
        )}
        {talk?.problem && (
          <p className="warn-note small" data-testid="talk-problem">
            {talk.problem}
          </p>
        )}
        {talk?.notRead && (
          <p className="warn-note small" data-testid="talk-not-read">
            {NOT_READ}
          </p>
        )}
        {left && (
          <p className="warn-note small" role="status" data-testid="talk-files-left">
            {filesLeft(left)}
          </p>
        )}
        {lost.map((l, i) => (
          <div key={i} className="warn-note small talk-lost" data-testid="talk-lost">
            <p role="alert">{LOST_ANSWER}</p>
            <label className="field">
              <span>{l.question}</span>
              <textarea readOnly rows={3} value={l.text} data-testid="talk-lost-text" />
            </label>
            <div className="row wrap">
              <CopyButton className="small" text={l.text} label="Copy what you typed" testId="talk-lost-copy" />
              <button
                type="button"
                className="small"
                onClick={() => {
                  setLost((all) => all.filter((x) => x !== l));
                  heading.current?.focus();
                }}
                data-testid="talk-lost-close"
              >
                Throw it away
              </button>
            </div>
          </div>
        ))}
        {error && (
          <p className="error-text small" role="alert" data-testid="talk-failed">
            {error}
          </p>
        )}
        {api.loadError && (
          <p className="error-text small" role="alert" data-testid="talk-load-error">
            Could not load: {api.loadError}
          </p>
        )}
      </div>
      <p className="sr-only" role="status" data-testid="talk-said">
        {said}
      </p>
      {!talk && !api.loadError && <p className="muted talk-note">Loading…</p>}
      {talk && (
        <div className="talk-body">
          <Rounds talk={talk} written={written} shown={round?.id} mayRun={mayRun} show={show} add={(id) => void run(() => api.change({ do: "add", round: id })).then((t) => t && show(id))} />
          <section className="talk-main" aria-label="Round">
            {round ? (
              <TalkRound
                key={round.id}
                talk={talk}
                round={round}
                api={api}
                state={state}
                chips={chips}
                say={say}
                typing={(turn, q, text) => (text === null ? typing.current.delete(questionKey(turn, q)) : typing.current.set(questionKey(turn, q), { question: q.text, text }))}
                show={show}
                uses={uses}
                describeOff={describeOffFor(state)}
                describe={(lines, picked) => void describe(lines, picked)}
              />
            ) : element !== null ? (
              <div data-testid="talk-no-round">
                <p>{checked && !checked.there ? NOT_IN_MAIN : "There is no round for this part yet."}</p>
                {mayRun && canAdd && (
                  <button type="button" className="primary" onClick={() => void run(() => api.change({ do: "add", round: element }))} data-testid="talk-add-here">
                    Add a round
                  </button>
                )}
              </div>
            ) : (
              <p data-testid="talk-empty">There is nothing to talk about yet. Add a system to the model first, for example with the Import page.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Rounds({
  talk,
  written,
  shown,
  mayRun,
  show,
  add,
}: {
  talk: BmoTalk;
  written(r: BmoTalkRound): boolean;
  shown: string | undefined;
  mayRun: boolean;
  show(id: string): void;
  add(id: string): void;
}) {
  return (
    <nav className="talk-nav" aria-label="Rounds of the talk">
      <ul className="talk-rounds">
        {talk.rounds.map((r) => {
          const how = roundState(r, written(r));
          return (
            <li key={r.id} className={`talk-depth-${depthOf(r.kind)}`}>
              <button type="button" className={`talk-item${r.id === shown ? " active" : ""}`} aria-current={r.id === shown || undefined} onClick={() => show(r.id)} data-testid={`talk-item-${r.id}`}>
                <span className="talk-item-name">
                  {r.name}
                  <span className="sr-only">, {KIND_WORDS[r.kind]}</span>
                </span>
                <span className="talk-state muted small">
                  <Icon name={how.icon} size={12} /> {how.short ?? how.words}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {talk.listed.length > 0 && (
        <details className="talk-fold small" data-testid="talk-listed">
          <summary>Parts without a round ({talk.listed.length})</summary>
          <ul>
            {talk.listed.map((p) => (
              <li key={p.id}>
                <span>
                  {p.name} <span className="muted">{KIND_WORDS[p.kind]}</span>
                </span>
                {mayRun && (
                  <button type="button" className="tiny" aria-label={`Add a round for ${p.name}`} onClick={() => add(p.id)} data-testid={`talk-add-${p.id}`}>
                    Add a round
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {talk.unread && talk.unread.length > 0 && (
        <details className="talk-fold small" data-testid="talk-unread">
          <summary>Code no round reads ({talk.unread.length})</summary>
          <p className="muted">No part of the model has these folders and files.</p>
          <ul>
            {talk.unread.map((f) => (
              <li key={f}>
                <code>{f}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
      {talk.scan === "none" && (
        <p className="muted small" data-testid="talk-scan-none">
          The code has not been scanned, so the rounds are planned from the model alone.
        </p>
      )}
      {talk.scan === "not-shown" && (
        <p className="muted small" data-testid="talk-scan-hidden">
          Your role does not show all of the project, so nothing from the scan of the code is used.
        </p>
      )}
    </nav>
  );
}
