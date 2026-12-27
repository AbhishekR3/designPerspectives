/**
 * The contract files of one version of the code (Wave 13): which of them dp may read, their texts, and what each says. What a text
 * means is contractShape.ts; which contracts there are and who uses them is contracts.ts.
 *
 * - **May dp read it?** In the order key code is asked (keyCode.ts): there is no code; the file is closed (the caller's gate, a dot path,
 *   the project's own folders), said before whether it is there; it is not there; it is a link in a git version. A file that is closed or
 *   that no code is there for is `not-checked`, never a finding. One that is gone, over MAX_BYTES or no JSON is `unreadable`.
 * - **Once.** The files are read together when the first one is asked for, each once whichever contracts name it, and a document is parsed
 *   only when its answer is not known.
 * - **Remembered.** What a text says does not change, so the answers are kept between runs by the sha256 of the text (`ContractMemo`), at
 *   most MEMO_BYTES of them: the findings are asked for after every edit. The document is not kept, it takes about 33 times the room of
 *   its text. The files themselves are read again each time: only their text says that nothing changed.
 * - **With an end.** A file made for it can take minutes to compare, and everybody waits for the one server. So each run has a time after
 *   which nothing more is looked at (`isOver`): the caller's budget, and RUN_MS_MAX for a check on the command line. What was not reached
 *   is `not-checked`, which is no "as it was".
 *
 * The fingerprint is of the text as it is, not of the masked one: a mask that changes would read as a contract that changed. No value of
 * a contract is ever given back, only names of fields, their types and paths.
 */

import { MAX_BYTES, READ_MANY_MAX_BYTES, readFiles, whyNoCode, type CodeGate, type CodeSource } from "./codeFiles.js";
import { sha256, type ContractDoc } from "./contractCanon.js";
import { contractFileProblem } from "./contractData.js";
import {
  compareShapes,
  fieldsApart,
  isProblem,
  OpenApiFile,
  readContractText,
  sampleShape,
  schemaShape,
  type ContractOperation,
  type ContractProblem,
  type ContractShape,
  type FieldList,
} from "./contractShape.js";
import type { ContractFiles } from "./impact.js";
import type { KeyCodeBudget } from "./keyCode.js";
import type { OrProblem } from "./rules/context.js";
import { withRealpathMemo } from "./util.js";
import type { ContractChange, ContractRef } from "../shared/types.js";

/** The code contract files are read from, through the caller's gate (`projectCodeGate` in src/assistant/fileGate.ts). `budget`: for an answer a page waits for. */
export interface ContractCode {
  source: CodeSource;
  gate: CodeGate;
  budget?: KeyCodeBudget;
}

/** What a contract is of, for one text: its kind, the place in it and the direction. */
export type ContractPlace = Pick<ContractRef, "kind" | "pointer" | "direction">;

/** Why nothing can be said of a contract, in words that follow the name of the file and a colon. */
export interface NoLook {
  state: "unreadable" | "not-checked";
  why: string;
  /** The file can be used, and what the contract names in it cannot. */
  inFile?: true;
  /** What the contract names is not in the file. */
  gone?: true;
}

/** What a contract is now. */
export interface Seen {
  state: "seen";
  hash: string;
  /** It refers to another file, which dp does not follow. */
  refsElsewhere: boolean;
}

/** What is different from the fields of a mark. */
export interface Difference {
  /** What breaks somebody who used all of it. */
  changes: ContractChange[];
  /** The fields that are new, gone or of another type, each as "part path". */
  apart: ReturnType<typeof fieldsApart>;
}

/** The operations of an OpenAPI file, and the paths whose operations are in another file. */
export type ContractApi = Pick<OpenApiFile, "operations" | "pathsElsewhere">;

// ------------------------------------------------------------------ what is kept between runs

/** What is kept of one text. */
interface Kept {
  /** About how many bytes it takes. */
  bytes: number;
  isKept: boolean;
  api: ContractApi | ContractProblem | null;
  looks: Map<string, Seen | NoLook>;
  differences: Map<string, Difference>;
}

const MEMO_BYTES = 8 * 1024 * 1024;
/** How long a run without a budget goes on (milliseconds). */
const RUN_MS_MAX = 60_000;
/** Why something was not looked at when the time was over. */
export const STOPPED = "dp stopped before it got to this";

/** What the contract texts said that were looked at last, by the sha256 of each. The ones that were not asked for the longest go first. */
export class ContractMemo {
  private readonly texts = new Map<string, Kept>();
  private bytes = 0;
  constructor(private readonly max = MEMO_BYTES) {}

  of(sha: string): Kept {
    const kept = this.texts.get(sha) ?? { bytes: 200, isKept: true, api: null, looks: new Map(), differences: new Map() };
    if (!this.texts.delete(sha)) this.bytes += kept.bytes;
    this.texts.set(sha, kept);
    this.makeRoom();
    return kept;
  }

