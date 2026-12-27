/** JSON text that cannot be read: where it goes wrong, in words that quote nothing of it. Pure, no I/O. */

export const lineOf = (text: string, pos: number): number => {
  let n = 1;
  for (let i = 0; i < pos && i < text.length; i++) if (text[i] === "\n") n++;
  return n;
};

/** Where JSON text first goes wrong (an index), by a plain recursive-descent read; the engine's own message does not always say. */
export function errorAt(t: string): number {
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

/** The lines that git writes into a file with conflicts. No line of JSON starts like this: a line break cannot stand inside a string. */
const CONFLICT = /(?<![^\n])(?:<{7}|={7}|>{7})/;

/** `JSON.parse`, with an error for a person: the engine's own message quotes the text, which not everybody who gets the error may read. */
export function parseJson(raw: string): unknown {
  // Some editors put a byte order mark at the start; it is no part of the text.
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  try {
    return JSON.parse(text);
  } catch {
    const conflict = CONFLICT.exec(text);
    if (conflict) throw new Error(`it has git conflicts, the first at line ${lineOf(text, conflict.index)} (a line that starts with ${conflict[0]}).`);
    let at: number;
    try {
      at = errorAt(text);
    } catch {
      throw new Error("it is not valid JSON."); // nested deeper than the stack is
    }
    throw new Error(`it is not valid JSON (line ${lineOf(text, at)}, column ${at - text.lastIndexOf("\n", at - 1)}).`);
  }
}
