/**
 * The paste box's check (Wave 25b, planned feature A4, first half): what a person pasted from their own chat app, before
 * any validator sees it. Pure, no I/O. It finds the JSON answer (one fenced block, else the outermost object in the text),
 * and when it cannot, says in plain words what is wrong: empty, cut off, no JSON in the prose, not valid JSON (with line and
 * column), several blocks, too large. Every message ends with a sentence the person can paste back to the chat app, and never
 * quotes more than one line of the reply (at most 120 characters).
 *
 * Text around a valid answer is accepted with a note: chat apps wrap the block in prose often, and the answer is what
 * is inside. The task's own validator (tasks.ts) still checks the shape; this checks only that there is one JSON answer.
 */

import { MAX_ANSWER_BYTES } from "./tasks.js";

export type PasteProblem = "empty" | "cut-off" | "prose-wrapped" | "not-json" | "several-blocks" | "too-large";

export type PasteCheck = { ok: true; json: string; notes: string[] } | { ok: false; problem: PasteProblem; message: string };

/**
 * `parts`: what the answer was asked for can be asked for in parts too (Wave 33), which is worth saying when a reply is cut off.
 * `list`: what a text answer is a list of, when that is not statements (`Task.answers`, Wave 11).
 */
export type PasteExpected = { output: "text" | "import-file" | "decision"; parts?: "level" | "labels"; list?: "results" | "ratings" };
/** What a reply to a task must hold. */
export const pasteExpectedOf = (task: { output: PasteExpected["output"]; answers?: { list: "results" | "ratings" } }): PasteExpected => ({
  output: task.output,
  ...(task.answers ? { list: task.answers.list } : {}),
});

export const PASTE_WRAPPED_NOTE = "dp read the JSON inside your reply and ignored the text around it.";
const AGAIN = "Send the whole answer again as one fenced ```json block, nothing else.";

const WHAT: Record<PasteExpected["output"], string> = {
  text: "the statements and unknowns",
  "import-file": "the answer",
  decision: "the decision",
};
const whatOf = ({ output, list }: PasteExpected): string => (list ? `the ${list} and unknowns` : WHAT[output]);

const LINE_CAP = 120;
const shown = (line: string): string => {
  const t = line.trim();
  return t.length > LINE_CAP ? `${t.slice(0, LINE_CAP)}...` : t;
};
const lineOf = (text: string, pos: number): number => {
  let n = 1;
  for (let i = 0; i < pos && i < text.length; i++) if (text[i] === "\n") n++;
  return n;
};
interface Scan {
  /** Index just after the matching close of the first value, when it closes. */
  end: number | null;
  inString: boolean;
  /** A closer that does not match the opener (the text is not cut off, it is wrong). */
  mismatch: boolean;
}

/** Walk a JSON value that starts at `from` (a `{` or `[`), counting brackets outside strings. */
function scan(text: string, from: number): Scan {
  const stack: string[] = [];
  let inString = false;
  for (let i = from; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === "]") {
      const open = stack.pop();
      if ((ch === "}" && open !== "{") || (ch === "]" && open !== "[")) return { end: null, inString: false, mismatch: true };
      if (stack.length === 0) return { end: i + 1, inString: false, mismatch: false };
    }
  }
  return { end: null, inString, mismatch: false };
}

const IN_PARTS = { level: "Ask for this level in parts instead.", labels: "Ask for the labels in parts instead." } as const;

const cutOff = (text: string, s: Scan, expected: PasteExpected, why?: string): PasteCheck => {
  const line = lineOf(text, text.trimEnd().length);
  const where = s.inString ? `it ends inside a string at line ${line}` : `it ends at line ${line} with ${why ?? "brackets still open"}`;
  return {
    ok: false,
    problem: "cut-off",
    message: `Your reply looks cut off: ${where}. ${expected.parts ? `${IN_PARTS[expected.parts]} Or say` : "Say"} to the chat app: "Your reply was cut off. ${AGAIN}"`,
  };
};

