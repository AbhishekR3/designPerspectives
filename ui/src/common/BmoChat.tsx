/**
 * The BMO chat (the `ask` task): an open question about the model, docked over the canvas so the diagram stays usable
 * while it is open. Objects are referred to as "[Name]": typing "[" opens a list of matching elements and relationships
 * (bmoChatText.ts), and the chosen ones are sent as IDs; the server builds the prompt from them (COD-02).
 *
 * Every message is previewed before it goes (COD-03, "what was shown is what goes"): Enter shows a card with what will
 * be sent (the objects, the file excerpts, the size, where it goes, the full prompt); Enter again or Send sends it with
 * the preview's hash. Editing the message, or anything else the request is made of, discards the preview.
 *
 * Wave 33: a question and its answer are a turn of a conversation the server keeps (private to the person); a question too
 * large for one prompt is planned as several turns, each previewed and sent on its own (BmoTurns.tsx). What the server does
 * not keep (commands, an answer it could not store) stays in this tab (`useBmoChatLog`, owned by App). Answers are shown as
 * simple Markdown made of React elements, never as HTML (`Markdown.tsx`, links off: a URL BMO writes never becomes a link, COD-10).
 */

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api, ApiError } from "../api";
import { useBmoConversations, useBmoStatus, type BmoChatLog, type BmoChatMessage, type BmoRequest } from "../hooks/useBmo";
import {
  BMO_ASK_LIMITS,
  NEEDS_LLM,
  type AppState,
  type BmoConversation,
  type BmoConversationSummary,
  type BmoConversationTurn,
  type BmoPreview,
  type BmoRunResult,
  type BmoSendAsIs,
  type Diagram,
  type Lens,
} from "../types";
import { llmMode } from "./bmoConnect";
import { PreviewWait } from "./PreviewWait";
import { isTooLarge } from "./RequestSize";
import type { KeptReplies } from "./BmoHandoff";
import { ConnectedLlm, ConnectLlm } from "./ConnectLlm";
import { BmoAnswer } from "./BmoAnswer";
import { Explainer, type AskAgainWith } from "./BmoSheet";
import { CommandResult, PreviewCard } from "./BmoPreviewCard";
import { ChatMessage, ConversationMenu, RefChips, TurnLog } from "./BmoTurns";
import { blocksOf, canPlanRest, filesLeft, noRepeat, tooManyRefs, turnTitle } from "./bmoTurnsText";
import { Markdown } from "./Markdown";
import { activeMention, historyText, historyToSend, insertMention, keepPicks, mentionTargets, resolveMentions, suggestMentions, type MentionPick, type MentionTarget } from "./bmoChatText";
import { errorMessage, notify } from "./notify";

/** Text to put in the input when the chat is opened from an object ("Ask BMO about this"); `n` changes for each request. */
export interface BmoChatSeed {
  text: string;
  picks: MentionPick[];
  n: number;
}

interface Props {
  state: AppState;
  diagram: Diagram | null;
  lens: Lens;
  log: BmoChatLog;
  seed: BmoChatSeed | null;
  /** Show an element or relationship on the diagram. */
  onReveal(id: string): void;
  /** A chip of a cited answer: open a file at the cited lines, open a decision. */
  onOpenFile?(path: string, lines?: { from: number; to: number }): void;
  onOpenDecision?(id: string): void;
  /** Show a comment thread a cite points at. */
  onOpenComment?(id: string): void;
  /** Open the diagram of a sticky note a cite points at, and show the note. */
  onOpenSticky?(diagram: string, id: string): void;
  /** Open the help card on a section of dp's own docs (a doc chip). */
  onOpenDoc?(id: string, heading: string): void;
  /** "Ask about dp" with an LLM: open the preview of the help task for this question. */
  onAskHelp?(question: string): void;
  onClose(): void;
}

/**
 * With an LLM on, a typed line runs a fixed command (computed, no LLM) only when it starts with `/` ("/find payments"), so a
 * question such as "Show me which containers call the payments API" still goes to the LLM. Without an LLM every line goes
 * to the commands route, which takes the bare form and the `/` form alike and searches anything else.
 */
const COMMAND_LINE = /^\s*\/(?:(?:find|help|show|notes|where)\b|decisions\s+about\b)/i;
const COMMAND_HINT = "find WORDS · help WORDS · show NAME · where NAME · notes · decisions about NAME";
const SLASH_HINT = "/find WORDS · /help WORDS · /show NAME · /where NAME · /notes · /decisions about NAME";

/** A command that takes longer than this says that it is at work. */
const SAY_SEARCHING_MS = 300;

type Phase =
  | { name: "idle" }
  | { name: "previewing"; key: string }
  | { name: "preview"; key: string; preview: BmoPreview; body: BmoRequest; era: number; cancelled?: boolean }
  | { name: "running"; preview: BmoPreview }
  | { name: "planning" }
  | { name: "error"; key: string; detail: string }
  | { name: "refused"; detail: string };

/** What a preview is about when it is not the text in the box. */
type Target =
  /** A stored turn of the conversation. */
  | { kind: "turn"; conversation: string; n: number; again?: true; title: string; turn: BmoConversationTurn }
  /** An answered question once more, with more included: the box keeps what the person typed. */
  | { kind: "again"; question: string; refs: string[]; diagram?: string; lens: string; include: string[] };

/** The choices made for one run; they belong to one question or turn (`of`), and another starts without them. */
interface Choices {
  of: string;
  /** Made for the person's own agent. What was let through for one way to an LLM is not let through for the other, also when the way is switched outside the chat. */
  own: boolean;
  asIs?: BmoSendAsIs;
  localPick: string | null;
  include: string[];
}
const NO_CHOICES: Choices = { of: "", own: false, localPick: null, include: [] };

