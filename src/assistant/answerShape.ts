/**
 * The shape of a cited answer, read by hand (Wave 1 the statements, Wave 11 also the answers whose statements stand under a verdict
 * or under stars): unknown fields, wrong types and too much are errors, each at its JSON pointer, in words that BMO can act on.
 * What is read comes back typed. The caller uses it only when there is no error; nothing is repaired here.
 */

import { pointer } from "../import/schema.js";
import { isObj } from "../core/util.js";
import type { BmoCite, BmoCiteKind, FieldError } from "../shared/types.js";
import { CITE_KINDS } from "./prompts.js";

export interface AnswerStatement {
  text: string;
  cites: BmoCite[];
}

export const STATEMENT_KEYS = ["text", "cites"] as const;
export const MAX_CITES = 8;
const MAX_UNKNOWNS = 10;

export class AnswerShape {
  readonly errors: FieldError[] = [];
  private readonly kinds: readonly BmoCiteKind[];
  private readonly named: readonly BmoCiteKind[];

  /**
   * `own`: the cite kinds of a template with its own. There a kind of material is let through too: it finds nothing in that prompt's
   * index, so its statement is held back, and the rest of the answer is not lost for it.
   */
  constructor(own?: readonly BmoCiteKind[]) {
    this.kinds = own ? [...own, ...CITE_KINDS] : CITE_KINDS;
    this.named = own ?? CITE_KINDS;
  }

  error(at: string, message: string): void {
    this.errors.push({ pointer: at, message });
  }

  /** Fields that are not `keys` are errors. */
  only(o: Record<string, unknown>, at: string, keys: readonly string[]): void {
    for (const k of Object.keys(o)) if (!keys.includes(k)) this.error(pointer(at, k), `Unknown field "${k}". Allowed here: ${keys.join(", ")}.`);
  }

  /** Whether the field is there; an error when it is not. */
  has(o: Record<string, unknown>, at: string, key: string): boolean {
    if (key in o) return true;
    this.error(pointer(at, key), `"${key}" is required.`);
    return false;
  }

  text(x: unknown, at: string, min: number, max: number): string {
    if (typeof x !== "string") {
      this.error(at, "Must be text (a JSON string).");
      return "";
    }
    if (x.trim().length < min) this.error(at, "Must not be empty.");
    if (x.length > max) this.error(at, `At most ${max} characters (this has ${x.length}).`);
    return x;
  }

  list(x: unknown, at: string, max: number): unknown[] {
    if (!Array.isArray(x)) this.error(at, "Must be a list.");
    else if (x.length > max) this.error(at, `At most ${max} items (this has ${x.length}).`);
    else return x;
    return [];
  }

  record(x: unknown, at: string, keys: readonly string[]): Record<string, unknown> | null {
    if (!isObj(x)) {
      this.error(at, "Must be an object.");
      return null;
    }
    this.only(x, at, keys);
    return x;
  }

  /** `more`: fields it may have besides those of a statement; the caller reads them. `min` and `max`: the characters its text may have. */
  statement(x: unknown, at: string, { more = [], min = 1, max = 2000 }: { more?: readonly string[]; min?: number; max?: number } = {}): AnswerStatement {
    const s = this.record(x, at, [...more, ...STATEMENT_KEYS]);
    if (!s) return { text: "", cites: [] };
    const text = this.has(s, at, "text") ? this.text(s.text, pointer(at, "text"), min, max) : "";
    if (!this.has(s, at, "cites")) return { text, cites: [] };
    const cites = this.list(s.cites, pointer(at, "cites"), MAX_CITES).map((c, j) => this.cite(c, pointer(pointer(at, "cites"), j)));
    return { text, cites: cites.flatMap((c) => c ?? []) };
  }

  private cite(x: unknown, at: string): BmoCite | null {
    const c = this.record(x, at, ["kind", "ref", "lines", "quote"]);
    if (!c) return null;
    const kind = this.kinds.find((k) => k === c.kind);
    if (kind === undefined) this.error(pointer(at, "kind"), `Must be one of: ${this.named.join(", ")}.`);
    const ref = this.has(c, at, "ref") ? this.text(c.ref, pointer(at, "ref"), 1, 500) : "";
    let lines: string | undefined;
    if (typeof c.lines === "string" && /^[0-9]{1,6}(-[0-9]{1,6})?$/.test(c.lines)) lines = c.lines;
    else if (c.lines !== undefined) this.error(pointer(at, "lines"), 'Must be a line or a range of lines, such as "12" or "12-20".');
    const quote = c.quote === undefined ? undefined : this.text(c.quote, pointer(at, "quote"), 0, 300);
    return kind === undefined ? null : { kind, ref, ...(lines === undefined ? {} : { lines }), ...(quote === undefined ? {} : { quote }) };
  }

  statements(x: unknown, at: string, max: number): AnswerStatement[] {
    return this.list(x, at, max).map((s, i) => this.statement(s, pointer(at, i)));
  }

  unknowns(x: unknown): string[] {
    return this.list(x, "/unknowns", MAX_UNKNOWNS).map((u, i) => this.text(u, pointer("/unknowns", i), 0, 500));
  }
}
