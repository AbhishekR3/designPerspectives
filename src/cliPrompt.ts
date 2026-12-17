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

/** Read characters on a terminal without echoing them. Enter ends, Backspace deletes, Ctrl-C quits, Ctrl-D ends. */
function readHidden(prompt: string): Promise<string> {
  const stdin = process.stdin;
  return new Promise((resolve, reject) => {
    process.stderr.write(prompt);
    let value = "";
    const restore = () => {
      stdin.removeListener("data", onData);
      try {
        stdin.setRawMode(false);
      } catch {
        /* already restored */
      }
      stdin.pause();
    };
    const onData = (chunk: Buffer) => {
      for (const ch of chunk.toString("utf-8")) {
        if (ch === "\r" || ch === "\n" || ch === "\x04") {
          restore();
          process.stderr.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\x03") {
          restore();
          process.stderr.write("\n");
          process.exit(130);
        }
        if (ch === "\x7f" || ch === "\b") value = Array.from(value).slice(0, -1).join("");
        else if (ch >= " ") value += ch;
      }
    };
    try {
      stdin.setRawMode(true);
      stdin.resume();
      stdin.on("data", onData);
    } catch (e) {
      restore();
      reject(e);
    }
  });
}

/** A secret (a passphrase). With `twice` it is asked again and must match. */
export async function readSecret(prompt: string, opts: { twice?: boolean } = {}): Promise<string> {
  if (process.stdin.isTTY) {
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

/** Asks and returns true only for "yes" (one line; echoed normally). */
export async function confirmYes(prompt: string): Promise<boolean> {
  if (!process.stdin.isTTY) return (pipedLine() ?? "").trim().toLowerCase() === "yes";
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question(prompt, (a) => {
      rl.close();
      resolve(a.trim().toLowerCase() === "yes");
    });
    rl.on("close", () => resolve(false));
  });
}
