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

export type PasteExpected = { output: "text" | "import-file" | "decision" };

export const PASTE_WRAPPED_NOTE = "dp read the JSON inside your reply and ignored the text around it.";
const AGAIN = "Send the whole answer again as one fenced ```json block, nothing else.";

const WHAT: Record<PasteExpected["output"], string> = {
  text: "the statements and unknowns",
  "import-file": "the import file",
  decision: "the decision",
};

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

const cutOff = (text: string, s: Scan, why?: string): PasteCheck => {
  const line = lineOf(text, text.trimEnd().length);
  const where = s.inString ? `it ends inside a string at line ${line}` : `it ends at line ${line} with ${why ?? "brackets still open"}`;
  return {
    ok: false,
    problem: "cut-off",
    message: `Your reply looks cut off: ${where}. Say to the chat app: "Your reply was cut off. ${AGAIN}"`,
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

const parseError = (candidate: string): PasteCheck => {
  const p = Math.min(errorAt(candidate), Math.max(candidate.length - 1, 0));
  const line = lineOf(candidate, p);
  const col = p - (candidate.lastIndexOf("\n", p - 1) + 1) + 1;
  const offending = shown(candidate.split("\n")[line - 1] ?? "");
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
      message: `There is nothing to check: the box is empty. Paste the chat app's whole reply, then check it. If it has not answered yet, say to the chat app: "Send the answer as one fenced \`\`\`json block, nothing else."`,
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
  if (good.length === 1) {
    candidate = good[0]!.body.trim();
    outside = t.replace(/```[^\n]*\n[\s\S]*?\n[ \t]*```/g, "");
  } else {
    // No block that is valid: a block that starts like JSON is the one to explain; else the first object in the text.
    let from: number;
    if (jsonish.length) from = jsonish[0]!.start + jsonish[0]!.body.indexOf(jsonish[0]!.body.trim()[0]!);
    else if (open && /^[{[]/.test(t.slice(open.start).trim())) from = open.start + (t.slice(open.start).length - t.slice(open.start).trimStart().length);
    else {
      const m = /^[ \t]*\{/m.exec(t);
      from = m ? m.index + m[0].length - 1 : t.indexOf("{");
    }
    if (from < 0) {
      if (open) return cutOff(t, { end: null, inString: false, mismatch: false }, "an opening fence and no closing fence");
      return {
        ok: false,
        problem: "prose-wrapped",
        message: `There is no JSON answer in this reply: it is text only. dp needs ${WHAT[expected.output]} as a JSON object. Say to the chat app: "That is not the format I asked for. ${AGAIN}"`,
      };
    }
    const s = scan(t, from);
    if (s.end === null && !s.mismatch) return cutOff(t, s, open && !blocks.length ? "an opening fence and no closing fence" : undefined);
    if (s.end === null) {
      const bad = t.slice(from);
      try {
        JSON.parse(bad);
      } catch {
        return parseError(bad);
      }
    }
    candidate = t.slice(from, s.end ?? undefined);
    outside = t.slice(0, from) + t.slice(from + candidate.length);
  }
  try {
    JSON.parse(candidate);
  } catch {
    return parseError(candidate);
  }
  const notes: string[] = [];
  if (outside.replace(/```[A-Za-z0-9_-]*/g, "").trim()) notes.push(PASTE_WRAPPED_NOTE);
  return { ok: true, json: candidate, notes };
}

/** The text to paste back to the chat app for a failed check (same shape as `pasteBackText` in tasks.ts). */
export const pasteProblemBack = (taskId: string, promptVersion: string, message: string): string => {
  const say = /Say to the chat app: "([\s\S]*)"\.?$/.exec(message)?.[1];
  return `dp could not use your answer (task ${taskId}, prompt ${promptVersion}). ${say ?? message}\n`;
};