/** The chat shows questions only: the imports in parts are on the Import page. */
const isAsk = (c: BmoConversationSummary) => c.task === "ask";
const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";
const statusOf = (e: unknown): number | null => (e instanceof ApiError ? e.status : null);
const GONE = "There is no such conversation.";
const usageText = (r: BmoRunResult): string => {
  const usage = r.usage
    ? [r.usage.inputTokens && `${r.usage.inputTokens.toLocaleString()} tokens in`, r.usage.outputTokens && `${r.usage.outputTokens.toLocaleString()} out`].filter(Boolean).join(", ")
    : "";
  return [r.model, usage, r.estCost ? `about ${r.estCost.total.toFixed(4)}` : ""].filter(Boolean).join(" · ");
};

export function BmoChat({ state, diagram, lens, log, seed, onReveal, onOpenFile, onOpenDecision, onOpenComment, onOpenSticky, onOpenDoc, onAskHelp, onClose }: Props) {
  const { status, error: statusError } = useBmoStatus();
  const conversations = useBmoConversations(isAsk);
  const { conversation } = log;
  // Wave 25a: with your own agent or chat app chosen, each message goes through the handoff steps instead of a direct send.
  const [, chose] = useState(0);
  const [showConnect, setShowConnect] = useState(false);
  const [choices, setChoices] = useState<Choices>(NO_CHOICES);
  const [target, setTarget] = useState<Target | null>(null);
  // Without `bmo.run` no way to an LLM is theirs (the same as in the sheet).
  const mode = !status ? null : state.permissions.includes("bmo.run") ? llmMode(status) : "blocked";
  const handoff = mode === "handoff";
  const blocked = status && mode !== "direct" && mode !== "handoff" ? status.canRun.reason || status.routeReady.reason || "BMO is not available." : null;
  const [text, setText] = useState("");
  const [picks, setPicks] = useState<MentionPick[]>([]);
  const [caret, setCaret] = useState(0);
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const now = useRef(phase);
  now.current = phase;
  const [active, setActive] = useState(0);
  // Every preview, settle and open takes the next number: the result of an older one changes nothing.
  const latest = useRef(0);
  /** The command being worked out: `find` can take seconds in a large code folder. One of a conversation that was left holds nothing up. */
  const [command, setCommand] = useState<{ era: number } | null>(null);
  const searching = command !== null && command.era === log.era();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!searching) return;
    const t = setTimeout(() => setSlow(true), SAY_SEARCHING_MS);
    return () => clearTimeout(t);
  }, [searching]);
  // A conversation is being read to be opened: nothing is previewed or sent meanwhile.
  const [opening, setOpening] = useState(false);
  // The split whose last turn preview failed or was too large.
  const [unfit, setUnfit] = useState<{ conversation: string; group: number } | null>(null);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const root = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Where the keyboard goes once what it is meant for is drawn: a preview's heading, never Send. "cancel" and "lost" move it
  // only when the control that had it is gone (or can no longer be used), so it is not taken from what the person went to.
  const focusOn = useRef<"heading" | "next" | "input" | "cancel" | "lost" | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const keysId = useId();
  const pendingCaret = useRef<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const listEnd = useRef<HTMLDivElement>(null);
  const uid = useId();
  const listId = `${uid}-mentions`;
  const overId = useId();
  const refsOverId = useId();

  const targets = useMemo(() => mentionTargets(state.elements, state.relationships), [state.elements, state.relationships]);
  const nameOf = useCallback((id: string) => targets.find((t) => t.id === id)?.name, [targets]);
  const resolved = useMemo(() => resolveMentions(text, picks, targets), [text, picks, targets]);
  // Only for a talk that cannot be stored: the server fills the earlier turns of a stored conversation itself.
  const history = useMemo(
    () =>
      historyToSend(
        log.messages.filter((m) => m.role !== "note" && !m.computed).map((m) => ({ role: m.role as "you" | "bmo", text: m.answer ? historyText(m.answer) : m.text })),
        BMO_ASK_LIMITS,
      ),
    [log.messages],
  );
  const storable = !conversations.list?.problem;

  const choicesOf = !target ? `text ${diagram?.key ?? ""} ${text}` : target.kind === "turn" ? `turn ${target.conversation} ${target.n} ${target.again ?? ""}` : `again ${target.question}`;
  const mine = useMemo<Choices>(() => (choices.of !== choicesOf ? NO_CHOICES : choices.own === handoff ? choices : { ...choices, asIs: undefined, localPick: null }), [choices, choicesOf, handoff]);
  const choose = (c: Partial<Choices>) => setChoices({ ...mine, ...c, own: handoff, of: choicesOf });

  const body: BmoRequest = useMemo(() => {
    const run = {
      ...(handoff ? { route: "handoff" as const } : {}),
      ...(mine.asIs ? { sendAsIs: mine.asIs } : {}),
      ...(mine.localPick ? { localFile: mine.localPick } : {}),
    };
    if (target?.kind === "turn") return { task: "ask", conversation: target.conversation, turn: target.n, ...(target.again ? { again: true as const } : {}), ...run };
    const q = target ?? { question: text.trim(), refs: resolved.refs, diagram: diagram?.key, lens: lens.id, include: mine.include };
    return {
      task: "ask",
      text: q.question,
      refs: q.refs,
      ...(q.diagram ? { diagram: q.diagram } : {}),
      lens: q.lens,
      ...(q.include.length ? { include: q.include } : {}),
      ...(storable ? { conversation: log.id ?? "new" } : history.length ? { history } : {}),
      ...run,
    };
  }, [target, text, resolved, diagram?.key, lens.id, mine, handoff, storable, log.id, history]);
  const key = useMemo(() => JSON.stringify(body), [body]);
  const previewShown = phase.name === "preview" && phase.key === key ? phase : null;

  // The mention being typed, and its suggestions.
  const mention = activeMention(text, caret);
  const suggestions = useMemo(() => (mention ? suggestMentions(targets, mention.query) : []), [mention?.start, mention?.query, targets]); // eslint-disable-line react-hooks/exhaustive-deps
  const popupOpen = !!mention && suggestions.length > 0 && dismissedAt !== mention.start;
  useEffect(() => {
    setActive(0);
  }, [mention?.query, mention?.start]);

  // Opening from an object: its "[Name]" goes into the input.
  useEffect(() => {
    if (!seed) return;
    setText((t) => {
      const next = t.trim() ? `${t.trimEnd()} ${seed.text}` : seed.text;
      pendingCaret.current = next.length;
      return next;
    });
    setPicks((p) => [...p, ...seed.picks]);
    input.current?.focus();
  }, [seed?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // The input is drawn once BMO's status is read: a caret set before that (an object's "[Name]" put in as the chat opens)
  // is placed when the input appears, not at the first key.
  const inputShown = !!status;
  useLayoutEffect(() => {
    const el = input.current;
    if (el && pendingCaret.current !== null) {
      el.setSelectionRange(pendingCaret.current, pendingCaret.current);
      setCaret(pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [text, inputShown]);

  useEffect(() => () => abort.current?.abort(), []);
  // In braces: scrollIntoView returns a promise in newer browsers, and an effect may return only a cleanup function.
  useEffect(() => {
    listEnd.current?.scrollIntoView?.({ block: "nearest" });
  }, [log.messages.length, conversation?.updated, phase.name, slow]);
  useEffect(() => {
    if (status) input.current?.focus();
  }, [status]);
  useEffect(() => {
    const want = focusOn.current;
    const at = document.activeElement;
    const lost = !at || at === document.body || at.matches(":disabled");
    if (want === "cancel" && (phase.name === "running" || phase.name === "planning")) {
      if (lost) cancel.current?.focus();
    } else if (want === "lost" && (previewShown || phase.name === "idle" || phase.name === "error" || phase.name === "refused")) {
      if (lost) input.current?.focus();
    } else if (want === "heading" && previewShown && heading.current) heading.current.focus();
    else if (want === "next" && (phase.name === "idle" || phase.name === "error")) {
      const next = [...(root.current?.querySelectorAll<HTMLElement>('[data-testid="bmo-turns-next"]') ?? [])].at(-1);
      (next ?? input.current)?.focus();
    } else if (want === "input" && (phase.name === "idle" || phase.name === "error")) input.current?.focus();
    else return;
    focusOn.current = null;
  });

  /** Read the stored conversation again: the server is the truth for it. Null: not read, or it is not the one shown any more. */
  const reload = useCallback(
    async (id: string): Promise<BmoConversation | null> => {
      try {
        const c = await api.bmoConversation(id);
        if (!log.isShown(id)) return null;
        log.setConversation(c);
        return c;
      } catch (e) {
        if (statusOf(e) === 404 && log.isShown(id)) log.forget();
        return null;
      }
    },
    [log.isShown, log.setConversation, log.forget], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Reopening the chat: another tab may have gone on with the conversation, or a run finished after it was closed.
  useEffect(() => {
    if (log.id) void reload(log.id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A picked file belongs to the diagram it was offered on; a turn, and a question asked again, keep their own.
  useEffect(() => {
    setChoices((c) => (c.of.startsWith("text ") ? { ...c, localPick: null } : c));
  }, [diagram?.key]);

  /** Back to the box, whatever was previewed. */
  const settle = () => {
    latest.current++;
    setOpening(false);
    setTarget(null);
    setPhase((ph) => (ph.name === "running" || ph.name === "planning" ? ph : { name: "idle" }));
  };

  const pick = (t: MentionTarget) => {
    if (!mention) return;
    const r = insertMention(text, mention.start, caret, t);
    pendingCaret.current = r.caret;
    setText(r.text);
    setPicks((p) => [...keepPicks(r.text, p), r.pick]);
    input.current?.focus();
  };

  const tooMany = tooManyRefs(resolved.refs.length, BMO_ASK_LIMITS.refs);

  /** The conversation is gone (deleted in another tab): say so and let the question start a new one. */
  const gone = (e: unknown, id: string | undefined): boolean => {
    if (statusOf(e) !== 404 || errorMessage(e) !== GONE || !id || !log.isShown(id)) return false;
    log.forget();
    void conversations.reload();
    setTarget(null);
    return true;
  };

  const preview = () => {
    if (body.task === "ask" && body.turn === undefined && (!body.text || (!target && tooMany))) return;
    const k = key;
    const at = ++latest.current;
    const era = log.era();
    const turn = target?.kind === "turn" ? target : null;
    const split = turn?.turn.split ? { conversation: turn.conversation, group: turn.turn.split.group } : null;
    setPhase({ name: "previewing", key: k });
    api.bmoPreview({ ...body }).then(
      (p) => {
        if (at !== latest.current) return;
        if (split) setUnfit(isTooLarge(p) ? split : null);
        setPhase((ph) => (ph.name === "previewing" && ph.key === k ? { name: "preview", key: k, preview: p, body, era } : ph));
      },
      (e) => {
        if (at !== latest.current) return;
        // The card that held the button may be gone.
        focusOn.current = "lost";
        if (split) setUnfit(split);
        if (gone(e, body.conversation)) setPhase({ name: "error", key: "", detail: errorMessage(e) });
        else if (turn) {
          // The turn may have been answered or planned anew meanwhile.
          setTarget(null);
          setPhase({ name: "error", key: "", detail: errorMessage(e) });
          void reload(turn.conversation);
        } else if (statusOf(e) === 403 || statusOf(e) === 409) setPhase({ name: "refused", detail: errorMessage(e) });
        else setPhase({ name: "error", key: k, detail: errorMessage(e) });
      },
    );
  };

  // A choice, a turn or an included item changes the prompt: the preview is built at once, so the new hash is the one shown.
  const rePreview = useRef(false);
  const [asked, setAsked] = useState(0);
  const askPreview = () => {
    rePreview.current = true;
    setAsked((n) => n + 1);
  };
  useEffect(() => {
    if (rePreview.current) {
      rePreview.current = false;
      preview();
    }
  }, [key, asked]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The card goes while it is built again, with the control that was used: a titled card takes the keyboard at its heading. */
  const rebuilt = () => (focusOn.current = target || mine.include.length ? "heading" : "lost");
  const chooseLocal = (p: string | null) => {
    rebuilt();
    choose({ localPick: p });
    askPreview();
  };
  // A refused preview with a picked file (too large, gone, not text...): drop the pick and build the preview again.
  const dropLocalPick = () => {
    setPhase({ name: "idle" });
    chooseLocal(null);
  };
  const chooseAsIs = (c: BmoSendAsIs | undefined) => {
    rebuilt();
    choose({ asIs: c });
    askPreview();
  };
  const keptReplies = useRef<KeptReplies>(new Map());
  /** Another way to the LLM: what was let through for one is not let through for the other, and a preview on screen is built again. */
  const rerouted = () => {
    chose((n) => n + 1);
    choose({ asIs: undefined, localPick: null });
    if (phase.name !== "previewing" && phase.name !== "preview" && phase.name !== "refused") return;
    rebuilt();
    askPreview();
  };

  const previewTurn = (turn: BmoConversationTurn, again?: true) => {
    if (!conversation) return;
    // Nothing chosen for an earlier run of this turn comes back with it.
    setChoices(NO_CHOICES);
    setTarget({ kind: "turn", conversation: conversation.id, n: turn.n, ...(again ? { again } : {}), title: turnTitle(turn), turn });
    focusOn.current = "heading";
    askPreview();
  };
  const sending = phase.name === "running" || phase.name === "planning";
  /** The same question as a stored turn's, with one more left-out item. */
  const askAgainOf = (turn: BmoConversationTurn): AskAgainWith => ({
    included: turn.include ?? [],
    busy: sending || opening,
    onInclude: (item) => {
      setChoices(NO_CHOICES);
      setTarget({
        kind: "again",
        question: turn.question,
        refs: turn.refs ?? [],
        ...(turn.diagram ? { diagram: turn.diagram } : {}),
        lens: turn.lens ?? lens.id,
        include: [...(turn.include ?? []), item],
      });
      focusOn.current = "heading";
      askPreview();
    },
  });
  const previewAskAgain: AskAgainWith =
    target?.kind === "turn"
      ? askAgainOf(target.turn)
      : {
          included: target ? target.include : mine.include,
          onInclude: (item) => {
            if (target) setTarget({ ...target, include: [...target.include, item] });
            else choose({ include: [...mine.include, item] });
            focusOn.current = "heading";
            askPreview();
          },
        };

  /** Plan turns (nothing is sent by it): a question split, or what still waits of the last split once more. */
  const plan = async (make: (signal: AbortSignal) => ReturnType<typeof api.bmoPlanTurns>, fromBox: boolean) => {
    if (sending || opening) return;
    latest.current++;
    const ctl = new AbortController();
    abort.current = ctl;
    setPhase({ name: "planning" });
    focusOn.current = "cancel";
    try {
      log.setConversation(await make(ctl.signal));
      if (fromBox) {
        setText("");
        setPicks([]);
      }
      setTarget(null);
      setUnfit(null);
      setPhase({ name: "idle" });
      focusOn.current = "next";
      void conversations.reload();
    } catch (e) {
      gone(e, log.id ?? undefined);
      setTarget(null);
      setPhase({ name: "error", key: "", detail: isAbort(e) ? "Planning was cancelled. Nothing was stored." : errorMessage(e) });
      focusOn.current = "input";
      if (log.id) void reload(log.id);
    } finally {
      abort.current = null;
    }
  };
  const planSplit = (of: BmoRequest) => {
    const { sendAsIs: _asIs, localFile: _local, history: _history, conversation: id, ...question } = of;
    void plan((signal) => api.bmoPlanTurns({ ...question, task: "ask", ...(id && id !== "new" ? { conversation: id } : {}) }, signal), !target);
  };
  const planRest = () => {
    if (!log.id) return;
    const id = log.id;
    void plan((signal) => api.bmoPlanRest(id, handoff ? { route: "handoff" } : {}, signal), false);
  };

  // Without an LLM (or for a line that starts with "/" and a command word) the chat is a deterministic assistant: the line goes to /api/bmo/command.
  const asCommand = !!blocked || COMMAND_LINE.test(text);
  const runCommand = async (line: string) => {
    const l = line.trim();
    if (!l || searching) return;
    // The box is emptied, which switches off the button that was pressed: the focus goes where the next line is typed.
    input.current?.focus();
    const mine = { era: log.era() };
    setCommand(mine);
    log.add({ role: "you", text: l, computed: true });
    setText("");
    setPicks([]);
    settle();
    try {
      const r = await api.bmoCommand(l);
      if (mine.era === log.era()) log.add({ role: "bmo", text: r.lines.map((x) => x.text).join("\n"), command: r, computed: true });
    } catch (e) {
      if (mine.era === log.era()) {
        // The line comes back, unless something else was typed meanwhile.
        setText((t) => (t.trim() ? t : l));
        // A preview or a run that was started meanwhile stays: the failure is then said beside it.
        if (now.current.name === "idle" || now.current.name === "error") setPhase({ name: "error", key: "", detail: errorMessage(e) });
        else notify.error(errorMessage(e));
      }
    } finally {
      setCommand((c) => (c === mine ? null : c));
    }
  };
  const askDp = () => {
    const q = text.trim();
    if (!q || searching) return;
    if (blocked) void runCommand(/^\s*\/?help\b/i.test(q) ? q : `help ${q}`);
    else if (onAskHelp) {
      onAskHelp(q);
      setText("");
      setPicks([]);
    } else void runCommand(`help ${q}`);
  };

  const addAnswer = (r: BmoRunResult, more: Partial<BmoChatMessage> = {}) => {
    if (r.output !== "text") return;
    log.add({ role: "bmo", text: r.text, answer: r.answer, model: r.model, meta: usageText(r), ...more });
  };

  /**
   * An answer of a run or of a handoff. Stored, the conversation is read again and shown (what the server masks or does not
   * keep is remembered for this tab); not stored, it stays in this tab and says why. `question`: the message put up while waiting.
   */
  const take = async (r: BmoRunResult, { hash, destination: { provider } }: BmoPreview, question: number | null) => {
    if (r.output !== "text") return;
    const stored = r.conversation;
    const turn = target?.kind === "turn" ? target : null;
    const era = log.era();
    if (stored?.stored) {
      const before = conversation?.turns.find((t) => t.hash === hash && t.answer)?.at;
      log.keepId(stored.conversation);
      const read = await reload(stored.conversation);
      // Left for another conversation while it was read: nothing of this one is put there.
      if (era !== log.era()) return void conversations.reload();
      if (read) {
        const at = read.turns.find((t) => t.n === stored.turn && t.hash === hash)?.at;
        if (at) log.setExtra(hash, { answer: r.answer, meta: usageText(r), at });
        if (question !== null) log.remove(question);
      } else {
        const local = { hash, ...(before ? { before } : {}) };
        addAnswer(r, { provider, local });
        if (question !== null) log.tag(question, local);
      }
    } else {
      const why = stored ? stored.reason : conversations.list?.problem;
      addAnswer(r, { provider, ...(why ? { notStored: why } : {}), ...(turn ? { title: turn.title } : {}) });
      if (turn) await reload(turn.conversation);
      if (era !== log.era()) return void conversations.reload();
    }
    void conversations.reload();
    setTarget(null);
    setPhase({ name: "idle" });
    focusOn.current = turn ? (turn.turn.kind === "combine" ? "input" : "next") : "lost";
  };

  const questionMessage = (p: { preview: BmoPreview; body: BmoRequest }) =>
    log.add({ role: "you", text: p.body.text ?? "", refs: (p.preview.ask?.objects ?? []).map((o) => ({ id: o.id, name: o.name })) });

  const send = async (p: { preview: BmoPreview; body: BmoRequest }) => {
    if (phase.name === "running" || opening) return;
    latest.current++;
    const ctl = new AbortController();
    abort.current = ctl;
    const turn = target?.kind === "turn" ? target : null;
    const fromBox = !target;
    const kept = { text, picks };
    const question = turn ? null : questionMessage(p);
    // A choice is for the run it was shown with: the same words typed again start without it.
    setChoices(NO_CHOICES);
    if (fromBox) {
      setText("");
      setPicks([]);
    }
    setPhase({ name: "running", preview: p.preview });
    focusOn.current = "cancel";
    try {
      await take(await api.bmoRun({ ...p.body, task: "ask", hash: p.preview.hash }, ctl.signal), p.preview, question);
    } catch (e) {
      // Not answered: the message goes back into the input, so it can be previewed and sent again.
      if (question !== null) log.remove(question);
      if (fromBox) {
        setText(kept.text);
        setPicks(kept.picks);
        pendingCaret.current = kept.text.length;
      }
      setTarget(null);
      const stale = e instanceof ApiError && e.status === 409 && e.data?.stale === true;
      const window = e instanceof ApiError && e.status === 413 && typeof e.data?.suggestedWindow === "number" ? e.data.suggestedWindow : null;
      const detail = isAbort(e)
        ? fromBox
          ? "Cancelled. Your message is back in the box; nothing was changed."
          : "Cancelled. Nothing was changed."
        : stale
          ? `The model changed since the preview. ${fromBox ? "Press Enter" : "Preview it again"} to see the new preview.`
          : `${errorMessage(e)}${window ? ` A context window of ${window.toLocaleString("en-US")} tokens may fit this model.` : ""}`;
      gone(e, p.body.conversation);
      // The turn keeps what went wrong with it.
      if (turn) await reload(turn.conversation);
      // Set before the failure is drawn, so the focus goes there with it and nothing stays pending.
      focusOn.current = turn ? "next" : "input";
      setPhase({ name: "error", key: "", detail });
    } finally {
      abort.current = null;
    }
  };
  /** A handoff answer that passed the checks: the question and the answer join the conversation (the same as a direct send). */
  const takeHandoff = (p: { preview: BmoPreview; body: BmoRequest; era: number }, r: BmoRunResult) => {
    // The conversation was left while the answer was read.
    if (p.era !== log.era()) return void conversations.reload();
    const question = target?.kind === "turn" ? null : questionMessage(p);
    setChoices(NO_CHOICES);
    if (!target) {
      setText("");
      setPicks([]);
    }
    void take(r, p.preview, question);
  };

  const running = phase.name === "running";
  const planning = phase.name === "planning";
  const waiting = running || planning;
  const needed = !target && previewShown?.preview.split?.level === "needed";
  const boxPreview = !!previewShown && !target && !asCommand;

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (popupOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = suggestions.length;
        setActive((a) => (e.key === "ArrowDown" ? (a + 1) % n : (a - 1 + n) % n));
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pick(suggestions[Math.min(active, suggestions.length - 1)]!);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setDismissedAt(mention!.start);
        return;
      }
    }
    if (e.key === "Escape" && previewShown) {
      e.preventDefault();
      e.stopPropagation();
      settle();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      // A held Enter would send the preview it has only just asked for.
      if (e.repeat || waiting || opening || searching || phase.name === "previewing") return;
      if (asCommand) void runCommand(text);
      else if (target) {
        // What is previewed is not the text in the box: Enter asks for the text's own preview.
        if (!text.trim()) return;
        setTarget(null);
        askPreview();
      } else if (previewShown) {
        if (!handoff && !needed && !isTooLarge(previewShown.preview)) void send(previewShown);
      } else preview();
    }
  };

  const syncCaret = () => setCaret(input.current?.selectionStart ?? 0);
  const warnings = resolved.tokens.filter((t) => t.status === "ambiguous" || t.status === "unknown");
  const chips = resolved.refs.map((id) => targets.find((t) => t.id === id)!).filter(Boolean);
  const tooLarge = boxPreview && isTooLarge(previewShown!.preview);
  const refused = !asCommand && !!tooMany;
  // Kept focusable (`aria-disabled`): while the preview is built, and when there is one that nothing sends.
  const submitOff = opening || searching || phase.name === "previewing" || tooLarge || refused || (boxPreview && (handoff || needed));
  const handlers = { onReveal, onOpenFile, onOpenDecision, onOpenComment, onOpenSticky, onOpenDoc };
  const empty = log.messages.length === 0 && !conversation;
  const last = conversations.list?.conversations[0];
  const open = async (id: string) => {
    if (waiting) return;
    // A preview on screen is about the conversation being left.
    settle();
    const at = latest.current;
    setOpening(true);
    try {
      const c = await api.bmoConversation(id);
      if (at !== latest.current) return;
      log.clear();
      log.setConversation(c);
      setOpening(false);
      focusOn.current = "input";
    } catch (e) {
      if (at !== latest.current) return;
      setOpening(false);
      // The list is closed, and the row that was pressed with it.
      focusOn.current = "input";
      setPhase({ name: "error", key: "", detail: errorMessage(e) });
      void conversations.reload();
    }
  };
  const remove = async (id: string) => {
    try {
      const { left } = await api.bmoDeleteConversation(id);
      if (left) notify.report(filesLeft(left));
      if (id === log.id) {
        log.clear();
        settle();
      }
    } catch (e) {
      notify.error(errorMessage(e));
    }
    await conversations.reload();
  };

  const readBack = ({ local }: BmoChatMessage) => !!local && !!conversation?.turns.some((t) => t.hash === local.hash && t.answer && t.at !== local.before);
  const localMessage = (m: BmoChatMessage) =>
    readBack(m) ? null : (
      <ChatMessage key={m.id} role={m.role}>
        {m.title && (
          <p className="bmo-turns-title">
            <strong>{m.title}</strong>
          </p>
        )}
        {m.role === "bmo" ? (
          m.command ? (
            <CommandResult result={m.command} handlers={handlers} />
          ) : m.answer ? (
            <BmoAnswer answer={m.answer} model={m.model} provider={m.provider} {...handlers} />
          ) : (
            <Markdown text={m.text} links={false} className="bmo-md" data-testid="bmo-chat-answer" />
          )
        ) : (
          <p className="bmo-msg-text">{m.text}</p>
        )}
        <RefChips refs={m.refs ?? []} onReveal={onReveal} />
        {m.meta && <p className="muted small">{m.meta}</p>}
        {m.notStored && (
          <p className="muted small" data-testid="bmo-turns-not-stored">
            Not stored: {m.notStored}
            {/* The earlier turns of the next question are the stored ones; without a store they are this tab's own. */}
            {storable && " BMO does not see this question or its answer when you ask the next one."}
          </p>
        )}
      </ChatMessage>
    );
  const lastN = conversation?.turns.at(-1)?.n ?? 0;
  // The split of the turn being previewed, for "Plan the rest again" in its card.
  const cardSplit = target?.kind === "turn" && conversation ? blocksOf(conversation).find((b) => b.kind === "split" && b.group === target.turn.split?.group) : undefined;
  const cardCanPlanRest = cardSplit?.kind === "split" && canPlanRest(conversation!, cardSplit);

  return (
    <section ref={root} className="float bmo-chat" role="region" aria-label="Ask BMO" data-testid="bmo-chat">
      <header className="bmo-chat-head">
        <strong>Ask BMO</strong>
        <span className="muted small bmo-chat-about">about {diagram ? `“${diagram.title}”` : "the model"}</span>
        <ConversationMenu
          list={conversations.list}
          error={conversations.error}
          currentId={log.id}
          busy={waiting}
          onShow={() => void conversations.reload()}
          onOpen={(id) => void open(id)}
          onDelete={remove}
        />
        <button
          className="ghost tiny"
          onClick={() => {
            log.clear();
            settle();
            input.current?.focus();
          }}
          disabled={empty || waiting}
          title="Start a new conversation"
          data-testid="bmo-chat-clear"
        >
          New
        </button>
        <button className="ghost tiny" onClick={onClose} aria-label="Close the chat" title="Close the chat" data-testid="bmo-chat-close">
          ✕
        </button>
      </header>

      <div className="bmo-chat-log" role="log" aria-live="polite" aria-label="Conversation with BMO" data-testid="bmo-chat-log">
        {empty && !log.fresh && !log.id && last && (
          <p className="small bmo-conv-last" data-testid="bmo-conv-last">
            Your last conversation: {last.title}.{" "}
            <button type="button" className="small" onClick={() => void open(last.id)} data-testid="bmo-conv-last-open">
              Open it
            </button>
          </p>
        )}
        {empty && (
          <p className="muted small bmo-chat-hint">
            {blocked
              ? "No LLM is on, so BMO answers with its commands. Anything else you type is searched."
              : "Ask about the model. Type [ to refer to an element or relationship, for example “What calls [API Application]?”. Each message is shown before it is sent."}{" "}
            Commands: <code data-testid="bmo-command-hint">{blocked ? COMMAND_HINT : SLASH_HINT}</code>
          </p>
        )}
        {conversation ? (
          <>
            {log.messages.filter((m) => m.after === 0).map(localMessage)}
            <TurnLog
              key={conversation.id}
              conversation={conversation}
              extras={log.extras}
              handlers={handlers}
              nameOf={nameOf}
              busy={waiting || opening || phase.name === "previewing"}
              previewing={!!previewShown && (!!target || !asCommand)}
              unfit={unfit?.conversation === conversation.id ? unfit.group : null}
              canAdmin={status?.canAdmin ?? false}
              askAgain={askAgainOf}
              onPreviewTurn={previewTurn}
              onPlanRest={planRest}
              after={(from, to) => log.messages.filter((m) => m.after >= from && m.after <= to).map(localMessage)}
            />
            {log.messages.filter((m) => m.after > lastN).map(localMessage)}
          </>
        ) : (
          log.messages.map(localMessage)
        )}
        {running && (
          <p role="status" className="bmo-running" data-testid="bmo-chat-running">
            <span className="spinner" aria-hidden="true" /> BMO is working…
            <button ref={cancel} className="ghost tiny" onClick={() => abort.current?.abort()} onKeyDown={noRepeat} data-testid="bmo-chat-cancel">
              Cancel
            </button>
          </p>
        )}
        {planning && (
          <p role="status" className="bmo-running" data-testid="bmo-turns-planning">
            <span className="spinner" aria-hidden="true" /> Planning the turns…
            <button ref={cancel} className="ghost tiny" onClick={() => abort.current?.abort()} onKeyDown={noRepeat} data-testid="bmo-turns-cancel">
              Cancel
            </button>
          </p>
        )}
        {searching && slow && (
          <p role="status" className="bmo-running" data-testid="bmo-chat-searching">
            <span className="spinner" aria-hidden="true" /> Searching…
          </p>
        )}
        <div ref={listEnd} />
      </div>

      {!status && !statusError && <p className="muted small">Checking BMO…</p>}
      {statusError && <p className="error-text">Could not read the BMO status: {statusError}</p>}
      {status && mode === "connect" && !showConnect && (
        <p className="small muted bmo-chat-card" data-testid="bmo-chat-connect-line">
          No LLM is connected yet.{" "}
          <button className="ghost small" onClick={() => setShowConnect(true)} data-testid="bmo-chat-connect">
            Connect an LLM
          </button>
        </p>
      )}
      {status && mode === "connect" && showConnect && (
        <div className="bmo-chat-card" data-testid="bmo-explainer">
          <ConnectLlm
            status={status}
            reason={status.canRun.reason ?? status.routeReady.reason}
            onHandoff={() => {
              setShowConnect(false);
              chose((n) => n + 1);
              // The card goes, with the button that had the focus: it goes to where the question is typed.
              input.current?.focus();
            }}
            onNotNow={() => setShowConnect(false)}
          />
        </div>
      )}
      {status && !blocked && <ConnectedLlm status={status} className="bmo-chat-card" onChange={rerouted} />}
      {status && mode !== "connect" && ((blocked && !isLlmOff(blocked)) || phase.name === "refused") && (
        <div className="bmo-chat-card">
          <Explainer status={status} reason={blocked ?? (phase.name === "refused" ? phase.detail : "")} permissions={state.permissions} />
          {phase.name === "refused" && mine.asIs && (
            <button
              onClick={() => {
                setPhase({ name: "idle" });
                chooseAsIs(undefined);
              }}
              data-testid="bmo-clear-as-is"
            >
              Clear the choice and preview again
            </button>
          )}
          {phase.name === "refused" && mine.localPick && (
            <button onClick={dropLocalPick} data-testid="bmo-local-clear">
              Do not use the picked file, and preview again
            </button>
          )}
        </div>
      )}

      {status && (
        <div className="bmo-chat-compose">
          {previewShown && (target || !asCommand) && (
            <PreviewCard
              preview={previewShown.preview}
              overId={overId}
              canAdmin={status.canAdmin}
              onSend={() => void send(previewShown)}
              onDiscard={() => {
                settle();
                input.current?.focus();
              }}
              onReveal={onReveal}
              onSendAsIs={chooseAsIs}
              localPick={mine.localPick}
              onPickLocal={chooseLocal}
              handoff={handoff ? { request: previewShown.body, onResult: (r) => takeHandoff(previewShown, r), onPreviewAgain: preview, kept: keptReplies } : undefined}
              title={target?.kind === "turn" ? target.title : target || mine.include.length ? "Ask again" : undefined}
              headingRef={heading}
              askAgain={previewAskAgain}
              onPlanRest={cardCanPlanRest ? planRest : undefined}
              split={target?.kind !== "turn" && previewShown.preview.split ? { onPlan: () => planSplit(previewShown.body) } : undefined}
            />
          )}
          {phase.name === "previewing" && phase.key === key && (target || !asCommand) && (
            <PreviewWait className="muted small" testId="bmo-chat-previewing">
              Building the preview…
            </PreviewWait>
          )}
          {phase.name === "error" && (phase.key === "" || phase.key === key) && (
            <p className="error-text small" role="alert" data-testid="bmo-chat-error">
              {phase.detail}
            </p>
          )}
          {phase.name === "error" && phase.key === key && mine.localPick && (
            <button className="small" onClick={dropLocalPick} data-testid="bmo-local-clear">
              Do not use the picked file, and preview again
            </button>
          )}
          {conversation?.turns.some((t) => t.state === "waiting") && !!text.trim() && !asCommand && (
            <p className="muted small" data-testid="bmo-turns-waiting-note">
              The turns still waiting stay in this conversation.
            </p>
          )}
          {(chips.length > 0 || warnings.length > 0) && (
            <div className="bmo-chat-chips" data-testid="bmo-chat-chips">
              {chips.map((t, i) => (
                <button
                  key={t.id}
                  className={`chip bmo-ref${i >= BMO_ASK_LIMITS.refs ? " over" : ""}`}
                  onClick={() => onReveal(t.id)}
                  title={`${t.kindLabel}${t.where ? ` ${t.where}` : ""}. Click to show it on the diagram.`}
                  data-testid={`bmo-chat-chip-${t.id}`}
                >
                  {t.name}
                </button>
              ))}
              {warnings.map((w) => (
                <span
                  key={`${w.start}`}
                  className="chip bmo-ref warn"
                  title={
                    w.status === "ambiguous" ? "More than one object has this name: type [ again and pick one from the list." : "No element or relationship has this name; it is sent as plain text."
                  }
                  data-testid="bmo-chat-warning"
                >
                  [{w.token}] {w.status === "ambiguous" ? "is ambiguous" : "not found"}
                </span>
              ))}
            </div>
          )}
          {refused && (
            <p className="error-text small" role="alert" id={refsOverId} data-testid="bmo-turns-refs-over">
              {tooMany}
            </p>
          )}
          <div className="bmo-chat-input">
            {popupOpen && (
              <ul className="bmo-mentions" role="listbox" id={listId} aria-label="Objects to refer to" data-testid="bmo-mention-list">
                {suggestions.map((t, i) => (
                  <li
                    key={t.id}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className={i === active ? "active" : undefined}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(t);
                    }}
                    onMouseEnter={() => setActive(i)}
                    data-testid={`bmo-mention-${t.id}`}
                  >
                    <span className="bmo-mention-name">{t.name}</span>
                    <span className="muted small">
                      {t.kindLabel}
                      {t.where && ` ${t.where}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <textarea
              ref={input}
              value={text}
              rows={2}
              maxLength={BMO_ASK_LIMITS.questionChars}
              placeholder={blocked ? "find, help, show, notes, decisions about… or any words to search" : "Ask about the model… type [ to refer to an object"}
              aria-label="Message to BMO"
              aria-describedby={tooLarge ? overId : refused ? refsOverId : undefined}
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-controls={popupOpen ? listId : undefined}
              aria-activedescendant={popupOpen ? `${listId}-${active}` : undefined}
              disabled={waiting}
              onChange={(e) => {
                setText(e.target.value);
                setCaret(e.target.selectionStart ?? e.target.value.length);
                setPicks((p) => keepPicks(e.target.value, p));
                if (!target) setChoices(NO_CHOICES);
                else if (phase.name === "error") settle();
                // A preview of a turn is not about this text, so typing leaves it.
                if (phase.name !== "idle" && !target) {
                  latest.current++;
                  setPhase({ name: "idle" });
                }
              }}
              onKeyDown={onKeyDown}
              onKeyUp={syncCaret}
              onClick={syncCaret}
              onSelect={syncCaret}
              data-typed={text.trim() ? "true" : undefined}
              data-testid="bmo-chat-input"
            />
          </div>
          <div className="bmo-chat-do">
            <button
              disabled={!text.trim() || waiting}
              aria-disabled={submitOff || undefined}
              aria-describedby={searching ? keysId : tooLarge ? overId : refused ? refsOverId : boxPreview && (handoff || needed) ? keysId : undefined}
              onKeyDown={noRepeat}
              onClick={() => {
                if (submitOff) return;
                if (asCommand) void runCommand(text);
                else if (boxPreview) void send(previewShown!);
                else if (target) {
                  setTarget(null);
                  askPreview();
                } else preview();
              }}
              data-testid="bmo-chat-submit"
            >
              {asCommand ? "Run" : boxPreview ? (handoff || needed ? "Previewed" : "Send") : "Preview"}
            </button>
            <button
              disabled={!text.trim() || waiting}
              aria-disabled={searching || undefined}
              aria-describedby={searching ? keysId : undefined}
              onClick={askDp}
              title={blocked ? "Search dp's own help (no LLM is on)" : "Ask an LLM about dp itself; you see the preview first"}
              data-testid="bmo-ask-dp"
            >
              Ask about dp
            </button>
            <p id={keysId} className="muted small bmo-chat-keys">
              {searching && text.trim()
                ? "Waiting for the search to finish · Shift+Enter: new line"
                : asCommand
                  ? "Enter runs the command here; nothing is sent anywhere · Shift+Enter: new line"
                  : tooLarge
                    ? "Too large to send · editing the message discards this preview · Esc discards it"
                    : needed
                      ? "Plan the turns in the card above · editing the message discards this preview"
                      : boxPreview && handoff
                        ? "Write the files in the card above · editing the message discards this preview · Esc discards it"
                        : boxPreview
                          ? "Enter sends · editing the message discards this preview · Esc discards it"
                          : "Enter previews what will be sent · Shift+Enter: new line"}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

/** A reason that is only "LLM use is off" or "connect one": the chat then works with its commands, so no explainer blocks it. */
const isLlmOff = (reason: string) => reason.startsWith(NEEDS_LLM) || /^LLM use is off/.test(reason);
