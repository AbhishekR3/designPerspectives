/**
 * One message of a call as the testing session keeps it (RUN-06): the bytes as they travelled, and what was read from them.
 *
 * The masked, laid-out text is made each time it is asked for and never kept: it takes several times the room of the bytes. What is
 * small and asked for again and again (the watched values, the shape of the body) is read once. A changed message is a new
 * KeptMessage, so nothing that was read from the old one can be left behind.
 */

import { SAMPLE_PART } from "../core/contractFields.js";
import type { LiveShape } from "../core/contractFindings.js";
import { isProblem, sampleShape } from "../core/contractShape.js";
import { fieldReader, maskMessage, shownPath, type RawMessage } from "../core/testing.js";
import { MASK } from "../shared/secretFields.js";
import type { CallMessage } from "../shared/types.js";

export const NO_BODY = Buffer.alloc(0);
/** The most characters of a watched value. */
const VALUE_MAX = 500;
/** How many names of hidden fields stay once the bytes are gone: a long list of records has one for each, which can be more than its bytes. */
export const MASKED_KEPT = 100;
/** Headers and paths stay when a body goes. Up to this many characters of them are ordinary and do not count for the log's limit: 8 MB for 1,000 calls. */
const HEAD_FREE = 4000;

/** The text by itself: a part of a long string would keep the whole of it in memory. */
const ownText = (v: string): string => Buffer.from(v, "utf16le").toString("utf16le");

/**
 * The names and types at the top level of a JSON body, from the message as the browser may see it: never a value. A hidden value has
 * no type to compare. Null for a body that is no JSON, or too large to compare.
 */
function shapeOf(message: CallMessage): LiveShape["fields"] | null {
  if (message.bodyKind !== "json" || message.body === null) return null;
  try {
    const shape = sampleShape(JSON.stringify(JSON.parse(message.body, (_key, v: unknown) => (v === MASK ? null : v))));
    const whole = isProblem(shape) ? null : shape.whole();
    return whole && !whole.cut ? (whole.fields?.[SAMPLE_PART] ?? null) : null;
  } catch {
    return null; // nested too deeply to read again
  }
}

export class KeptMessage {
  /** The message without its text, once the bytes are gone. */
  private rest: CallMessage | null = null;
  /** Per watched field its value, null where the message has none. */
  private values: Map<string, string | null> | null = null;
  private fields: LiveShape["fields"] | null | undefined;
  /** The path as the browser may see it: of a request only. */
  readonly path: string | undefined;
  /** The characters of the headers and the path. */
  private readonly head: number;

  constructor(private message: RawMessage) {
    this.path = message.path === undefined ? undefined : shownPath(message.path);
    this.head = message.headers.reduce((n, [k, v]) => n + k.length + v.length, message.path?.length ?? 0);
  }

  /** The message as it travelled. Once the bytes are gone it has no body, no headers and no path. */
  get raw(): RawMessage {
    return this.message;
  }

  /** The bytes of the body that are in memory. */
  get bytes(): number {
    return this.message.body.length;
  }

  /** What counts for the log's limit: the body, and what the headers and the path have beyond the ordinary. */
  get size(): number {
    return this.bytes + Math.max(0, this.head - HEAD_FREE);
  }

  /** The message as the browser may see it. */
  shown(): CallMessage {
    return this.rest ?? maskMessage(this.message);
  }

  /** The values of these fields, null where there is none. */
  watched(fields: readonly string[]): ReadonlyMap<string, string | null> {
    const values = (this.values ??= new Map());
    if (fields.some((f) => !values.has(f))) this.read(fields, this.shown());
    return values;
  }

  private read(fields: readonly string[], shown: CallMessage): void {
    const values = (this.values ??= new Map());
    const valueOf = fieldReader(shown);
    for (const f of fields) {
      if (values.has(f)) continue;
      const v = valueOf(f);
      values.set(f, v === undefined ? null : ownText(v.slice(0, VALUE_MAX)));
    }
  }

  /** Forget the values of fields that nobody watches any more. */
  watchOnly(fields: ReadonlySet<string>): void {
    for (const f of [...(this.values?.keys() ?? [])]) if (!fields.has(f)) this.values?.delete(f);
  }

  /** The shape of the body, for the rule that holds live calls against the example data. */
  shape(): LiveShape["fields"] | null {
    if (this.fields === undefined) this.fields = shapeOf(this.shown());
    return this.fields;
  }

  /** Let the bytes go, and the real values with them. The watched values are read first; what is shown stays, without the text. Never throws: it runs where a reply ends. */
  drop(watched: readonly string[]): void {
    const { method, status, body } = this.message;
    let headers: CallMessage["headers"] = [];
    let masked: string[] = [];
    try {
      const shown = this.shown();
      ({ headers, masked } = shown);
      this.read(watched, shown);
    } catch {
      // The bytes go whatever is wrong with them.
    }
    this.rest = {
      ...(method === undefined ? {} : { method }),
      ...(this.path === undefined ? {} : { path: this.path }),
      ...(status === undefined ? {} : { status }),
      headers,
      body: null,
      bodyKind: body.length ? "dropped" : "none",
      bytes: body.length,
      masked: masked.slice(0, MASKED_KEPT).map(ownText),
    };
    this.message = { method, status, headers: [], body: NO_BODY };
  }
}
