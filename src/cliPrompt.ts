/**
 * Prompts for the command line that must not echo or leave a trace: a passphrase is read from the terminal
 * (no echo) or, when input is piped, from standard input. It is never taken from an argument or an
 * environment variable, so it stays out of the shell history and the process list.
 */

import fs from "node:fs";
import readline from "node:readline";

/** One line from a piped standard input, or the next line of what is left. */
let pipedLines: string[] | null = null;
function pipedLine(): string | null {
  if (pipedLines === null) {
    let text = "";
    try {
      text = fs.readFileSync(0, "utf-8");
    } catch {
      /* no input */
    }
    pipedLines = text.split(/\r?\n/);
    if (pipedLines.length && pipedLines[pipedLines.length - 1] === "") pipedLines.pop();
  }
  return pipedLines.shift() ?? null;
}

/** What a hidden read has so far: the typed text, and an escape sequence still being read. */
export interface HiddenState {
  value: string;
  /** Characters of an escape sequence not finished yet ("" when not inside one). */
  esc: string;
}
export type HiddenResult = { done: false; quit: false; value: string } | { done: true; quit: boolean; value: string; rest: string };

/** Feed one chunk of terminal input. Enter or Ctrl-D ends (`rest` is what came after it, for the next read),
 *  Ctrl-C quits, Backspace deletes, and whole escape sequences (arrow keys, Delete, Home, ...) are skipped. */
export function feedHidden(state: HiddenState, chunk: string): HiddenResult {
  const chars = Array.from(chunk);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (state.esc) {
      state.esc += ch;
      const second = state.esc[1];
      if (state.esc.length === 2) {
        if (second !== "[" && second !== "O") state.esc = ""; // a lone ESC and one byte
      } else if (second === "O")
        state.esc = ""; // SS3: ESC O and one byte
      else if (ch >= "@" && ch <= "~")
        state.esc = ""; // CSI: parameter bytes up to a final byte
      else if (state.esc.length > 64) state.esc = "";
      continue;
    }
    if (ch === "\x1b") {
      state.esc = ch;
      continue;
    }
    if (ch === "\r" || ch === "\n" || ch === "\x04") return { done: true, quit: false, value: state.value, rest: chars.slice(i + 1).join("") };
    if (ch === "\x03") return { done: true, quit: true, value: state.value, rest: "" };
    if (ch === "\x7f" || ch === "\b") state.value = Array.from(state.value).slice(0, -1).join("");
    else if (ch >= " ") state.value += ch;
  }
  return { done: false, quit: false, value: state.value };
}

/** Bytes typed after Enter in the same chunk, kept for the next hidden read of one `readSecret` call. */
let leftover = "";

/** Read characters on a terminal without echoing them (see `feedHidden`). */
function readHidden(prompt: string): Promise<string> {
  const stdin = process.stdin;
  return new Promise((resolve, reject) => {
    process.stderr.write(prompt);
    const state: HiddenState = { value: "", esc: "" };
    const restore = () => {
      stdin.removeListener("data", onData);
      try {
        stdin.setRawMode(false);
      } catch {
        /* already restored */
      }
      stdin.pause();
    };
    const onText = (text: string): boolean => {
      const r = feedHidden(state, text);
      if (!r.done) return false;
      restore();
      process.stderr.write("\n");
      if (r.quit) process.exit(130);
      leftover = r.rest;
      resolve(r.value);
      return true;
    };
    const onData = (chunk: Buffer) => void onText(chunk.toString("utf-8"));
    try {
      stdin.setRawMode(true);
      stdin.resume();
      stdin.on("data", onData);
      if (leftover) {
        const text = leftover;
        leftover = "";
        onText(text);
      }
    } catch (e) {
      restore();
      reject(e);
    }
  });
}

/** A secret (a passphrase). With `twice` it is asked again and must match. */
export async function readSecret(prompt: string, opts: { twice?: boolean } = {}): Promise<string> {
  if (process.stdin.isTTY) {
    leftover = "";
    const first = await readHidden(prompt);
    if (opts.twice) {
      const again = await readHidden("Again: ");
      if (again !== first) throw new Error("The two entries differ.");
    }
    return first;
  }
  const first = pipedLine() ?? "";
  if (opts.twice) {
    const again = pipedLine();
    if (again !== null && again !== first) throw new Error("The two entries differ.");
  }
  return first;
}

/** Asks on a terminal, and returns the line that was typed. Null: none was (Ctrl+C or Ctrl+D); what is printed next has a line of its own then. */
export function askLine(prompt: string): Promise<string | null> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    let answered = false;
    rl.question(prompt, (a) => {
      answered = true; // before the close: its listener answers for nobody
      resolve(a);
      rl.close();
    });
    rl.on("close", () => {
      if (answered) return;
      process.stderr.write("\n");
      resolve(null);
    });
  });
}

/** Asks and returns true only for "yes" (one line; echoed normally). */
export async function confirmYes(prompt: string): Promise<boolean> {
  const said = process.stdin.isTTY ? await askLine(prompt) : pipedLine();
  return (said ?? "").trim().toLowerCase() === "yes";
}

/** Asks on a terminal, and returns true only for a "y" or a "yes". */
export async function agrees(question: string): Promise<boolean> {
  return /^y(?:es)?$/i.test((await askLine(`${question} [y/N] `))?.trim() ?? "");
}