/** Where JSON text first goes wrong (an index), by a plain recursive-descent read; the engine's own message does not always say. */
function errorAt(t: string): number {
  let i = 0;
  const ws = () => {
    while (i < t.length && /[ \t\r\n]/.test(t[i]!)) i++;
  };
  const str = (): boolean => {
    i++;
    while (i < t.length) {
      const ch = t[i]!;
      if (ch === '"') return (i++, true);
      if (ch === "\n" || ch < " ") return false;
      if (ch === "\\") {
        i++;
        if (!/["\\/bfnrtu]/.test(t[i] ?? "")) return false;
        if (t[i] === "u") {
          if (!/^[0-9a-fA-F]{4}$/.test(t.slice(i + 1, i + 5))) return false;
          i += 4;
        }
      }
      i++;
    }
    return false;
  };
  const value = (): boolean => {
    ws();
    const ch = t[i];
    if (ch === '"') return str();
    if (ch === "{" || ch === "[") {
      const close = ch === "{" ? "}" : "]";
      i++;
      ws();
      if (t[i] === close) return (i++, true);
      for (;;) {
        ws();
        if (ch === "{") {
          if (t[i] !== '"' || !str()) return false;
          ws();
          if (t[i] !== ":") return false;
          i++;
        }
        if (!value()) return false;
        ws();
        if (t[i] === ",") i++;
        else if (t[i] === close) return (i++, true);
        else return false;
      }
    }
    const m = /^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(t.slice(i));
    if (!m) return false;
    i += m[0].length;
    return true;
  };
  if (!value()) return i;
  ws();
  return i;
}

/** `text` is the whole pasted reply and `offset` where the candidate starts in it, so line and column are the person's own. */
const parseError = (text: string, offset: number, candidate: string): PasteCheck => {
  const p = offset + Math.min(errorAt(candidate), Math.max(candidate.length - 1, 0));
  const line = lineOf(text, p);
  const col = p - (text.lastIndexOf("\n", p - 1) + 1) + 1;
  const offending = shown(text.split("\n")[line - 1] ?? "");
  return {
    ok: false,
    problem: "not-json",
    message: `The JSON in your reply is not valid: line ${line}, column ${col}${offending ? ` (${offending})` : ""}. Say to the chat app: "The JSON has an error at line ${line}, column ${col}. Fix it. ${AGAIN}"`,
  };
};

const tryParse = (s: string): boolean => {
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
};

interface Block {
  body: string;
  start: number;
}

/** The fenced blocks of a text (a fence is a line that starts with three backticks), and whether the last one never closes. */
function fenced(text: string): { blocks: Block[]; open: Block | null } {
  const blocks: Block[] = [];
  let open: Block | null = null;
  let pos = 0;
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (t.startsWith("```")) {
      if (open) {
        if (t === "```") {
          blocks.push({ body: text.slice(open.start, pos), start: open.start });
          open = null;
        }
      } else open = { body: "", start: pos + line.length + 1 };
    }
    pos += line.length + 1;
  }
  return { blocks, open };
}

/** Check a pasted reply. See the file's header. */
export function checkPaste(text: string, expected: PasteExpected): PasteCheck {
  if (!text.trim()) {
    return {
      ok: false,
      problem: "empty",
      message: `There is nothing to check: the box is empty. Paste the chat app's whole reply, then check it. If it has not answered yet, ask it. Say to the chat app: "Send the answer as one fenced \`\`\`json block, nothing else."`,
    };
  }
  if (Buffer.byteLength(text, "utf-8") > MAX_ANSWER_BYTES) {
    return {
      ok: false,
      problem: "too-large",
      message: `The reply is over ${Math.round(MAX_ANSWER_BYTES / 1024)} KB, more than dp reads. Say to the chat app: "Your answer is too long. Send a shorter answer: fewer items, the shortest quotes. ${AGAIN}"`,
    };
  }
  const t = text.replace(/^\uFEFF/, "");
  const { blocks, open } = fenced(t);
  const jsonish = blocks.filter((b) => /^[{[]/.test(b.body.trim()));
  const good = jsonish.filter((b) => tryParse(b.body));
  if (good.length > 1) {
    return {
      ok: false,
      problem: "several-blocks",
      message: `Your reply has ${good.length} separate JSON blocks, and dp cannot tell which one is the answer. Say to the chat app: "Send one answer only, as one fenced \`\`\`json block, nothing else."`,
    };
  }
  let candidate: string;
  let outside: string;
  let offset: number;
  const openJson = !!open && /^[{[]/.test(t.slice(open.start).trim());
  const tt = t.trim();
  let found = -1;
  /** Where the answer starts that is not one: cut off, or with an error in it. The objects inside it are no answer. */
  let broken = -1;
  if (!good.length && !jsonish.length && !openJson) {
    // Unfenced: the whole text first (a list is refused, never cut to its first object), then each line that starts an object.
    if (/^[{[]/.test(tt)) {
      try {
        if (Array.isArray(JSON.parse(tt)))
          return {
            ok: false,
            problem: "not-json",
            message: `Your reply is a list, and dp needs ${whatOf(expected)} as one JSON object, not a list. Say to the chat app: "Send one JSON object, not a list. ${AGAIN}"`,
          };
        return { ok: true, json: tt, notes: [] };
      } catch {
        /* fall through to the objects inside the text */
      }
    }
    const re = /^[ \t]*\{/gm;
    let m: RegExpExecArray | null;
    for (let n = 0; n < 50 && (m = re.exec(t)); n++) {
      const at = m.index + m[0].length - 1;
      const sc = scan(t, at);
      if (sc.end !== null && tryParse(t.slice(at, sc.end))) {
        found = at;
        break;
      }
      if (!/^\{\s*"/.test(t.slice(at))) continue; // no JSON: words in brackets
      if (broken < 0) broken = at;
      if (sc.end === null) break;
      re.lastIndex = sc.end;
    }
  }
  if (good.length === 1) {
    candidate = good[0]!.body.trim();
    offset = good[0]!.start + (good[0]!.body.length - good[0]!.body.trimStart().length);
    outside = t.replace(/```[^\n]*\n[\s\S]*?\n[ \t]*```/g, "");
  } else {
    // No block that is valid: a block that starts like JSON is the one to explain; else the first object in the text.
    let from: number;
    if (found >= 0 || broken >= 0) from = found >= 0 ? found : broken;
    else if (jsonish.length) from = jsonish[0]!.start + jsonish[0]!.body.indexOf(jsonish[0]!.body.trim()[0]!);
    else if (openJson) from = open!.start + (t.slice(open!.start).length - t.slice(open!.start).trimStart().length);
    else if (/^\[/.test(tt)) from = t.indexOf("[");
    else {
      const m = /^[ \t]*\{/m.exec(t);
      from = m ? m.index + m[0].length - 1 : t.indexOf("{");
    }
    if (from < 0) {
      if (open) return cutOff(t, { end: null, inString: false, mismatch: false }, expected, "an opening fence and no closing fence");
      return {
        ok: false,
        problem: "prose-wrapped",
        message: `There is no JSON answer in this reply: it is text only. dp needs ${whatOf(expected)} as a JSON object. Say to the chat app: "That is not the format I asked for. ${AGAIN}"`,
      };
    }
    const s = scan(t, from);
    if (s.end === null && !s.mismatch) return cutOff(t, s, expected, open && !blocks.length ? "an opening fence and no closing fence" : undefined);
    if (s.end === null) {
      const bad = t.slice(from);
      try {
        JSON.parse(bad);
      } catch {
        return parseError(t, from, bad);
      }
    }
    candidate = t.slice(from, s.end ?? undefined);
    offset = from;
    outside = t.slice(0, from) + t.slice(from + candidate.length);
  }
  try {
    JSON.parse(candidate);
  } catch {
    return parseError(t, offset, candidate);
  }
  const notes: string[] = [];
  if (outside.replace(/```[A-Za-z0-9_-]*/g, "").trim()) notes.push(PASTE_WRAPPED_NOTE);
  return { ok: true, json: candidate, notes };
}

/** The text to paste back to the chat app for a failed check (same shape as `pasteBackText` in tasks.ts). */
export const pasteProblemBack = (taskId: string, promptVersion: string, message: string): string => {
  const say = /say to the chat app: "([\s\S]*)"\.?$/i.exec(message)?.[1];
  // The empty box: nothing was wrong with an answer, so the copy-back is only the sentence for the chat app.
  if (say && message.startsWith("There is nothing to check")) return `${say}\n`;
  return `dp could not use your answer (task ${taskId}, prompt ${promptVersion}). ${say ?? message}\n`;
};

/**
 * What is wrong with a reply that an LLM gave to dp itself: the sentence of `checkPaste` (without `parts`) with nothing to say to a chat
 * app, and without "your", since nobody pasted it.
 */
export function replyProblemText({ problem, message }: Extract<PasteCheck, { ok: false }>): string {
  if (problem === "empty") return "The reply is empty.";
  // The last one is dp's own: a line of the reply that is quoted before it can hold the same words.
  return message
    .slice(0, message.lastIndexOf(" Say to the chat app: "))
    .replace(/^Your reply\b/, "The reply")
    .replace(/^The JSON in your reply\b/, "The JSON in the reply");
}