  /** Something of `bytes` was added to a text. A run goes on with a text that had to go. */
  grew(kept: Kept, bytes: number): void {
    if (!kept.isKept) return;
    kept.bytes += bytes;
    this.bytes += bytes;
    this.makeRoom();
  }

  private makeRoom(): void {
    for (const [sha, kept] of this.texts) {
      if (this.bytes <= this.max) return;
      this.texts.delete(sha);
      this.bytes -= kept.bytes;
      kept.isKept = false;
    }
  }
}

const MEMO = new ContractMemo();

// ------------------------------------------------------------------ one text

/** One contract text of one run. */
export class ContractText {
  private readonly kept: Kept;
  private doc: ContractDoc | ContractProblem | null = null;
  private api: OpenApiFile | ContractProblem | null = null;

  constructor(
    private readonly text: string,
    private readonly memo: ContractMemo,
  ) {
    this.kept = memo.of(sha256(text));
  }

  private document(): ContractDoc | ContractProblem {
    return (this.doc ??= readContractText(this.text));
  }
  private openApi(): OpenApiFile | ContractProblem {
    const doc = this.document();
    return (this.api ??= isProblem(doc) ? doc : OpenApiFile.of(doc));
  }

  /** The operations of an OpenAPI file: the same list as long as the text is remembered, which who asks for the users of an endpoint counts on (`ImpactIndex`). */
  operations(): ContractApi | NoLook {
    const { kept } = this;
    if (!kept.api) {
      const api = this.openApi();
      kept.api = isProblem(api) ? api : { operations: api.operations, pathsElsewhere: api.pathsElsewhere };
      this.memo.grew(kept, isProblem(api) ? 200 : api.operations.reduce((n, op) => n + 150 + 2 * (op.path.length + op.pointer.length), 0));
    }
    return isProblem(kept.api) ? { state: "unreadable", why: kept.api.problem } : kept.api;
  }

  /** The shape of one thing in the text, with all its fields; made anew each time. */
  shape({ kind, pointer, direction }: ContractPlace): ContractShape | NoLook {
    if (kind === "sample") return seenOr(sampleShape(this.text));
    if (kind === "openapi") {
      const api = this.openApi();
      return isProblem(api) ? seenOr(api) : seenOr(api.shape(pointer ?? "", direction), true);
    }
    const doc = this.document();
    return isProblem(doc) ? seenOr(doc) : seenOr(schemaShape(doc, pointer, direction), true);
  }

  look(place: ContractPlace): Seen | NoLook {
    const key = placeKey(place);
    let look = this.kept.looks.get(key);
    if (!look) {
      const shape = this.shape(place);
      look = "state" in shape ? shape : { state: "seen", hash: shape.hash, refsElsewhere: shape.refsElsewhere };
      this.kept.looks.set(key, look);
      this.memo.grew(this.kept, 300 + 2 * key.length);
    }
    return look;
  }

  /** What is different from what a mark kept of the same thing. */
  difference(place: ContractPlace, mark: FieldList): Difference {
    const was: FieldList = { fields: mark.fields, cut: mark.cut };
    const key = `${placeKey(place)} ${sha256(JSON.stringify([was.fields, was.cut]))}`;
    let found = this.kept.differences.get(key);
    if (!found) {
      const shape = this.shape(place);
      // Compared with all of its fields: the first ones of two lists can be other fields although nothing is gone.
      const is: FieldList = "state" in shape ? {} : shape.whole();
      found = { changes: compareShapes(was, is), apart: fieldsApart(was, is) };
      this.kept.differences.set(key, found);
      const names = [...found.apart.added, ...found.apart.gone, ...found.apart.changed];
      this.memo.grew(this.kept, 300 + 2 * key.length + found.changes.length * 400 + names.reduce((n, name) => n + 50 + 2 * name.length, 0));
    }
    return found;
  }
}

const placeKey = ({ kind, pointer, direction }: ContractPlace): string => JSON.stringify([kind, pointer ?? "", direction ?? ""]);

function seenOr(shape: ContractShape | ContractProblem, inFile = false): ContractShape | NoLook {
  if (!isProblem(shape)) return shape;
  return { state: "unreadable", why: shape.problem, ...(inFile && { inFile: true as const }), ...(shape.gone && { gone: true as const }) };
}

// ------------------------------------------------------------------ the files of a version

const notChecked = (why: string): NoLook => ({ state: "not-checked", why });
const unreadable = (why: string): NoLook => ({ state: "unreadable", why });

const NO_FOLDER = "there is no code folder";

/** The contract files of one version of the code. */
export class ContractReader implements ContractFiles {
  /** Why no file is looked at, as a sentence; null when they are. */
  readonly closed: string | null;
  private readonly texts = new Map<string, ContractText | NoLook>();
  private readonly examples = new Map<string, ContractText>();
  private readonly now: () => number;
  private readonly ms: number;
  /** When the time is over; it starts anew when the files are read, so a slow disk leaves time to compare what it gave. */
  private end: number | null = null;
  /** Somebody was told that the time is over, or a file was not read because of it: then not everything was looked at. */
  isCut = false;

  /** `files`: the ones that will be asked for, which are read together. Another one is read when it is asked for. */
  constructor(
    private readonly code: OrProblem<ContractCode>,
    private wanted: readonly string[] = [],
    private readonly memo: ContractMemo = MEMO,
  ) {
    this.closed = "problem" in code ? code.problem : code.source.hasRoot ? null : (code.source.off ?? "There is no code folder.");
    const budget = "problem" in code ? undefined : code.budget;
    this.now = budget?.now ?? (() => performance.now());
    this.ms = budget?.ms ?? RUN_MS_MAX;
  }

  /** Whether the time for this run is over: nothing more is to be looked at. */
  isOver(): boolean {
    const now = this.now();
    this.end ??= now + this.ms;
    if (now < this.end) return false;
    this.isCut = true;
    return true;
  }

  /** The text of a file, or why it is not there to look at. */
  at(file: string): ContractText | NoLook {
    let text = this.texts.get(file);
    if (!text) {
      this.read([...new Set([...this.wanted, file])].filter((f) => !this.texts.has(f)));
      this.wanted = [];
      text = this.texts.get(file) ?? unreadable("it cannot be read");
    }
    return text;
  }

  /** A text that is in the model: the example data of a relationship. */
  example(text: string): ContractText {
    let known = this.examples.get(text);
    if (!known) this.examples.set(text, (known = new ContractText(text, this.memo)));
    return known;
  }

  /** The operations of an OpenAPI contract's file, or why there are none. */
  api(ref: ContractRef): ContractApi | NoLook {
    const text = ref.file === undefined ? notChecked("it names no file") : this.at(ref.file);
    return text instanceof ContractText ? text.operations() : text;
  }

  readonly operations = (ref: ContractRef): readonly ContractOperation[] | null => {
    const api = this.api(ref);
    return "state" in api ? null : api.operations;
  };

  readonly fingerprint = (ref: ContractRef): string | null => {
    const text = ref.file === undefined ? null : this.at(ref.file);
    const look = text instanceof ContractText ? text.look(ref) : null;
    return look?.state === "seen" ? look.hash : null;
  };

  private read(files: readonly string[]): void {
    const { code, texts, memo } = this;
    if ("problem" in code) {
      for (const file of files) texts.set(file, notChecked(code.problem.replace(/\.$/, "")));
      return;
    }
    const { source, budget } = code;
    withRealpathMemo(() => {
      const open: string[] = [];
      const wasCut = this.isCut;
      for (const file of files) {
        const no = whyNot(code, file);
        if (no) texts.set(file, no);
        else open.push(file);
      }
      this.end = this.now() + this.ms;
      // The texts are kept until the run is over, so there is always a limit.
      for (const [file, text] of readFiles(source, open, budget?.bytes ?? READ_MANY_MAX_BYTES)) {
        texts.set(file, text === null ? whyNoText(source, file) : new ContractText(text, memo));
        if (this.isOver()) break;
      }
      this.end = null;
      const left = open.filter((file) => !texts.has(file));
      for (const file of left) texts.set(file, notChecked(`${STOPPED} file`));
      // The time can be over with the last file: then none is left.
      this.isCut = wasCut || left.length > 0;
    });
  }
}

/** Why a file is not opened, or null when it is. */
function whyNot({ source, gate }: ContractCode, file: string): NoLook | null {
  const bad = contractFileProblem(file);
  if (bad !== null) return notChecked(`it ${bad}`);
  if (!source.hasRoot) return notChecked(whyNoCode(source) ?? NO_FOLDER);
  // Closed before missing: whether a closed file is there is not said.
  const closed = gate.closed(file);
  if (closed !== null) return notChecked(closed);
  if (source.kind(file) !== "file") return unreadable(`it is not in ${source.label}`);
  if (!gate.allows(file)) return notChecked("dp does not open this file");
  if (source.leadsTo?.(file) === null) return notChecked("it is a link, and dp does not follow one here");
  return null;
}

/** Why a file that is there gave no text. Its size is asked only now: of a git version it takes a process for each file. */
function whyNoText(source: CodeSource, file: string): NoLook {
  const size = source.sizeOf?.(file) ?? null;
  return unreadable(size !== null && size > MAX_BYTES ? `it is larger than ${MAX_BYTES / 1_000_000} MB` : "it cannot be read");
}
