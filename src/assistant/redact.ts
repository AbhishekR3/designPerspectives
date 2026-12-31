/**
 * What BMO may read, and what is hidden before anything is sent (COD-02, plan section 5 "Defences").
 *
 * `selectFiles` decides which code files may be opened for BMO at all: only files the `CodeSource` reads
 * (it confines reads to the code root, resolves symlinks and refuses the dot paths its rule closes, SEC-02), minus the
 * intake's `mustNotOpen` and `scope.exclude` globs and the import ignore list, minus a deny-list of names that
 * usually hold secrets even when they are not hidden (`*secret*`, `*.pem`, `id_rsa*`, `credentials*`, `npmrc`,
 * real `.env`-style files, ...), minus binary files. Every file it hands out is redacted.
 *
 * `redactText` replaces secret VALUES with `MASK`:
 * - PEM blocks (`-----BEGIN … -----END …`), and everything after an unterminated `-----BEGIN`;
 * - credentials in URLs (`scheme://user:pass@host`, the password may hold `/` and `@`) and in scheme-less
 *   DSNs (`user:pass@tcp(host)/db`); the path of Slack, Discord and similar webhook URLs;
 * - the value of any key that `isSecretName` says is a secret (shared/secretFields.ts), in `KEY=VALUE`, `key: value`
 *   (also YAML block scalars `key: |`, quoted and TOML triple-quoted strings that run over several lines, and
 *   the lines that continue a plain value), JSON `"key": "value"` and inline `key=value` forms;
 * - in a JSON object that names a secret in one member, the value in another (`{"name": "DB_PASSWORD", "value": "…"}`, in any
 *   order: `maskNamedValues`). The name itself is a name in a list (`{"name": "credentials", "kind": "table"}`) and no secret,
 *   in a text that is JSON as a whole and holds no other value (`isPlainData`). Any other text counts as one that may hold it;
 * - the same by name in XML (`<add key="ApiKey" value="…"/>`, `<password>…</password>`), in calls and index
 *   forms (`setRequestProperty("X-Api-Key", "…")`, `headers["x-api-key"] = "…"`, `put("password", "…")`);
 * - every value under `data:` / `stringData:` of a Kubernetes `kind: Secret` document;
 * - `_auth=`, `mysql -pXXXX`, SQL `PASSWORD '…'` and `IDENTIFIED BY '…'`;
 * - in commands, such as those of CI files: an assignment inside a line or another value (`run: API_KEY=… make`), an option
 *   named like a secret and its value (`--api-key …`, also as the next item of a list), `-p` after `login`, the password in
 *   `curl -u user:…`, what follows the scheme in `Authorization: Bearer …`, and a Dockerfile's `ENV NAME …`;
 * - the `value:` under a key named like a secret, or beside `name: API_KEY`;
 * - the value of a key that stands where another key has its value (`The login: token = …`) or in the marks of Markdown
 *   (`**token**: …`), when it looks like one (`isValueText`): there the name is often a type or a word of a sentence;
 * - the value on the line under a key with nothing behind it (`password:`, `API_KEY=`), also a quoted one that runs over lines,
 *   and what a `\` at the end of the line says goes on there. Two things under an empty `API_KEY=` are no value and stay: the
 *   next variable of the file (`LOG_LEVEL=debug`, `isNextVariable`), whose own value the other rules read, and a sign with no
 *   letter or digit (the "#" of a comment, the "-" of a list). A text behind that sign is masked when it looks like a secret
 *   (`maskBehindSigns`);
 * - token-shaped strings (`TOKEN_SHAPES`: AWS keys, GitHub, Slack, `sk-` keys), JWTs, `Bearer` tokens, long hex
 *   strings that are assigned to a constant or sit next to a secret name, and long high-entropy runs.
 * A reference is not a value and stays: `$X`, `${X}`, `${{ secrets.X }}`.
 * Every pattern is linear in the size of the text (no nested or overlapping repeats; scans that look back or
 * ahead are bounded), because the text comes from a repository.
 * Then every line is checked again with `secretLike`; a line that still looks like it holds a secret is
 * masked whole. Any failure masks the whole text (fail closed): raw text is never returned on an error.
 * Every rule reads the lines without the "\r" of a file from Windows (`redactWith` puts it back), so such a file is masked like any other.
 * Redaction keeps the line count: a value masked over several lines (a PEM block, a YAML block scalar, a string
 * that runs over lines) becomes one mask line per line, so line numbers of the redacted text are the file's own
 * (excerpts and citations number the redacted text). A result with another line count is a failure.
 * Every value masked is also an item (`items`: the line, the key name when the rule has one, the rule's kind; never the
 * value, nor any part, length or hint of it); the text is the same as without them.
 *
 * Wave 25a (COD-03): a `RedactionScope` is one prompt's build (`withRedaction`, synchronous). The redactions that see text
 * first (a code file read through the gate; an item of the pack, `redactItem`) attribute each value to its file and line,
 * or to the pack item, and let it through when the person chose to send it as it is (`sendAsIs`: those items, or "all")
 * or the project's "not a secret" list names its key (notSecret.ts). Later passes over the assembled text (`redactAgain`)
 * let through only what was let through already. A value in a hidden path (one of the few dot paths dp reads), under `.dp/`
 * or in a deny-listed name is never let through (`protectedPath`), and `redactText`, `secretIn` and the export's checks
 * are never under a scope: an import file or a decision holding a secret is still refused.
 *
 * Wave 33: `sentValues` lists what a choice let through, so that it can be taken out of an answer before that is stored.
 *
 * What it does not do: it cannot know that an ordinary word is a password (`password = "letmein"` is caught
 * by its key; `connect("db", "letmein")` and `The login: password = letmein` are not), and it does not read binary files or images at all.
 */

import { cleanRel, whyNoCode, type CodeSource } from "../core/codeFiles.js";
import { NO_DOTS } from "../core/dotPaths.js";
import { isHidden } from "../core/util.js";
import type { Intake } from "../import/intake.js";
import { compileGlob, globMatches } from "../import/globs.js";
import { ENTROPY_MIN, MASK, TOKEN_SHAPES, entropy, isColumnType, isSecretName, secretLike } from "../shared/secretFields.js";
import type { BmoMaskedItem, BmoNotMaskedItem, BmoNotSecretEntry, BmoSendAsIs, BmoSentAsIsItem } from "../shared/types.js";
import { entryMatches } from "./notSecret.js";

// ------------------------------------------------------------------ which files

/** File names never opened for BMO, even when not hidden (matched against the name, letter case ignored). */
export const DENY_NAMES = [
  "*secret*",
  "*.pem",
  "*.key",
  "*.crt",
  "*.cer",
  "*.der",
  "*.pfx",
  "*.p12",
  "*.jks",
  "*.keystore",
  "*.ppk",
  "*.kdbx",
  "*.tfstate",
  "*.tfstate.*",
  "*.tfvars",
  "terraform.tfstate*",
  "web.config",
  "appsettings*.json",
  "id_rsa*",
  "id_dsa*",
  "id_ecdsa*",
  "id_ed25519*",
  "credentials*",
  "*credentials.json",
  "npmrc",
  "_npmrc",
  "yarnrc",
  "pypirc",
  "netrc",
  "_netrc",
  "pgpass",
  "htpasswd",
  "*.htpasswd",
  "docker-config.json",
  "kubeconfig*",
];

/** Real environment files (`prod.env`, `env.local`, `env`), unless the name says it is a sample. */
const ENV_FILE = /(^|[._-])env($|[._-])/i;
const SAMPLE = /example|sample|template|dist|defaults?/i;

const DENY_GLOBS = DENY_NAMES.map((p) => compileGlob(p));

/** Why a file name is refused for BMO, or null. */
export function deniedName(rel: string): string | null {
  const name = (rel.split("/").pop() ?? rel).toLowerCase();
  const hit = DENY_NAMES.find((_, i) => globMatches(DENY_GLOBS[i]!, name));
  if (hit) return `the name matches "${hit}" (files that usually hold secrets are never sent)`;
  if (ENV_FILE.test(name) && !SAMPLE.test(name) && !/\.(py|js|ts|mjs|cjs|tsx|jsx|go|rb|java|md)$/.test(name)) return "an environment file (only samples such as .env.example-style names are sent)";
  return null;
}

export interface Excerpt {
  path: string;
  /** The redacted text. */
  text: string;
  redactions: number;
}

export interface FileSelector {
  /** Why `rel` may not be opened for BMO, or null when it may. */
  refused(rel: string): string | null;
  /**
   * Why the rules close `rel` whether or not a file is there (outside the code folder, hidden, the intake, the ignore list, a
   * deny-listed name, the project's own folders; for a link, its real path held to the same rules), or null. The answer never
   * depends on whether the file exists, so it cannot be used to find out: a link whose target is not there is judged by where
   * it points (`realFresh`), and the answer never names a link's real path.
   */
  closedBy(rel: string): string | null;
  /** The redacted text of an allowed file, or `{refused}` with the reason it is not given. */
  read(rel: string): Excerpt | { refused: string };
  /** The globs that must not be opened (intake `mustNotOpen`, `scope.exclude`, the ignore list), for the prompt. */
  readonly mustNotOpen: string[];
}

/** Why a file in the project's own folders is not opened (Wave 5a: one rule for every reader of code). */
export const OWN_FOLDER_REASON = "it is in the project's own architecture/ folder (the model and BMO's hand-off), which no reader of code opens";

/**
 * The files BMO may read, as a gate over `code`. `ignore`: the import ignore list (globs of paths "not part
 * of this system"). Candidate IDs in the list (they hold a ":") are not paths and are skipped. `own`: whether a path lies in
 * the project's own folders (`ownFolderTest` in fileGate.ts, which checks the real path too); such a file is never opened.
 */
export function selectFiles(code: CodeSource, intake: Pick<Intake, "mustNotOpen" | "scope">, ignore: string[] = [], own?: (rel: string) => boolean): FileSelector {
  const never = [
    ...intake.mustNotOpen.map((g) => ["it is in the intake's must-not-open list", g] as const),
    ...intake.scope.exclude.map((g) => ["it is excluded from the scope in the intake", g] as const),
    ...ignore.filter((g) => !g.includes(":")).map((g) => ["it is in the import ignore list", g] as const),
  ].map(([why, g]) => ({ why, glob: g, re: compileGlob(g) }));
  const include = intake.scope.include.map((g) => compileGlob(g));
  const dots = code.dots ?? NO_DOTS;
  /** The rules every path is held to: the path as given, and the path it really is once links are resolved. */
  const rulesFor = (rel: string): string | null => {
    if (!dots.file(rel)) return "it is a hidden path (a name starting with a dot) that dP does not open";
    const hit = never.find((n) => globMatches(n.re, rel));
    if (hit) return `${hit.why} ("${hit.glob}")`;
    if (include.length && !include.some((g) => globMatches(g, rel))) return "it is outside the scope given in the intake";
    return deniedName(rel);
  };
  /** The rules on the path as given (outside, the rules, the own folders). */
  const closedAsGiven = (rel: string | null): string | null => {
    if (rel === null || rel === "") return "it is outside the code folder";
    const why = rulesFor(rel);
    if (why) return why;
    return own?.(rel) ? OWN_FOLDER_REASON : null;
  };
  // A link: the file it really is must pass the same rules (a link into a closed folder or to id_rsa opens nothing). The
  // reason never names where the link points: that would name a closed file.
  const closedByLink = (rel: string): string | null => {
    const real = code.resolved?.(rel);
    if (real !== undefined && real !== null && real !== rel) {
      const viaLink = rulesFor(real);
      if (viaLink) return `it is a link, and the file it points to is closed: ${viaLink}`;
    }
    return null;
  };
  const refused = (rel0: string): string | null => {
    const rel = cleanRel(rel0);
    const why = closedAsGiven(rel);
    if (why || rel === null) return why;
    if (!code.hasRoot) return whyNoCode(code) ?? "there is no code folder";
    if (code.kind(rel) !== "file") return "it is not a readable file in the code folder";
    return closedByLink(rel);
  };
  const closedBy = (rel0: string): string | null => {
    const rel = cleanRel(rel0);
    const why = closedAsGiven(rel);
    if (why || rel === null) return why;
    return code.hasRoot ? closedByLink(rel) : null;
  };
  return {
    mustNotOpen: never.map((n) => n.glob),
    refused,
    closedBy,
    read(rel0) {
      const why = refused(rel0);
      if (why) return { refused: why };
      const rel = cleanRel(rel0)!;
      const text = code.read(rel);
      if (text === null) return { refused: "it could not be read" };
      if (text.slice(0, 8192).includes("\u0000")) return { refused: "it is a binary file" };
      const r = redactFile(rel, text);
      if (r.failed) return { refused: "redaction failed, so the file is not sent" };
      return { path: rel, text: r.text, redactions: r.count };
    },
  };
}

// ------------------------------------------------------------------ redaction

/** One masked value, by where it is (Wave 25a): never the value, nor any part, length or hint of it. */
export interface MaskItem {
  /** The line of the input text (1-based) the value starts on. */
  line: number;
  /** The key name, when the rule has one (`PASSWORD=`, a JSON key, `put("password", ...)`, `--password`). */
  key?: string;
  /** The rule: "key value", "token", "url credentials", "private key", "jwt", "bearer", "high entropy", "k8s secret", ... */
  kind: string;
}

export interface Redacted {
  text: string;
  /** How many values were replaced by MASK. */
  count: number;
  /** True when redaction failed: `text` is then empty and must not be replaced by the original. */
  failed?: boolean;
  /** Each value masked, in the order found (a value that was already MASK is not one). Empty when redaction failed. */
  items: MaskItem[];
}

/**
 * How one redaction lets a value through (Wave 25a). `decide` is asked about each value the rules would mask (one that is
 * not already MASK) and answers true to mask it. `strip`: the line the last check (`secretLike`) looks at, with the values
 * already let through masked.
 */
interface RedactPolicy {
  decide(item: MaskItem, value: string): boolean;
  strip(line: string): string;
}

/** Where an attributed redaction's text comes from: a code file (`code`), or a pack item of dp's own text. */
interface Source {
  file: string;
  /** `read:<path>` (a file read through the gate) or `item:<pack key>` (an item of the pack). */
  via: string;
  code: boolean;
  /** The text itself: how often a value stands on a line of it. */
  text: string;
  /** The file and line a line of the text stands for (an excerpt numbered `N: ...`), or the text's own. */
  lineOf?: (line: number) => { file: string; line: number; code: boolean };
}

/** One item of the "send as it is" choice. */
type Spot = Exclude<BmoSendAsIs, "all">[number];

/** How a value let through went out: the status and entry of the first place that let it through in this build. */
interface Passed {
  status: "sent" | "not-secret";
  entry?: BmoNotSecretEntry;
  /** The items of the choice that let it through, at whatever place. */
  by: ReadonlySet<Spot>;
}

interface Hit extends BmoMaskedItem {
  via: string;
  status: "masked" | "sent" | "not-secret";
  entry?: BmoNotSecretEntry;
  /** The item of the choice that names it. */
  chosen?: Spot;
  /** Only a value let through is found by several rules. The findings (`hitId`) that let this one through on its line before: they stand for it. */
  under?: readonly string[];
}

/** What a finding is listed as, whatever text it was found in. */
const hitId = (h: BmoMaskedItem): string => JSON.stringify([h.file, h.line, h.key ?? null, h.kind]);

/** What one build found and let through. */
interface BuildState {
  /** The lines of the values let through, each with how the first place holding it went out: in memory only. */
  passed: Map<string, Passed>;
  /** The same lines by the place they stand at (the text, the file and the line), each with the findings that let it through there. */
  places: Map<string, readonly { text: string; first: BmoMaskedItem }[]>;
  hits: Map<string, Hit>;
  /** By finding: the values it let through (what the choice's other items let through of them is asked once all are known). */
  values: Map<string, ReadonlySet<string>>;
}

const copyState = (s: BuildState): BuildState => ({
  passed: new Map(s.passed),
  places: new Map(s.places),
  hits: new Map(s.hits),
  values: new Map(s.values),
});

/** The lines of a value that hold something, trimmed, each with its number in the value (0: the first). */
const linesOf = (value: string): { n: number; text: string }[] =>
  value
    .split("\n")
    .map((l, n) => ({ n, text: l.trim() }))
    .filter((l) => l.text);

const unquoted = (text: string): string | undefined => /^(["'`])(.*)\1$/.exec(text)?.[2];

/** Whether `text`, a line of a value, is `whole`, one that was let through, or a part of it. Some rules take the quotes around a value and some do not. */
function isWithin(text: string, whole: string): boolean {
  if (whole.includes(text)) return true;
  const inside = unquoted(text);
  return inside !== undefined && inside.length >= SENT_MIN && whole.includes(inside);
}

/** How often a value stands on a line, with or without quotes around it. */
const timesOn = (line: string, text: string): number => line.split(unquoted(text) || text).length - 1;

/** Never let through, whatever the choice or the list says: a value in a hidden path (what dp reads of one is always masked), under `.dp/`, or in a deny-listed name. */
export function protectedPath(rel: string): boolean {
  return rel === ".dp" || rel.startsWith(".dp/") || isHidden(rel) || deniedName(rel) !== null;
}

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const cmpItem = (a: BmoMaskedItem, b: BmoMaskedItem): number => cmpStr(a.file, b.file) || a.line - b.line || cmpStr(a.key ?? "", b.key ?? "") || cmpStr(a.kind, b.kind);
const sameSpot = (s: { file: string; line: number; key?: string }, h: { file: string; line: number; key?: string }): boolean =>
  s.file === h.file && s.line === h.line && (s.key ?? null) === (h.key ?? null);

/** Items of a choice sorted, without repeats and in one key order. */
function sortedSpots(v: readonly Spot[]): Spot[] {
  const out: Spot[] = [];
  for (const s of [...v].sort((a, b) => cmpStr(a.file, b.file) || a.line - b.line || cmpStr(a.key ?? "", b.key ?? ""))) {
    if (!out.some((o) => sameSpot(o, s))) out.push({ file: s.file, line: s.line, ...(s.key !== undefined ? { key: s.key } : {}) });
  }
  return out;
}

/** `sendAsIs` in one canonical form (sorted, no repeats, fixed key order): what the hash covers. */
export const canonicalSendAsIs = (v: BmoSendAsIs): BmoSendAsIs => (v === "all" ? "all" : sortedSpots(v));

/**
 * The values a person's "send as it is" choice let through, for one use: taking them out of an answer before it is stored
 * (`answerToStore` in conversations.ts, Wave 33). In memory only: never shown, written or logged. `complete` false: dp cannot
 * list every one of them, so nothing the run gave may be stored.
 */
export interface SentValues {
  values: string[];
  complete: boolean;
}

/** Shorter values are not looked for in other text: they would be found all over it. */
const SENT_MIN = 4;
/** One unbroken value: no blank, quote or sign that stands between several values or in code (`=` only as the padding at its end). */
const ONE_VALUE = /^[^\s"'`\\,;:=&|<>(){}[\]]+={0,3}$/;
/** The first and last line of a key block. */
const PEM_LINE = /-----(?:BEGIN|END)[^-\n]{0,60}-----/g;
/** What can stand behind a value on its line and is no part of it. */
const BEHIND_VALUE = new Set([" ", "\t", "\r", ",", ";", ")", "]", "}"]);

/** A line of a value without what stands behind it, and without its quotes. */
function bareValue(line: string): string {
  let end = line.length;
  while (end > 0 && BEHIND_VALUE.has(line[end - 1]!)) end--;
  const v = line.slice(0, end).trim();
  return (/^(\\?["'`])(.*)\1$/.exec(v)?.[2] ?? v.replace(/^(?:"{1,3}|'{1,3}|`)/, "").replace(/(?:"{1,3}|'{1,3}|`)$/, "")).trim();
}

/** The text a base64 value stands for (a Kubernetes secret, `Basic` credentials: a model reads it), or null when it is none. */
function base64Text(v: string): string | null {
  if (v.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) return null;
  const t = Buffer.from(v, "base64").toString("utf-8");
  return t && !t.includes("\ufffd") && /^(?:\s|[^\p{C}])+$/u.test(t) ? t.trim() : null;
}

/** `user:password`, as an address and `Basic` credentials hold it: the password, and a user name so long that it is a token; each as written and decoded. */
function credentialParts(pair: string): string[] | null {
  const colon = pair.indexOf(":");
  const user = colon < 0 ? pair : pair.slice(0, colon);
  const password = colon < 0 ? "" : pair.slice(colon + 1);
  const parts = [password, ...(password === "" || user.length >= 16 ? [user] : [])].filter(Boolean);
  if (!parts.length || parts.some((x) => x.length < SENT_MIN)) return null;
  return parts.flatMap((x) => {
    try {
      return [x, decodeURIComponent(x)];
    } catch {
      return [x]; // a "%" that encodes nothing
    }
  });
}

/**
 * The texts that give away `value`, which a rule of kind `kind` found and a choice let through; null when that cannot be told.
 * A rule often takes more than the secret (the rest of a line, a call, a comment behind it), and an answer repeats only the
 * secret: so each line must be one unbroken value, with or without quotes. A passphrase of several words, a connection string or
 * an expression is not, nor is a value too short to be looked for.
 */
function sentParts(kind: string, value: string): string[] | null {
  if (kind === "secret-looking line") return null;
  if (kind === "url credentials" || kind === "connection string") return credentialParts(value);
  if (kind === "webhook url") return [value, ...value.split(/[/?&=]/).filter((x) => x.length >= 16)];
  const key = value.includes("-----BEGIN");
  const out: string[] = [];
  for (const line of key ? value.replace(PEM_LINE, "\n").split(/\\r|\\n|\n/) : value.split("\n")) {
    const v = bareValue(line);
    if (!v) continue;
    if (v.length < SENT_MIN || !ONE_VALUE.test(v)) return null;
    out.push(v);
    const plain = key ? null : base64Text(v);
    if (plain === null) continue;
    const inside = plain.includes(":") ? credentialParts(plain) : plain.length >= SENT_MIN && ONE_VALUE.test(plain) ? [plain] : null;
    if (!inside) return null;
    out.push(...inside);
  }
  return out;
}

/** What one prompt's build masked and let through, for the preview (only what the prompt holds). */
export interface MaskReport {
  masked: BmoMaskedItem[];
  sentAsIs: BmoSentAsIsItem[];
  notMasked: BmoNotMaskedItem[];
  /** Items of `sendAsIs` that are not masked items of this prompt. */
  unknown: Spot[];
}

/**
 * The redaction of one prompt's build (Wave 25a): the person's "send as it is" choice and the project's "not a secret" list,
 * and what each attributed redaction masked or let through. The values let through are kept in memory for this build only
 * (so the later passes over the assembled text, which must change nothing, let the same values through), in a private
 * field: never shown, never written, never part of a report (`sentValues` gives those of the choice, only to hide them in an
 * answer that is stored). Everything else is masked as before.
 */
export class RedactionScope {
  readonly sendAsIs: BmoSendAsIs | null;
  readonly notSecret: readonly BmoNotSecretEntry[];
  readonly notSecretProblem: string | null;
  #now: BuildState = { passed: new Map(), places: new Map(), hits: new Map(), values: new Map() };
  /** What the choice let through in any build of this scope (`sentValues`), and whether one of them could not be taken apart. */
  #sent = new Set<string>();
  #sentUnknown = false;
  /** The state before the first build of this scope (what reading the plan's inputs left), restored at the start of every build. */
  #base: BuildState | null = null;

  constructor(o: { sendAsIs?: BmoSendAsIs | null; notSecret?: readonly BmoNotSecretEntry[]; notSecretProblem?: string | null } = {}) {
    this.sendAsIs = o.sendAsIs ? canonicalSendAsIs(o.sendAsIs) : null;
    this.notSecret = o.notSecret ?? [];
    this.notSecretProblem = o.notSecretProblem ?? null;
  }

  /**
   * Start one build of the prompt (Wave 25a): every build of a plan starts from the same state, so the same plan built twice
   * (the preview, then the run or the handoff written) gives the same bytes and the same lists. The first build keeps the
   * state it finds (the hits and the values let through while the plan read its inputs: the code files read through the
   * gate); every later build starts again from it.
   */
  beginBuild(): void {
    if (!this.#base) this.#base = copyState(this.#now);
    else this.#now = copyState(this.#base);
  }

  /**
   * How the value went out when every line of it lies inside a value already let through in this build, else null; with every
   * item of the choice that let one of those through (`by`).
   */
  #coveredBy(value: string): Passed | null {
    const { passed } = this.#now;
    if (!passed.size) return null;
    let first: Passed | null = null;
    const by = new Set<Spot>();
    for (const { text } of linesOf(value)) {
      let found: Passed | null = null;
      for (const [x, how] of passed) {
        if (!isWithin(text, x)) continue;
        found ??= how;
        for (const s of how.by) by.add(s);
      }
      if (!found) return null;
      first ??= found;
    }
    return first && { ...first, by };
  }

  /**
   * Remember a value let through, and how, at the places its lines stand at (`placeOf`; `lineAt`: the text of that line). Gives
   * the findings that had let it through there before (`Hit.under`): all of it, or, for a finding under the same key, a part of
   * it (a rule can take more of a line than another). A value that stands on the line more often than findings are listed for it
   * may be another one, with a key of its own: it is no such finding, so it keeps its own row. Undefined when `hit` is the first
   * or one of them.
   */
  #pass(value: string, how: Passed, hit: BmoMaskedItem, placeOf: (n: number) => string, lineAt: (n: number) => string): readonly string[] | undefined {
    const { passed, places } = this.#now;
    const under = new Set<string>();
    const id = hitId(hit);
    for (const { n, text } of linesOf(value)) {
      const was = passed.get(text);
      passed.set(text, was ? { ...was, by: new Set([...was.by, ...how.by]) } : how);
      const place = placeOf(n);
      const here = places.get(place) ?? [];
      const holding = here.filter((x) => isWithin(text, x.text)).map((x) => x.first);
      const ids = new Set(holding.map(hitId));
      // Two rules can name one place in two ways (`--password`, `PASSWORD`), or without a key: that is one place, not two.
      const names = new Set(holding.map((x) => (x.key ?? "").replace(/^-+/, "").toLowerCase()));
      const times = timesOn(lineAt(n), text);
      // Not found as it stands (it was written with escapes): only findings that cannot have two keys are one.
      const known = times > 0 || holding.every((x) => x.key === undefined || hit.key === undefined || x.key === hit.key);
      const one = ids.has(id)
        ? hit
        : (here.find((x) => sameSpot(x.first, hit) && (isWithin(text, x.text) || text.includes(x.text)))?.first ?? (known && names.size >= Math.max(times, 1) ? holding[0]! : hit));
      if (!here.some((x) => x.text === text && hitId(x.first) === hitId(one))) places.set(place, [...here, { text, first: one }]);
      under.add(hitId(one));
    }
    return under.has(id) || !under.size ? undefined : [...under];
  }

  /** `numbered`: the value comes from an excerpt, whose lines start with their number. */
  #noteSent(kind: string, value: string, numbered: boolean): void {
    const parts = sentParts(kind, numbered ? value.replace(/\n\d+: /g, "\n") : value);
    if (parts) for (const p of parts) this.#sent.add(p);
    else this.#sentUnknown = true;
  }

  /**
   * What the "send as it is" choice let through, in every build of this scope so far (more than one build may have let through is
   * harmless: more is then hidden). `complete` is false when dp cannot list it all: the choice "all" (the later passes over the
   * assembled text let everything through and record nothing), a value that cannot be told from the text around it
   * (`sentParts`), or a choice whose prompt was not built yet. A value the project's "not a secret" list let through is none.
   */
  sentValues(): SentValues {
    if (this.sendAsIs === null) return { values: [], complete: true };
    return { values: [...this.#sent], complete: this.sendAsIs !== "all" && !this.#sentUnknown && this.#base !== null };
  }

  /** The line as it reads with the values let through masked, so the last check sees what it sees when none is let through. */
  #strip(line: string): string {
    let out = line;
    // Short parts are not taken out of other lines: removing one or two characters could hide a real secret from the check.
    for (const p of this.#now.passed.keys()) if (p.length >= 4) out = out.split(p).join(MASK);
    return out;
  }

  #status(file: string, line: number, item: MaskItem, code: boolean): Pick<Hit, "status" | "entry" | "chosen"> {
    if (code && protectedPath(file)) return { status: "masked" };
    if (item.key !== undefined) {
      const entry = this.notSecret.find((e) => entryMatches(e, file, item.key!));
      if (entry) return { status: "not-secret", entry };
    }
    if (this.sendAsIs === "all") return { status: "sent" };
    const chosen = this.sendAsIs?.find((s) => sameSpot(s, { file, line, ...(item.key !== undefined ? { key: item.key } : {}) }));
    return chosen ? { status: "sent", chosen } : { status: "masked" };
  }

  /**
   * The policy of a redaction whose text comes from `src`: each would-be mask is decided and recorded. A value that another
   * place let through already goes out here too (the later passes over the assembled text must change nothing), so this
   * place is recorded with the status of the place that let it through (sent as it is, or not a secret, with that entry),
   * unless its own choice or entry lets it through anyway: every place a value goes out unmasked is listed, once. (A value that
   * is masked is found by one rule, one that stays in the text by every rule that knows its form: `Hit.under`.) A protected code
   * path is masked whatever another place let through, in the last check of its lines (`strip`) too.
   */
  policy(src: Source): RedactPolicy {
    const closed = src.code && protectedPath(src.file);
    let lines: string[] | null = null;
    return {
      decide: (item, value) => {
        const placeOf = (line: number) => (src.lineOf ? src.lineOf(line) : { file: src.file, line, code: src.code });
        const at = placeOf(item.line);
        const { chosen, ...own } = this.#status(at.file, at.line, item, at.code);
        let { status, entry } = own;
        const over = status === "masked" && !(at.code && protectedPath(at.file)) ? this.#coveredBy(value) : null;
        if (over) ({ status, entry } = over);
        const hit: Hit = {
          file: at.file,
          line: at.line,
          ...(item.key !== undefined ? { key: item.key } : {}),
          kind: item.kind,
          via: src.via,
          status,
          ...(entry ? { entry } : {}),
          ...(chosen ? { chosen } : {}),
        };
        if (status !== "masked") {
          const id = hitId(hit);
          this.#now.values.set(id, new Set([...(this.#now.values.get(id) ?? []), value]));
          const by = chosen ? new Set([chosen]) : (over?.by ?? new Set<Spot>());
          hit.under = this.#pass(
            value,
            { status, ...(entry ? { entry } : {}), by },
            hit,
            (n) => {
              const p = placeOf(item.line + n);
              return JSON.stringify([src.via, p.file, p.line]);
            },
            (n) => (lines ??= src.text.split("\n"))[item.line + n - 1] ?? "",
          );
        }
        this.#now.hits.set(JSON.stringify([hit.via, hitId(hit)]), hit);
        if (status === "sent") this.#noteSent(item.kind, value, src.lineOf !== undefined);
        return status === "masked";
      },
      strip: (line) => (closed ? line : this.#strip(line)),
    };
  }

  /** The policy of a pass over text that was redacted already (an assembled block): only the values let through stay; nothing is recorded. */
  again(): RedactPolicy {
    return { decide: (_item, value) => !(this.sendAsIs === "all" || this.#coveredBy(value) !== null), strip: (line) => this.#strip(line) };
  }

  /**
   * What the prompt holds: the hits of the pack items it placed (`placed`, the pack's keys) and of the file lines it sent
   * (`files`: path, first line, line count), sorted and without repeats; and the items of `sendAsIs` none of them matched.
   * A value on a line is one item before and after it is let through: what more rules found of it then is under that item, and
   * an item of the choice that names one of those stands `with` it.
   */
  report(placed: ReadonlySet<string>, files: readonly { path: string; first?: number; lines: number }[]): MaskReport {
    const inPrompt = (h: Hit): boolean => {
      if (h.via.startsWith("item:")) return placed.has(h.via.slice(5));
      const p = h.via.slice(5);
      return files.some((f) => f.path === p && h.line >= (f.first ?? 1) && h.line < (f.first ?? 1) + f.lines);
    };
    const found = [...this.#now.hits.values()].filter(inPrompt);
    const asListed = (h: Hit, id: string): string => `${h.status} ${id}`;
    const listed = new Set(found.map((h) => asListed(h, hitId(h))));
    const more = new Map<string, Spot[]>();
    const hits = found.filter((h) => {
      if (!h.under?.every((id) => listed.has(asListed(h, id)))) return true;
      if (h.chosen) for (const id of h.under) more.set(id, [...(more.get(id) ?? []), h.chosen]);
      return false;
    });
    const uniq = <T extends BmoMaskedItem>(xs: T[]): T[] => {
      const out: T[] = [];
      for (const x of [...xs].sort(cmpItem)) if (!out.length || cmpItem(out[out.length - 1]!, x) !== 0) out.push(x);
      return out;
    };
    const plain = (h: Hit): BmoMaskedItem => ({ file: h.file, line: h.line, ...(h.key !== undefined ? { key: h.key } : {}), kind: h.kind });
    const unknown = this.sendAsIs === null || this.sendAsIs === "all" ? [] : this.sendAsIs.filter((s) => !found.some((h) => h.status === "sent" && sameSpot(s, h)));
    const sent = uniq(hits.filter((h) => h.status === "sent").map(plain)).map((x): BmoSentAsIsItem => {
      const id = hitId(x);
      const letBy = [...(this.#now.values.get(id) ?? [])].flatMap((v) => [...(this.#coveredBy(v)?.by ?? [])]);
      const others = [...letBy, ...(more.get(id) ?? [])].filter((s) => !sameSpot(s, x));
      return others.length ? { ...x, with: sortedSpots(others) } : x;
    });
    return {
      masked: uniq(hits.filter((h) => h.status === "masked").map(plain)),
      sentAsIs: sent,
      notMasked: uniq(hits.filter((h) => h.status === "not-secret").map((h) => ({ ...plain(h), entry: h.entry! }))),
      unknown,
    };
  }
}

/** The scope of the build being run (synchronous: set by `withRedaction` around one build), or null. */
let active: RedactionScope | null = null;

/**
 * One build of a prompt (`task.build`) under `scope`: `withRedaction` after `beginBuild`, so every build of a plan starts
 * from the same state. Reading a plan's inputs is not a build: it runs under `withRedaction` alone.
 */
export function buildWithRedaction<T>(scope: RedactionScope | null | undefined, fn: () => T): T {
  scope?.beginBuild();
  return withRedaction(scope, fn);
}

/** Run `fn` (synchronous) with `scope` as the build's redaction; without a scope, `fn` runs as it would. */
export function withRedaction<T>(scope: RedactionScope | null | undefined, fn: () => T): T {
  if (!scope) return fn();
  const prev = active;
  active = scope;
  try {
    return fn();
  } finally {
    active = prev;
  }
}

/** A code file read for BMO: masked items carry its path and the file's own line numbers. */
function redactFile(rel: string, text: string): Redacted {
  return redactWith(text, active?.policy({ file: rel, via: `read:${rel}`, code: true, text }));
}

/**
 * One item of a context pack (`key`, `kind`, `path`). A file excerpt, a doc section or an attachment (numbered `N: ...` with the
 * file's own line numbers) was masked when the whole file was read, which said what its names are: a value found only now is
 * attributed to the file and that line.
 */
export function redactItem(item: { key: string; kind: string; path?: string }, text: string): Redacted {
  if (!active) return redactText(text);
  if (item.kind === "attachment") {
    // An attached text file (Wave 16a), numbered `N: ...` with its own line numbers: masked items carry the item's key and
    // the file's line (its title line counts as line 0), as `redactAttachmentText` gave them when the file was read.
    const nums = text.split("\n").map((l) => /^(\d+): /.exec(l)?.[1]);
    return redactWith(
      text,
      active.policy({ file: item.key, via: `item:${item.key}`, code: false, text, lineOf: (n) => ({ file: item.key, line: nums[n - 1] ? Number(nums[n - 1]) : 0, code: false }) }),
      true,
    );
  }
  if ((item.kind === "file" || item.kind === "doc") && item.path) {
    const nums = text.split("\n").map((l) => /^(\d+): /.exec(l)?.[1]);
    const p = item.path;
    return redactWith(
      text,
      active.policy({
        file: item.key,
        via: `item:${item.key}`,
        code: false,
        text,
        lineOf: (n) => (nums[n - 1] ? { file: p, line: Number(nums[n - 1]), code: true } : { file: item.key, line: n, code: false }),
      }),
      true,
    );
  }
  return redactWith(text, active.policy({ file: item.key, via: `item:${item.key}`, code: false, text }));
}

/**
 * The contents of an attached text file as read for BMO (Wave 16a), before its lines are numbered, so the rules that read a
 * line from its start (`KEY=value`, `key: value`) see the file as it is. `key` is the item's pack key (`attachment:<sha256>`):
 * masked items carry it and the file's own line numbers, and count for the prompt when that item is placed.
 */
export function redactAttachmentText(key: string, text: string): Redacted {
  return redactWith(text, active?.policy({ file: key, via: `item:${key}`, code: false, text }));
}

/** Text that was redacted item by item already (an assembled block): the values this build let through stay. */
export function redactAgain(text: string): Redacted {
  return redactWith(text, active?.again(), true);
}

/** A reference in a CI file: `${{ secrets.X }}`, also with a fallback (`${{ inputs.token || github.token }}`). One with a quoted text in it is a value. */
const CI_REF_SRC = "\\$\\{\\{\\s{0,8}NAME(?:\\s{0,4}\\|\\|\\s{0,4}NAME){0,4}\\s{0,8}\\}\\}".replaceAll("NAME", "[A-Za-z_][\\w-]{0,60}(?:\\.[\\w-]{1,80}){1,6}");
const CI_REF = new RegExp(`^${CI_REF_SRC}$`);
/** A value that names no secret: empty, a placeholder, a reference to a variable, or a type name. */
const SAFE_VALUE =
  /^(|<[^>]*>|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|\{\{\s*[\w.]+\s*\}\}|\*+|x{3,}|•+|\.\.\.|changeme|example|redacted|none|null|nil|undefined|true|false|required|optional|string|str|number|int|integer|boolean|bool|bytes|any|unknown|secretstr|\[\]|\{\}|""|'')$/i;

const BEARER = /\b(Bearer|Basic|Token)(\s+)[A-Za-z0-9._~+/-]{12,}=*/g;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const TOKENS = TOKEN_SHAPES.filter(([re]) => !re.source.includes("BEGIN")).map(([re]) => new RegExp(re.source, "g"));
const RUN = /[A-Za-z0-9+=_-]{32,}/g;

/** `scheme://` and what follows it up to a space, quote or bracket: the part with credentials is cut out of this by hand. */
const URL_REST = /\b([a-z][a-z0-9+.-]{1,20}:\/\/)([^\s'"<>`]*)/gi;
/** Webhook URLs whose path is the credential (Slack, Discord, Teams, Zapier, Google Chat). */
const WEBHOOK =
  /\b(https?:\/\/(?:hooks\.slack\.com\/(?:services|workflows|triggers)|(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/(?:v\d{1,2}\/)?webhooks|[a-z0-9.-]{1,80}\.webhook\.office\.com\/webhook[a-z0-9]{0,3}|outlook\.office\.com\/webhook|hooks\.zapier\.com\/hooks\/catch|chat\.googleapis\.com\/v1\/spaces)\/?)[^\s'"<>`]+/gi;
const DSN_HOST = /@(?:tcp|unix|pipe|memory|cloudsql|udp)\(/g;
/** An npm registry login: `//host/:_auth=BASE64`. */
const NPM_AUTH = /(?<![A-Za-z0-9])(_auth\s*=\s*)(\S+)/g;
/** SQL: `PASSWORD '…'`, `PASSWORD = '…'`, `IDENTIFIED BY '…'`, `IDENTIFIED WITH plugin BY '…'`. */
const SQL_PASSWORD =
  /(?<![\w"'`.])(PASSWORD|IDENTIFIED[ \t]{1,4}BY|IDENTIFIED[ \t]{1,4}WITH[ \t]{1,4}\w{1,40}[ \t]{1,4}(?:BY|AS))([ \t]{1,4}|[ \t]{0,4}=[ \t]{0,4})('(?:[^'\\\n]|\\.|''){1,200}'|"(?:[^"\\\n]|\\.){1,200}")/gi;
const MYSQL_P = /(^|[ \t])(-p)([^\s-]\S{0,200})/g;
const MYSQL_WORD = /\bmysql(?:dump|admin|sh)?\b/i;
/** `("password", "value")`, `.put("password", "value")`, `headers["x-api-key"] = "value"`. */
const KEYED_VALUE = /(["'])([A-Za-z_][A-Za-z0-9_.-]{0,80})\1(\s{0,4}(?:,|\]\s{0,4}:?=|\)\s{0,4}=)\s{0,4})("(?:[^"\\\n]|\\.){0,500}"|'(?:[^'\\\n]|\\.){0,500}')/g;
/** What stands behind a quoted text that is a key: a colon, also behind a short comment. */
const KEY_BEHIND = /^\s{0,8}(?:\/\*[^*]{0,50}\*\/\s{0,8})?:/;
/** The last word of a key whose value can be the secret that another member of the object names: `value`, `defaultValue`; not `dataType`. */
const VALUE_WORDS = new Set([
  "value",
  "values",
  "val",
  "v",
  "default",
  "content",
  "contents",
  "data",
  "raw",
  "plain",
  "plaintext",
  "cleartext",
  "payload",
  "literal",
  "example",
  "examples",
  "current",
]);
/** `value` in front of one of these says something about a value (`valueFrom`, `valueType`); in front of any other word it is one (`valueString`). */
const ABOUT_VALUE = new Set(["from", "type", "ref", "format", "name", "id", "kind", "unit", "count", "length", "label", "description"]);
/** A name that can say what a secret is: a word, or a path (`/prod/db/password`). */
const NAME = /^[A-Za-z_/][A-Za-z0-9_./-]{0,80}$/;
/** What stands for no value. */
const NO_VALUE = /^(?:true|false|null|none|nil|undefined|\{\s*\}|\[\s*\])?$/i;
const isNothing = (v: string): boolean => isSafe(v) || NO_VALUE.test(v.trim());
/** A word of a text that can be a key. */
const KEY_IN_TEXT = /[A-Za-z_][\w.-]*/g;
/** What stands behind a word in plain words: nothing, or a blank and the next word; not `value: x`, `value[0]=x`, `value += x` or `value 5`. */
const PROSE_BEHIND = /^(?:'s)?[.,;)]?(?:$| (?:& )?(?=[\p{L}(]))/u;
/** A quote as other formats write it. */
const QUOTE_WRITTEN = /(?<!\\)\\+u0022|%22|&(?:quot|#34|#x22);/gi;
/** The tokens of a text that is JSON; the key of a member with its colon. */
const JSON_TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|[{}[\]]|[^\s{}[\]:,"]+/g;
const NUMBER = /\d[\w.]*/y;
const WORD = /[\w$]+/y;
/** An XML start tag, at most 2000 characters, and its attributes. */
const XML_TAG = /<[A-Za-z][^<>]{0,2000}>/g;
const XML_ATTR = /(?<![A-Za-z0-9_:.])(?<![A-Za-z0-9_:.]-)([A-Za-z_][\w:.-]{0,60})\s{0,4}=\s{0,4}("[^"]{0,1000}"|'[^']{0,1000}')/g;
const XML_KEY_ATTR = /^(key|name|id|setting|param|variable|var|property|prop)$/i;
const XML_ELEMENT = /<([A-Za-z_][\w:.-]{0,80})(?:\s[^<>]{0,200})?>([^<>]{1,500})<\/\1>/g;
/** A hex string of 32 or more digits assigned to a name (`HMAC = "9f86…"`, `"salt": "…"`). */
const HEX_ASSIGN = /(?<![A-Za-z0-9_.])(?<![A-Za-z0-9_.]-)([A-Za-z_][A-Za-z0-9_.-]{0,80})(["'`]?)([ \t]{0,4}[:=][ \t]{0,4})(["'`]?)([0-9a-fA-F]{32,})\4(?![0-9A-Za-z])/g;
const HEX_RUN = /(?<![0-9A-Za-z])[0-9a-fA-F]{32,}(?![0-9A-Za-z])/g;
/** Words that say a hex string is a digest or an id, not a key. */
const HASHY = new Set([
  "sha",
  "sha1",
  "sha256",
  "sha384",
  "sha512",
  "md5",
  "commit",
  "hash",
  "checksum",
  "digest",
  "etag",
  "rev",
  "revision",
  "id",
  "uuid",
  "guid",
  "integrity",
  "tag",
  "fingerprint",
  "thumbprint",
]);

/** `key = value` / `key: value` at the start of a line (env files, YAML, INI, code declarations); the value is the rest of the line. */
const LINE_ASSIGN = /^(\s*(?:-\s+)?(?:export\s+)?(?:(?:const|let|var|val|final|static|private|public|protected|readonly)\s+)*)(["']?)([A-Za-z_][A-Za-z0-9_.-]{0,80})\2(\s*[:=]\s*)(.*)$/;
/** A list entry that names a secret (`- name: DB_PASSWORD`); its `value:` line follows. */
const NAMED_ENTRY = /^\s*(?:-\s+)?(?:name|key)\s*:\s*["']?([A-Za-z_][A-Za-z0-9_.-]*)["']?\s*$/;
const VALUE_LINE = /^\s*(?:-\s+)?(["']?)value\1\s*:\s*(\S)/;
/** Dockerfile: `ENV NAME value`; the value is the rest of the line. */
const DOCKER_ENV = /^(\s*(?:ONBUILD\s+)?(?:ENV|ARG)\s+([A-Za-z_]\w{0,80})\s+)([^\s=].*)$/i;
/** Reading a variable from the environment by name: the name is useful and holds no secret. */
const ENV_REF_SRC =
  "process\\.env\\.[A-Za-z_]\\w*|process\\.env\\[[\"'][A-Za-z_]\\w*[\"']\\]|os\\.environ\\[[\"'][A-Za-z_]\\w*[\"']\\]|os\\.environ\\.get\\([\"'][A-Za-z_]\\w*[\"']\\)|os\\.getenv\\([\"'][A-Za-z_]\\w*[\"']\\)|import\\.meta\\.env\\.[A-Za-z_]\\w*";
const ENV_REF = new RegExp(`^(${ENV_REF_SRC})[,;]?$`);
/** What the last check does not look at: references. */
const REFS = new RegExp(`${ENV_REF_SRC}|${CI_REF_SRC}`, "g");
const ENV_REF_AT = new RegExp(`^(${ENV_REF_SRC})`);
/** Inline `key=value`, `key: value`, `"key": "value"` anywhere in a line; the value is one quoted string or one run. */
const INLINE_ASSIGN =
  /(?<![A-Za-z0-9_.])(?<![A-Za-z0-9_.]-)(["']?)([A-Za-z_][A-Za-z0-9_.-]{0,80})\1(\s*[:=]\s*)(\$\{\{[^{}\n]{0,200}\}\}|(?:<[^<>\n]{0,80}>|\{\{[^}\n]{0,80}\}\}|\$\{[^}\n]{0,80}\})(?=[\s,;"'`)}\]]|$)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`\n]*`|[^\s,;&)}\]"'`]+)/g;

/** `NAME=value` with no space around the `=`, wherever it is: INLINE_ASSIGN sees none inside the value of another key (`run: API_KEY=… make`). Its groups are those of INLINE_ASSIGN. */
const TIGHT_ASSIGN =
  /(?<![A-Za-z0-9_.])(?<![A-Za-z0-9_.]-)()([A-Za-z_][A-Za-z0-9_.-]{0,80})(=)(?![=>~])(\$\{\{[^{}\n]{0,200}\}\}|\$\([^()\n]{0,200}\)|(?:<[^<>\n]{0,80}>|\{\{[^}\n]{0,80}\}\}|\$\{[^}\n]{0,80}\})(?=[\s,;"'`)}\]]|$)|\\"[^"\\\n]*\\"|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[^\s,;&)}\]"'`]+)/g;
/** A variable at the start of a line (`NAME=`, `export NAME=`), a key there with nothing behind it (`NAME=`, `NAME:`), each with what stands in front of the name; and INLINE_ASSIGN at one place. */
const LINE_VARIABLE = /^(\s*(?:export\s+)?)()([A-Za-z_][A-Za-z0-9_.-]{0,80})=/;
const EMPTY_KEY = /^(\s*(?:export\s+)?)(["']?)([A-Za-z_][A-Za-z0-9_.-]{0,80})\2\s*[:=]\s*$/;
const INLINE_ASSIGN_AT = new RegExp(INLINE_ASSIGN.source, "y");
/** What stands in front of an empty variable: the indent and an `export`, also one that was masked as the value of the line before. */
const VARIABLE_LEAD = new RegExp(`^([ \\t]*)(?:(?:export|${MASK})[ \\t]+)?$`);
/** What stands between an empty variable and the next one: the "=", and nothing but blanks and line breaks. */
const EMPTY_VARIABLE = /^=(?:[ \t]*\n)+[ \t]*$/;
/** A variable of an .env, shell or properties file: its name, and what stands right behind the "=". */
const NEXT_VARIABLE = /^(?:export[ \t]{1,20})?([A-Za-z][A-Za-z0-9_.]{0,80})=(?!=)(\S{0,100})/;
/** A word of such a name: letters with at most one number in them, or a number (`LOG`, `OAUTH2`, `K8S`, `1`). */
const NAME_WORD = /^(?:[a-z]{1,20}(?:\d{1,3}[a-z]{0,20})?|\d{1,3})$/i;
/** A word for a secret. Not `isSecretName`, which reads parts of words too: "cvv" stands by chance in random text. */
const SECRET_WORD = /^(?:token|secrets?|password|passwd|passphrase|pwd|apikey|credentials?)$/i;
/** A value holds a letter or a digit: not the "#" of a comment or a "}". */
const HOLDS_TEXT = /[\p{L}\p{N}]/u;
/** A quoted text that does not close on its line, which can end with the `\` that says it goes on. */
const OPEN_QUOTE = /^(?:"(?:[^"\\]|\\.)*|'(?:[^'\\]|\\.)*)\\?$/;
/** A text with a `\` right behind it, which goes on in the next line. */
const TEXT_GOES_ON = /\S\\\s*$/;
/** Code that puts a text together (`"?token=" + token + "&"`): the quote behind the `=` ends a string there. */
const JOINED = /^["'`](?:\s*\+\s|\s*,\s|\s*%\s|\s*\)|;)/;
/** `Authorization: Bearer …`: a key named like a secret, an auth scheme, and what it carries. */
const AUTH_SCHEME =
  /(?<![A-Za-z0-9_.])(?<![A-Za-z0-9_.]-)([A-Za-z_][A-Za-z0-9_.-]{0,80})(\s{0,4}[:=]\s{0,4}(?:bearer|basic|token|digest|negotiate|apikey)[ \t]{1,4})(\$\{\{[^{}\n]{0,200}\}\}|\$\([^()\n]{0,200}\)|[^\s"'`\\,;]+)/gi;
/** A scheme whose credential AUTH_SCHEME has masked, or that a reference follows. */
const SCHEME_DONE = /^(?:bearer|basic|token|digest|negotiate|apikey)[ \t]{1,4}(?:•••|\$)/i;
const SCHEME = /^(?:bearer|basic|token|digest|negotiate|apikey)[ \t]/i;
/**
 * A key wherever it stands, for `maskOtherKeys`: also in the marks of Markdown (`**token**: …`, `**token:** …`). It ends in front of the
 * value, so that a word there can be the next key.
 */
const ANY_KEY = /(?<![A-Za-z0-9_.])(?<![A-Za-z0-9_.]-)([A-Za-z_][A-Za-z0-9_.-]{0,80})(["'`]|\*{1,3})?([^\S\n]{0,20}(?::=|[:=])(?![=>~:])\*{0,3}[^\S\n]{0,20})/g;
/** Its value: that of INLINE_ASSIGN, and one in quotes that are escaped or do not close. Of a long run only the start: `REST_OF_RUN` is the rest. */
const ANY_VALUE =
  /\$\{\{[^{}\n]{0,200}\}\}|(?:<[^<>\n]{0,80}>|\{\{[^}\n]{0,80}\}\}|\$\{[^}\n]{0,80}\})(?=[\s,;"'`)}\]]|$)|\\"[^"\\\n]*\\"|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`\n]*`|\\?["'`]?(?:\\(?!["'`])|[^\s,;&)}\]"'`\\]){1,100}/y;
const REST_OF_RUN = /(?:\\(?!["'`])|[^\s,;&)}\]"'`\\])*/y;
/** A call or an index (`getSession(…)`, `parts[1]`), which can go on in the next line. */
const CALL = /^[A-Za-z_$][\w$.]*[([](?:[^\n]{0,200}[)\]]|(?:[^\n]{0,200},)?[^\S\n]{0,20}(?:\n|$))/;
const PASSWORD_NAME = /pass(?:word|wd|phrase)$|pwd$|(?:^|[_.-])pass$/i;
/** One word, or two that are joined: `hashed`, `re-entered`, `form.password`. */
const WORDS = /^[A-Za-z]*(?:[-/'._][A-Za-z]+)?$/;
/** A type that is named after the thing: `(session: ClientHttp2Session)`. */
const TYPE_NAME = /^[A-Z]\w*(?:Token|Session|Cookie)(?:$|<)/;

const unquote = (v: string): string => v.replace(/^(["'`])([\s\S]*)\1$/, "$2");
const isSafe = (v: string): boolean => {
  const bare = unquote(v.trim().replace(/[,;]$/, "").trim());
  return SAFE_VALUE.test(bare) || CI_REF.test(bare) || isColumnType(bare) || ENV_REF.test(v.trim());
};
/** One MASK per line of `v` (an empty line after the first stays empty): a masked value keeps the number of lines it had. */
const maskLines = (v: string): string =>
  v
    .split("\n")
    .map((l, i) => (i > 0 && l.trim() === "" ? "" : MASK))
    .join("\n");
const quotedMask = (v: string): string => {
  const q = v.trim()[0];
  return q === '"' || q === "'" || q === "`" ? `${q}${maskLines(v.trim())}${q}` : maskLines(v.trim());
};
const indentOf = (line: string): number => line.length - line.trimStart().length;

/** Asked for each value a rule would mask: true masks it (and counts it). `line` is the 1-based line of the stage's text where the value starts. */
type HitFn = (kind: string, value: string, line: number, key?: string) => boolean;

/** The 1-based line of an offset in `text` (line starts found once, on first use; every stage keeps the line count, so a stage's lines are the input's). */
function lineFinder(text: string): (offset: number) => number {
  let starts: number[] | null = null;
  return (off) => {
    if (!starts) {
      starts = [0];
      for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
    }
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= off) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** The offset argument of a `replace` callback (after the groups, before the whole string). */
const offsetOf = (args: unknown[]): number => args.find((a) => typeof a === "number") as number;

/** PEM blocks, found with `indexOf` (a pattern for them is quadratic on repeated BEGIN lines): from a BEGIN line to the END line; with no END, to the end of the text. Each line of a block becomes one mask line; a block counts as one value. */
function maskPem(text: string, hit: HitFn): string {
  const at = lineFinder(text);
  let out = "";
  let pos = 0;
  for (;;) {
    const begin = text.indexOf("-----BEGIN", pos);
    if (begin < 0) break;
    const end = text.indexOf("-----END", begin + 10);
    if (end < 0) {
      const rest = text.slice(begin);
      return out + text.slice(pos, begin) + (hit("private key", rest, at(begin)) ? maskLines(rest) : rest);
    }
    const close = text.indexOf("-----", end + 8);
    const stop = close < 0 ? text.length : close + 5;
    const block = text.slice(begin, stop);
    out += text.slice(pos, begin) + (hit("private key", block, at(begin)) ? maskLines(block) : block);
    pos = stop;
  }
  return out + text.slice(pos);
}

/** `scheme://user:password@host`: the password may hold `/` and `@`, so the credentials end at the last `@` of the URL, unless what comes before it is a path (`host/a@b`) or `host:port/…`. */
function maskUrlCredentials(text: string, hit: HitFn): string {
  const line = lineFinder(text);
  return text.replace(URL_REST, (m, scheme: string, rest: string, off: number) => {
    const at = rest.lastIndexOf("@");
    if (at < 0) return m;
    const info = rest.slice(0, at);
    const slash = info.indexOf("/");
    if (slash >= 0) {
      const colon = info.indexOf(":");
      if (colon < 0 || colon > slash || /^[^/:@]*:\d*\//.test(info)) return m;
    }
    if (!hit("url credentials", info, line(off + scheme.length))) return m;
    return `${scheme}${MASK}@${rest.slice(at + 1)}`;
  });
}

/** Scheme-less DSNs (`user:password@tcp(host:3306)/db`): the credentials run back from the `@` to the last space, quote or bracket (at most 260 characters). */
function maskDsn(text: string, hit: HitFn): string {
  const line = lineFinder(text);
  let out = "";
  let last = 0;
  DSN_HOST.lastIndex = 0;
  for (let m = DSN_HOST.exec(text); m; m = DSN_HOST.exec(text)) {
    let s = m.index;
    const limit = Math.max(last, m.index - 260);
    while (s > limit && !/[\s'"`(=,]/.test(text[s - 1]!)) s--;
    const info = text.slice(s, m.index);
    const colon = info.indexOf(":");
    if (colon < 1 || colon === info.length - 1 || info.includes(MASK)) continue;
    if (!hit("connection string", info, line(s))) continue;
    out += text.slice(last, s) + MASK;
    last = m.index;
  }
  return out + text.slice(last);
}

/** XML and .NET configuration: a `value="…"` next to a secret-named `key`/`name`, an attribute named like a secret, and `<password>…</password>`. */
function maskXml(text: string, hit: HitFn): string {
  const line = lineFinder(text);
  let t = text.replace(XML_TAG, (tag, tagOff: number) => {
    const attrs = [...tag.matchAll(XML_ATTR)];
    const named = attrs.find((a) => XML_KEY_ATTR.test(a[1]!) && isSecretName(a[2]!.slice(1, -1)));
    if (!named) return tag;
    return tag.replace(XML_ATTR, (m, name: string, value: string, off: number) => {
      if (name.toLowerCase() !== "value" || isSafe(value)) return m;
      if (!hit("key value", value, line(tagOff + off + m.length - value.length), named[2]!.slice(1, -1))) return m;
      return `${m.slice(0, m.length - value.length)}${quotedMask(value)}`;
    });
  });
  const line2 = lineFinder(t);
  t = t.replace(XML_ELEMENT, (m, name: string, content: string, off: number) => {
    if (!isSecretName(name) || isSafe(content.trim())) return m;
    if (!hit("key value", content, line2(off + m.indexOf(content)), name)) return m;
    return m.replace(content, () => maskLines(content));
  });
  return t;
}

/** The lines (by index) of Kubernetes `kind: Secret` documents whose value must be masked: every entry under `data:` and `stringData:`. */
function secretDocEntries(lines: string[]): Set<number> {
  const force = new Set<number>();
  let start = 0;
  const docEnd = (end: number) => {
    let isSecret = false;
    for (let i = start; i < end && !isSecret; i++) isSecret = /^kind:\s*["']?Secret["']?\s*(#.*)?$/.test(lines[i]!);
    if (!isSecret) return;
    let entry = -1;
    let inData = false;
    for (let i = start; i < end; i++) {
      const line = lines[i]!;
      if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
      const indent = indentOf(line);
      if (indent === 0) {
        inData = /^(data|stringData):\s*(#.*)?$/.test(line);
        entry = -1;
      } else if (inData) {
        if (entry < 0) entry = indent;
        if (indent === entry) force.add(i);
      }
    }
  };
  for (let i = 0; i < lines.length; i++) {
    if (/^---(\s|$)/.test(lines[i]!)) {
      docEnd(i);
      start = i + 1;
    }
  }
  docEnd(lines.length);
  return force;
}

/** The next line behind line `i` that holds something; the number of lines when none does. */
function nextText(lines: string[], i: number): number {
  let next = i + 1;
  while (lines[next]?.trim() === "") next++;
  return next;
}

/** The quote of a string that opens at the start of `v` and does not close there; empty when there is none. */
function openQuote(v: string): string {
  const triple = /^(?:"""|''')/.exec(v)?.[0];
  if (triple) return v.slice(3).includes(triple) ? "" : triple;
  return OPEN_QUOTE.test(v) ? v[0]! : ""; // which knows a quote with a `\` in front of it
}

/** Where the quote that a value opens on line `i` closes, searching at most 200 lines on; -1 when it does not. */
function closingLine(lines: string[], i: number, quote: string): number {
  for (let j = i + 1; j < Math.min(lines.length, i + 200); j++) if (lines[j]!.includes(quote)) return j;
  return -1;
}

// ---- Options of commands. A line is walked word by word, so it is read once however many options it holds.

/** A line that may hold an option, or start a command that has some on the next line. */
const MAY_HOLD_OPTION = /-|curl|wget|hurl|login/;
/** A word of a command, without its quotes; a `${{ … }}` holds spaces and is one word, unless an option can be in it. */
const COMMAND_WORD = /(?:\$\{\{(?:(?!--)[^{}\n]){0,200}\}\}|[^\s"'`,()[\]])+/g;
/** The value of an option: quoted (up to the end of the line when the quote does not close there; empty quotes in front of others say nothing), or one word. A quote is part of the word unless what stands behind it can follow a text that ends. */
const OPTION_VALUE = /(?:(?:""|'')(?=["']))*(\\?["'`])((?:(?!\1).)*)|(?:\$\{\{[^{}\n]{0,200}\}\}|\$\([^()\n]{0,200}\)|[^\s"'`]|["'`](?=[^\s"'`,;:)\]}+.<>/\\]))+/uy;
/** What a quoted value goes on with: `"ab"cd` is one word. */
const BEHIND_QUOTE = /[^\s"'`,;)\]}]+/y;
/** From an option to its value: spaces; or, in a list, the quote that ends the option, a comma, and the next item, which is quoted too (else it is a variable). */
const TO_NEXT = /[ \t]+(?=\S)|\\?["'`]\s*,\s*(?=\\?["'`])/y;
/** The same in a YAML list, from an option without quotes (`[--password, x]`); a quoted next item ends there or in front of a comma, else the quote ends the text that the option is in. */
const TO_NEXT_PLAIN = /\s*,\s*(?=[^\s"']|(?:"(?:\\.|[^"\\])*"|'[^']*')\s*(?:[,\]]|$))/y;
/** The same in a list of a shell (`("--password" "x")`). */
const TO_NEXT_SHELL = /["'][ \t]+(?=["'])/y;
const PLAIN_ITEM = /[^\s,\]]+/y;
const LIST_ITEM = /^\s*-\s+(?=\S)/;
/** In quotes behind an option: another option (`"--password", "-p"`), not a value. */
const ONE_LETTER_OPTION = /^-[A-Za-z]$/;
/** Behind an option, no value: the rest of the command or of the code (`--token = x` is an assignment, which the other rules mask). */
const PUNCTUATION = /^[=:{}()[\]|&;<>\\+,]+$/;
/** What stands before the text of a line: the indent, and the mark of a list item or of a comment. */
const LINE_START = /^\s*(?:(?:-|\*|#+|\/\/)\s+)?/;
const COMMAND_END = /^(?:&&|\|\|?|;)$/;
const HTTP_TOOL = /(?:^|[/@])(?:curl|wget|curlie|hurl)(?:\.exe)?$/;
/** `-u`, also behind other short options (`-sSu`), and its long forms. */
const USER_OPTION = /^(?:--?(?:proxy-)?user(?==|$)|-[A-Za-z]{0,6}?[uU])/;
/** `-p`, which can have its value attached (`-pX`), so not `-password X`. */
const LOGIN_OPTION = /^-p(?!ass(?:word|wd|phrase)?(?:=|$))/;
/** The option that ends a word: all of it, or a `--name` behind a character that is no part of a name or a written `\n` (`ARGS=--token x`, `"run\n--token x"`). */
const OPTION_AT_END = /(?:^|(?:[^\w-]|\\[a-z])(?=--))(--?[A-Za-z][\w-]{1,80})$/;
/** These names count behind anything, a letter too (`a--password x`). */
const PLAIN_OPTION_AT_END = /--(?:password|passwd|pass|secret|token|api-?key)$/i;

/** An option whose value is a secret: its name and the last word of it say so (not `--password-stdin`, `--secret-name` or `--no-password`). */
function isSecretOption(option: string): boolean {
  const name = option.replace(/^-+/, "");
  const last = name.slice(Math.max(name.lastIndexOf("-"), name.lastIndexOf("_")) + 1);
  return isSecretName(name) && (isSecretName(last) || /key$/i.test(last)) && !/^no-/i.test(name);
}

/** The option at the end of `word` whose value is a secret. Only the last characters are read, so a long word costs no more. */
function secretOption(word: string): string | undefined {
  const option = OPTION_AT_END.exec(word.slice(-100))?.[1];
  return option !== undefined && isSecretOption(option) ? option : PLAIN_OPTION_AT_END.exec(word.slice(-12))?.[0];
}

/** Where an option stands: a word of a command, or a quoted item of a list or a call. */
type Place = "word" | "item" | "first item of a call";

/** What the command read so far says about the options that follow. */
interface Command {
  /** One of HTTP_TOOL was named, so `-u` takes `user:password`. */
  http: boolean;
  /** `login` was named, so `-p` takes a password. */
  login: boolean;
  /** An option at the end of the line, whose value is on the next one. */
  waits: string | null;
  /** Where that option stands. */
  place: Place;
  /** How the command goes on in the next line: behind a `\`, or with the next item of a list. */
  goesOn: "no" | "line" | "quoted item" | "list item";
}
const NO_COMMAND: Command = { http: false, login: false, waits: null, place: "word", goesOn: "no" };

/** Whether `line`, whose text starts at `start`, is what `goesOn` says comes next. */
function isNext(goesOn: Command["goesOn"], line: string, start: number): boolean {
  switch (goesOn) {
    case "no":
      return false;
    case "line":
      return true;
    case "quoted item":
      return /^["']/.test(line.slice(start, start + 1));
    case "list item":
      return LIST_ITEM.test(line);
    default:
      return goesOn satisfies never;
  }
}

/** The place of the option from `from` to `end`. In front of the first item of a call is a "(", which can end the line before (`opened`) when the item starts this line, at `start`. */
function placeOf(line: string, from: number, end: number, start: number, opened: boolean): Place {
  const quote = line.charAt(end);
  if (!/["'`]/.test(quote)) return "word";
  if (line.charAt(from - 1) !== quote) return "item";
  let i = from - 2;
  while (i >= start && /\s/.test(line.charAt(i))) i--;
  return (i < start ? opened : line.charAt(i) === "(") ? "first item of a call" : "item";
}

/** The line with the values of its options masked, and the command as it goes on in the next line. `opened`: the line before ends with a "(". */
function maskOptions(line: string, n: number, hit: HitFn, before: Command, opened: boolean): [string, Command] {
  let out = "";
  let done = 0;
  /**
   * Masks the value at `at` and gives where it ends. Of a `user:password` only what follows the ":" is the secret.
   * Behind the first item of a call, a quoted text of several words describes the option (`.option("--token", "The token to use")`) and stays; `curl("-u", …)` uses it.
   */
  const mask = (option: string, at: number, place: Place = "word", shape = OPTION_VALUE): number => {
    shape.lastIndex = at;
    const m = shape.exec(line);
    if (!m) return at;
    const quote = m[1] ?? "";
    const value = m[2] ?? m[0];
    const end = at + m[0].length;
    const user = !isSecretOption(option) && USER_OPTION.test(option); // `-auth-token` starts like `-sSu`
    const from = user ? value.indexOf(":") + 1 : 0;
    const secret = value.slice(from);
    if (quote ? place !== "word" && value.startsWith("--") : value.startsWith("-") || PUNCTUATION.test(value)) return at; // another option, or no value
    BEHIND_QUOTE.lastIndex = end + quote.length;
    const more = quote ? (BEHIND_QUOTE.exec(line)?.[0].length ?? 0) : 0;
    const whole = quote !== "" && more === 0 && line.startsWith(quote, end);
    if (whole && (ONE_LETTER_OPTION.test(value) || (place === "first item of a call" && isSecretOption(option) && /[ \t]/.test(value.trim())))) return at;
    // `"$X"ab` is no reference; a `\` behind the quote starts something else.
    const safe = isSafe(secret) && (more === 0 || line.charAt(end + quote.length) === "\\");
    if ((user && from === 0) || safe || !hit(option.startsWith("--") ? "command flag" : "command password", secret, n, option)) return end;
    out += `${line.slice(done, end - secret.length)}${MASK}${more ? quote : ""}`;
    done = more ? end + quote.length + more : end;
    return done;
  };
  const start = LINE_START.exec(line)?.[0].length ?? 0;
  const next = isNext(before.goesOn, line, start);
  let { http, login } = next ? before : NO_COMMAND;
  let waits: string | null = null;
  let waitsAt: Place = "word";
  /** In a `${{ … }}` that is read word by word, where `||` ends no command. */
  let inExpression = false;
  // The end of the last word: behind it are quotes, commas and a "\", and an option there has its value on the next line.
  let last = line.length;
  while (last > 0 && /[\s\\,"'`]/.test(line.charAt(last - 1))) last--;
  const bracket = line.indexOf("[");
  let open = 0;
  let counted = 0;
  /** Whether a "(" or "[" is open at `to`. */
  const inBrackets = (to: number): boolean => {
    for (; counted < to; counted++) {
      const c = line.charAt(counted);
      if (c === "(" || c === "[") open++;
      else if ((c === ")" || c === "]") && open > 0) open--;
    }
    return open > 0;
  };
  COMMAND_WORD.lastIndex = next && before.waits !== null ? mask(before.waits, start, before.place) : 0;
  for (let m = COMMAND_WORD.exec(line); m; m = COMMAND_WORD.exec(line)) {
    const word = m[0];
    const wordEnd = m.index + word.length;
    if (word.includes("${{") || word.includes("}}")) inExpression = word.lastIndexOf("${{") > word.lastIndexOf("}}");
    if (COMMAND_END.test(word)) {
      if (!inExpression) http = login = false;
    } else if (HTTP_TOOL.test(word)) http = true;
    else if (word === "login") login = true;
    // `-u` of an HTTP tool and `-p` of a login, whose value can be attached to them; else an option named like a secret that ends the word (`--password=x` is an assignment, which the other rules mask).
    const short = (http ? USER_OPTION.exec(word)?.[0] : undefined) ?? (login ? LOGIN_OPTION.exec(word)?.[0] : undefined);
    const option = short ?? secretOption(word);
    if (option === undefined) continue;
    const from = short === undefined ? wordEnd - option.length : m.index;
    const end = from + option.length;
    const place = placeOf(line, from, end, start, opened);
    let value = end;
    if (end < wordEnd) value = mask(option, line[end] === "=" ? end + 1 : end);
    else if (end === last) {
      waits = option;
      waitsAt = place === "word" && !line.trimEnd().endsWith("\\") ? "item" : place;
    } else {
      TO_NEXT.lastIndex = TO_NEXT_PLAIN.lastIndex = TO_NEXT_SHELL.lastIndex = end;
      if (bracket >= 0 && bracket < end && TO_NEXT_PLAIN.test(line))
        value = mask(option, TO_NEXT_PLAIN.lastIndex, "item", /["']/.test(line.charAt(TO_NEXT_PLAIN.lastIndex)) ? OPTION_VALUE : PLAIN_ITEM);
      else if (TO_NEXT.test(line)) value = mask(option, TO_NEXT.lastIndex, place);
      else if (line.charAt(from - 1) === line.charAt(end) && TO_NEXT_SHELL.test(line) && inBrackets(from)) value = mask(option, TO_NEXT_SHELL.lastIndex, "item");
    }
    COMMAND_WORD.lastIndex = Math.max(value, wordEnd);
  }
  const tail = line.trimEnd().at(-1);
  const goesOn = tail === "\\" ? "line" : tail === "," ? "quoted item" : LIST_ITEM.test(line) ? "list item" : "no";
  return [out + line.slice(done), { http, login, waits, place: waitsAt, goesOn }];
}

function redactLines(text: string, hit: HitFn): string {
  const lines = text.split("\n");
  const force = secretDocEntries(lines);
  let blockIndent = -1;
  let blockKey = "";
  let blockKind = "key value";
  let namedSecret = 0;
  let namedKey = "";
  let command = NO_COMMAND;
  /**
   * A quoted string that opens in `value`, on line `i` behind `head`, and runs over several lines (in triple quotes: TOML): every line is the
   * secret. Gives the last line of it, `i` when it closes nowhere, or -1 when `value` opens none.
   */
  const maskString = (i: number, head: string, value: string, kind: string, key: string): number => {
    const quote = openQuote(value.trim());
    if (!quote || isSafe(value)) return -1;
    const close = closingLine(lines, i, quote);
    const last = close < 0 ? "" : lines[close]!;
    // On the line of another secret, that quote can be the one that opens its key or its value: the string ends before it, and the line is read by itself.
    const other = LINE_ASSIGN.exec(last);
    const ofOther = other !== null && isSecretName(other[3]!);
    const opens = ofOther && (other[2] === quote || (other[5]!.startsWith(quote) && (HOLDS_TEXT.test(other[5]!) || other[5]!.includes(MASK))));
    /** Where on that line the string ends. */
    const behind = opens ? 0 : last.indexOf(quote) + quote.length;
    // The value as written, up to its closing quote: what a choice to send it as it is lets through.
    const whole = close < 0 ? value : [value, ...lines.slice(i + 1, close), ...(opens ? [] : [last.slice(0, behind)])].join("\n");
    if (head.trim() === "" && !HOLDS_TEXT.test(whole)) return -1; // under the key, a quote and no more
    const masked = hit(kind, whole, i + 1, key);
    if (masked) {
      lines[i] = `${head}${quote}${MASK}`;
      for (let j = i + 1; j < close; j++) lines[j] = MASK;
    }
    if (close < 0 || opens) return Math.max(i, close - 1);
    const rest = last.slice(behind);
    // `"ab"cd` is one word; and with an odd number of quotes behind it, the one found opens a text of its own.
    const goesOn = /^[^\s"'`,;:)\]}+.<>/\\]/.test(rest) || rest.split(quote).length % 2 === 0 || ofOther;
    lines[close] = `${masked ? quote : last.slice(0, behind)}${goesOn && HOLDS_TEXT.test(rest) && hit(kind, rest, close + 1, key) ? MASK : rest}`;
    return close;
  };
  /** The keys named like a secret, with nothing or only a "{" behind them, that the line is under: a `value` among the keys of one (those at the first indent under it) is its secret. */
  const parents: { key: string; indent: number; own: number | null; braces: boolean }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const indent = indentOf(line);
    const n = i + 1;
    if (MYSQL_WORD.test(line) && line.includes("-p")) {
      lines[i] = line.replace(MYSQL_P, (m, lead: string, flag: string, value: string) => (hit("command password", value, n, "-p") ? `${lead}${flag}${MASK}` : m));
    }
    if (command.goesOn !== "no" || MAY_HOLD_OPTION.test(line)) [lines[i], command] = maskOptions(lines[i]!, n, hit, command, lines[i - 1]?.trimEnd().endsWith("(") ?? false);
    /** The name of the secret that the `value` on this line holds. */
    let valueOf = "";
    if (line.trim() !== "") while (indent <= (parents.at(-1)?.indent ?? -1)) parents.pop();
    const parent = line.trim() === "" ? undefined : parents.at(-1);
    const valueLine = parent || namedSecret > 0 ? VALUE_LINE.exec(line) : null;
    if (parent) {
      parent.own ??= indent;
      // In code, `password: { value: form.password }` holds no secret: in braces only a quoted text counts.
      if (valueLine && indent === parent.own && (!parent.braces || /["']/.test(valueLine[2]!))) valueOf = parent.key;
    }
    if (namedSecret > 0) {
      namedSecret--;
      if (valueLine) {
        valueOf = namedKey;
        namedSecret = 0;
      }
    }
    const named = NAMED_ENTRY.exec(line);
    if (named && isSecretName(named[1]!)) {
      namedSecret = 2;
      namedKey = named[1]!;
    }
    if (blockIndent >= 0) {
      if (line.trim() === "" || indent > blockIndent) {
        if (line.trim() !== "" && hit(blockKind, line.slice(indent), n, blockKey)) lines[i] = `${line.slice(0, indent)}${MASK}`;
        continue;
      }
      blockIndent = -1;
    }
    const env = DOCKER_ENV.exec(line);
    if (env && isSecretName(env[2]!)) {
      const value = env[3]!.replace(/\s\\$/, "");
      if (!isSafe(value) && hit("key value", value, n, env[2]!)) lines[i] = `${env[1]}${quotedMask(value)}${env[3]!.slice(value.length)}`;
      continue;
    }
    const m = LINE_ASSIGN.exec(line);
    if (!m || !(isSecretName(m[3]!) || force.has(i) || valueOf)) continue;
    const key = valueOf || m[3]!;
    const kind = isSecretName(key) ? "key value" : "k8s secret";
    const value = m[5]!;
    const v = value.trim();
    if (v === "" || v === "{" || v.startsWith("#")) parents.push({ key, indent, own: null, braces: v === "{" });
    // A YAML block scalar: the secret is on the lines under it.
    if (/^[|>][+-]?\d*\s*(#.*)?$/.test(v)) {
      blockIndent = indent;
      blockKey = key;
      blockKind = kind;
      continue;
    }
    // A value that opens an object or list on its own line, or a function: the members are checked one by one.
    if (/^[{[(]\s*$/.test(v) || /^(function\b|\(.*\)\s*=>)/.test(v)) continue;
    const head = `${m[1]}${m[2]}${m[3]}${m[2]}${m[4]}`;
    // A string that runs over several lines, also one that starts on the line under the key.
    const from = v === "" ? nextText(lines, i) : i;
    const under = lines[from] ?? "";
    const end = from === i ? maskString(i, head, value, kind, key) : maskString(from, under.slice(0, indentOf(under)), under.trimStart(), kind, key);
    if (end >= 0) i = end;
    if (end < 0) {
      if (isSafe(value)) continue;
      const trail = /[,;]\s*$/.exec(value)?.[0] ?? "";
      if (hit(kind, value, n, key)) lines[i] = `${head}${quotedMask(value)}${trail.trim()}`;
    }
    // What goes on in the lines under it (indented more, and no key or list entry of its own): a plain value, a string that closes nowhere, and
    // the next piece of one that code puts together (`"ab\` + `cd" +` + `"ef"`).
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j]!;
      if (next.trim() === "" || indentOf(next) <= indent || /^\s*(?:-\s|[A-Za-z_"'][\w."'-]*\s*[:=])/.test(next)) break;
      if (hit(kind, next.slice(indentOf(next)), j + 1, key)) lines[j] = `${next.slice(0, indentOf(next))}${MASK}`;
      i = j;
    }
  }
  return lines.join("\n");
}

function highEntropy(run: string): boolean {
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/].filter((r) => r.test(run)).length;
  return classes >= 2 && entropy(run) >= ENTROPY_MIN;
}

/**
 * What of a run is the value: `KEY=value` is one run (`=` is a sign of base64 too), and a person who lets the value of `KEY` through
 * lets it through there. The whole run is masked or stays all the same.
 */
function valueOfRun(run: string): string {
  const m = /^-{0,2}([A-Za-z_][\w-]*)=(?!=)(.+)$/.exec(run);
  return m && isSecretName(m[1]!) ? m[2]! : run;
}

const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
const hashy = (name: string): boolean => wordsOf(name).some((w) => HASHY.has(w));

/** Whether the value of `key` can be the secret that another member of its object names. */
function isValueKey(key: string): boolean {
  const words = wordsOf(key.slice(-80)).filter((w) => !/^\d+$/.test(w));
  const last = words.at(-1)?.replace(/\d+$/, "");
  if (!last) return false;
  return VALUE_WORDS.has(last) || VALUE_WORDS.has(words.slice(-2).join("")) || last.endsWith("value") || (words[0] === "value" && !ABOUT_VALUE.has(last));
}

/** A text or number inside a value. */
interface Part {
  from: number;
  to: number;
}
/** An object that `maskNamedValues` reads. */
interface NamedObject {
  parent: NamedObject | null;
  /** The secret that a member names, and whether that member is a `name`, `key` or the like. */
  secret: string | null;
  byName: boolean;
  /** The secret that an object among its members names (`{"field": {"name": "password"}, "value": "…"}`). */
  inner: string | null;
  /** It has a name: its values are not those of what is around it. */
  named: boolean;
  /** Where the last name of a secret in it ends. */
  nameEnd: number;
  /** A Kubernetes Secret (`"kind": "Secret"`): everything under its `data` is one. */
  isSecret: boolean;
  /** The value read now, when the key of the member is a value key. */
  value: NamedValue | null;
  /** The secret that its values are. */
  owner: string | null;
}
/** The value of a value key: its texts are `parts[first]` up to `parts[end]`. */
interface NamedValue {
  object: NamedObject;
  first: number;
  end: number;
  /** An object under `data`. */
  data: boolean;
}

/**
 * `{"name": "DB_PASSWORD", "type": "string", "value": "…"}`: masks the value of an object that names a secret in another
 * member, in whatever order they stand and however deep the value nests; an object with no name of its own belongs to the one
 * around it (`{"name": "api_key", "schema": {"default": "…"}}`). Reads quoted keys only (JSON, a Python dict), from start to
 * end; its time is linear in the text.
 *
 * `nextKeys`: the text is no plain data, so the key right behind the name of a secret counts as a key for values, as `KEYED_VALUE`
 * took it (masked, or let through by a choice).
 * `rest`: the text with nothing in the place of these values, masked or let through by a choice (`isPlainData` asks what else is there).
 */
function maskNamedValues(text: string, nextKeys: boolean, hit: HitFn): { text: string; rest: string } {
  const parts: Part[] = [];
  /** In the order they start: one that holds others stands before them. */
  const values: NamedValue[] = [];
  const objects: NamedObject[] = [];
  const open: { mark: "{" | "[" | "("; object: NamedObject | null }[] = [];
  /** How many of the open objects are in a value. */
  let inValue = 0;
  /** Where the first character of the line that is no blank stands. */
  let lineText = 0;

  const endMember = (o: NamedObject) => {
    if (!o.value) return;
    o.value.end = parts.length;
    o.value = null;
    inValue--;
  };
  const leave = () => {
    const { mark, object } = open.pop()!;
    if (mark !== "{") return;
    endMember(object!);
    const around = open.at(-1);
    // Not from a value of it: `{"value": {"name": "credentials", "kind": "table"}}`.
    if (object!.secret !== null && around?.mark === "{" && !around.object!.value) around.object!.inner = object!.secret;
  };

  /** Up to where no text in these quotes ends: an unclosed quote is looked for once per line, not once per quote. */
  const unclosed: Record<string, number> = { '"': 0, "'": 0, "`": 0 };
  /** The end of the quoted text that starts at `i`, behind its closing quote; -1 when it does not close on the line. */
  const endOfText = (i: number, to: number): number => {
    const q = text[i]!;
    if (i < unclosed[q]!) return -1;
    let j = i + 1;
    while (j < to && text[j] !== "\n") {
      if (text[j] === q) return j + 1;
      j += text[j] === "\\" && text[j + 1] !== "\n" ? 2 : 1;
    }
    unclosed[q] = Math.min(j, to);
    return -1;
  };
  const isQuote = (c: string | undefined) => c === '"' || c === "'" || c === "`";
  const behindBlanks = (i: number): number => {
    while (text[i] === " " || text[i] === "\n" || text[i] === "\t" || text[i] === "\r") i++;
    return i;
  };
  /** The same, behind a short comment in between too (`"value" /* the real one *\/: "…"`). */
  const behindGap = (i: number): number => {
    i = behindBlanks(i);
    const end = text.startsWith("/*", i) ? text.slice(i + 2, i + 202).indexOf("*/") : -1;
    return end < 0 ? i : behindBlanks(i + end + 4);
  };
  /** The next place of `mark` from `i` on, at most `to`; what was found is kept, so a mark far off is looked for once. */
  const ahead: Record<string, number> = {};
  const nextOf = (mark: string, i: number, to: number): number => {
    if ((ahead[mark] ?? -1) < i) {
      const at = text.indexOf(mark, i);
      ahead[mark] = at < 0 ? Infinity : at;
    }
    return Math.min(ahead[mark]!, to);
  };
  /** The end of a text over several lines (`"""…"""`, a template) that starts at `i`; -1 when it is none. */
  const endOfLines = (i: number, to: number): number => {
    const q = text[i]!;
    const mark = q === "`" ? q : q.repeat(3);
    if (!text.startsWith(mark, i)) return -1;
    const end = nextOf(mark, i + mark.length, to);
    return end < to && nextOf("\n", i, to) < end ? end + mark.length : -1;
  };
  const behindMargin = (i: number): number => {
    while (text[i] === " " || text[i] === "\t") i++;
    return i;
  };

  /**
   * Reads `text` from `i` to `to`. `shut`: the quotes this part stands in, which open nothing here (`curl -d '{"name": …}'` is
   * read inside its quotes). What opens in the part closes in it, so nothing in there can close what is around it.
   */
  const read = (i: number, to: number, shut: string, comment: boolean): void => {
    const base = open.length;
    let depth = 0;
    const close = () => {
      if (open.at(-1)!.mark === "{") depth--;
      leave();
    };
    /** A part in quotes or a comment: read by itself, once more. */
    const within = (from: number, end: number, quotes: string, isComment: boolean) => {
      const line = lineText;
      read(from, end, quotes, isComment);
      lineText = line;
    };
    /** The place of an apostrophe behind the prefix of a text (`b'…'`); any other one in a word opens no text. */
    let prefixed = -1;
    while (i < to) {
      const c = text[i]!;
      const top = open.length > base ? open.at(-1)! : undefined;
      if (c === "\\") {
        i += 2; // an escaped quote opens nothing
      } else if (c === "\n") {
        lineText = behindMargin(++i);
      } else if (c === "{" || c === "[" || c === "(") {
        let object = open.at(-1)?.object ?? null;
        if (c === "{") {
          object = { parent: object, secret: null, byName: false, inner: null, named: false, nameEnd: -1, isSecret: false, value: null, owner: null };
          objects.push(object);
          depth++;
        }
        open.push({ mark: c, object });
        i++;
      } else if (c === "}" && depth > 0) {
        while (open.at(-1)!.mark !== "{") close(); // a list that was never closed
        close();
        i++;
      } else if ((c === "]" && top?.mark === "[") || (c === ")" && top?.mark === "(")) {
        close();
        i++;
      } else if (c === "," && top?.mark === "{") {
        endMember(top.object!);
        i++;
      } else if (isQuote(c) && !shut.includes(c)) {
        const opens = c !== "'" || i === prefixed || !/\w/.test(text[i - 1] ?? "");
        const lines = opens && inValue ? endOfLines(i, to) : -1;
        if (lines >= 0) {
          parts.push({ from: i, to: lines });
          i = lines;
          continue;
        }
        const end = opens ? endOfText(i, to) : -1;
        if (end < 0) {
          if (opens && inValue) {
            // A value that is cut off: up to the end of the line.
            parts.push({ from: i, to: unclosed[c]! });
            i = unclosed[c]!;
          } else i++;
          continue;
        }
        const object = top?.mark === "{" && !top.object!.value ? top.object! : null;
        const colon = object ? behindGap(end) : -1;
        if (object && colon < to && text[colon] === ":") {
          const key = text.slice(i + 1, end - 1);
          const isNext = nextKeys && object.nameEnd >= 0 && /^\s{0,4},\s{0,4}$/.test(text.slice(object.nameEnd, Math.min(i, object.nameEnd + 10)));
          i = colon + 1;
          const v = behindBlanks(i);
          const wordEnd = v < to && isQuote(text[v]) && !shut.includes(text[v]!) ? endOfText(v, to) : -1;
          const word = wordEnd < 0 ? "" : text.slice(v + 1, wordEnd - 1);
          const isName = NAME.test(word);
          object.nameEnd = isName && isSecretName(word) ? wordEnd : -1;
          if (isNext || isValueKey(key)) {
            object.value = { object, first: parts.length, end: parts.length, data: !isNext && text[v] === "{" && /data$/i.test(key) };
            values.push(object.value);
            inValue++;
          } else if (v < to && isQuote(text[v]) && !shut.includes(text[v]!)) {
            const byName = XML_KEY_ATTR.test(key);
            if (byName) object.named = true;
            if (!isName) continue; // read as any text, from the colon on
            if (inValue) parts.push({ from: v, to: wordEnd });
            if (key === "kind" && word === "Secret") object.isSecret = true;
            if (object.nameEnd >= 0 && (object.secret === null || (byName && !object.byName))) {
              object.secret = word;
              object.byName = byName;
            }
            i = wordEnd;
          }
          continue;
        }
        // A member in a list: the object around it was not read right, and its key is no text of the value.
        if (inValue && !(top?.mark === "[" && text[behindBlanks(end)] === ":")) parts.push({ from: i, to: end });
        const inside = text.slice(i + 1, end - 1);
        if (inside.includes("{") && ['"', "'", "`"].some((q) => q !== c && !shut.includes(q) && inside.includes(q))) within(i + 1, end - 1, shut + c, comment);
        i = end;
      } else if (!comment && top && ((c === "/" && text[i + 1] === "/" && text[i - 1] !== ":") || (c === "#" && text[i + 1] === " "))) {
        const end = nextOf("\n", i, to);
        within(i + 2, end, shut, true);
        i = end;
      } else if (!comment && top && c === "/" && text[i + 1] === "*") {
        const end = nextOf("*/", i + 2, to);
        if (end < to) within(i + 2, end, shut, true);
        i = end < to ? end + 2 : i + 2; // one that never closes is no comment
      } else if (c >= "0" && c <= "9") {
        NUMBER.lastIndex = i;
        const end = Math.min(i + NUMBER.exec(text)![0].length, to); // it starts with a digit
        // The number of a line of an excerpt (`13: "value": …`) is none of its texts.
        const ofLine = i === lineText && text[end] === ":";
        if (inValue && !ofLine) parts.push({ from: i, to: end });
        i = ofLine ? end + 1 : end;
      } else {
        WORD.lastIndex = i;
        const word = WORD.exec(text)?.[0];
        i += word?.length ?? 1;
        if (word && text[i] === "'" && /^(?:[bfru]|[bf]r|r[bf])$/i.test(word)) prefixed = i;
      }
    }
    while (open.length > base) close();
  };
  lineText = behindMargin(0);
  read(0, text.length, "", false);

  // An object stands behind the one it is in, so that one's owner is known.
  for (const o of objects) o.owner = o.secret ?? o.inner ?? (o.named ? null : (o.parent?.owner ?? null));

  const at = lineFinder(text);
  /** The values around the part that belong to a secret, the innermost last. */
  const around: NamedValue[] = [];
  let next = 0;
  let out = "";
  let rest = "";
  let done = 0;
  parts.forEach(({ from, to }, n) => {
    for (; next < values.length && values[next]!.first <= n; next++) {
      const v = values[next]!;
      // An object under `data` is as often a record as a secret: it is not masked, and the text counts as it did.
      if (v.end > n && v.object.owner !== null && (!v.data || v.object.isSecret)) around.push(v);
    }
    while (around.length && around.at(-1)!.end <= n) around.pop();
    const secret = around.at(-1)?.object.owner;
    if (!secret || from < done) return; // or in a text that was masked
    const value = text.slice(from, to);
    if (isSafe(value) || (value.includes(MASK) && ONLY_MASKS.test(value))) return;
    const between = text.slice(done, from);
    const masked = hit("key value", value, at(from), secret);
    out += between + (!masked ? value : value.includes("\n") ? maskLines(value) : quotedMask(value));
    rest += `${between}""`;
    done = to;
  });
  return { text: out + text.slice(done), rest: rest + text.slice(done) };
}

/** Whether the text of a member gives a value itself: `--value x`, `value = x`, `<value>x`, JSON in JSON. A word for a value, or for a secret, in plain words does not. */
function givesValue(member: string): boolean {
  const text = member.replace(QUOTE_WRITTEN, '"');
  for (const { 0: word, index } of text.matchAll(KEY_IN_TEXT)) {
    const end = index + word.length;
    if ((isValueKey(word) || isSecretName(word.slice(-80))) && (/[-$<]/.test(text.charAt(index - 1)) || !PROSE_BEHIND.test(text.slice(end, end + 8)))) return true;
  }
  return false;
}

/**
 * Whether a name in `text` is only a name, as in `[{"name": "credentials", "kind": "table"}]`: the text is JSON as a whole, and
 * holds no value that a name could be about. Such a value is what stands under a key for values (`isValueKey`), in a list that is
 * no member (a row of a table), and in a text that gives one itself (`givesValue`). Any other text is none: what a line of code,
 * a comment or a cut file says cannot be told from here.
 */
function isPlainData(text: string): boolean {
  try {
    JSON.parse(text);
  } catch {
    return false;
  }
  /** The lists and objects around the token. `value`: under a key for values. `row`: a list that is no member of an object. */
  const open: { list: boolean; value: boolean; row: boolean }[] = [];
  let valueKey = false;
  JSON_TOKEN.lastIndex = 0;
  for (let m = JSON_TOKEN.exec(text); m; m = JSON_TOKEN.exec(text)) {
    const [token, quoted, isKey] = m;
    const top = open.at(-1);
    if (token === "{" || token === "[") open.push({ list: token === "[", value: top ? top.value || (!top.list && valueKey) : false, row: !top || top.list });
    else if (token === "}" || token === "]") open.pop();
    else {
      const word = quoted ? (JSON.parse(quoted) as string) : token;
      if (quoted && (!isNothing(word) || /[=:]/.test(word)) && givesValue(word)) return false;
      if (isKey) {
        if (top!.value) return false;
        valueKey = isValueKey(word);
        continue;
      }
      if (top && (top.value || (top.list ? top.row : valueKey)) && !isNothing(word)) return false;
    }
  }
  return true;
}
const CONSTANT_DECL = /\b(?:const|final|static|val|readonly)\s+(?:\w+\s+)*$/;

/** Long hex strings are usually hashes (git commits) and are kept, unless they are assigned to a constant or sit on a line that names a secret. */
function maskHex(text: string, hit: HitFn): string {
  const at = lineFinder(text);
  let t = text.replace(HEX_ASSIGN, (m, name: string, q1: string, sep: string, q2: string, hex: string, offset: number, all: string) => {
    if (hashy(name)) return m;
    // Enough for the words of a declaration: a line can be very long and hold many of these.
    const before = all.slice(Math.max(0, offset - 200), offset).replace(/^[^]*\n/, "");
    if (!isSecretName(name) && !/^[A-Z][A-Z0-9_]{2,}$/.test(name) && !CONSTANT_DECL.test(before)) return m;
    if (!hit("hex key", hex, at(offset + name.length + q1.length + sep.length + q2.length), name)) return m;
    return `${name}${q1}${sep}${q2}${MASK}${q2}`;
  });
  t = t
    .split("\n")
    .map((line, i) => {
      if (line.length < 40 || !HEX_RUN.test(line)) return line;
      HEX_RUN.lastIndex = 0;
      const names = line.match(/[A-Za-z_][A-Za-z0-9_.-]{0,80}/g) ?? [];
      if (names.some(hashy) || !names.some(isSecretName)) return line;
      return line.replace(HEX_RUN, (h) => (hit("hex key", h, i + 1) ? MASK : h));
    })
    .join("\n");
  return t;
}

/**
 * Whether `value` is a secret behind a `key` that `maskOtherKeys` found, and not a word, a type or a count, as in `the rule: token = one word`,
 * `kind: TokenKind = "refresh"` and `limits: tokens = 128000`. A person chooses a password: 6 characters or more and no plain words, much as
 * `secretLike` reads a sentence. A machine makes the others: 8 characters or more, with a letter and a digit.
 */
export function isValueText(key: string, value: string): boolean {
  const v = value.replace(/^[\\"'`*_]+/, "").replace(/[\\"'`*_.:?]{1,4}$/, "");
  if (PASSWORD_NAME.test(key)) return v.length >= 6 && !WORDS.test(v);
  return v.length >= 8 && /[A-Za-z]/.test(v) && /\d/.test(v) && !TYPE_NAME.test(v);
}

/**
 * The keys no other rule reads, because each stands where another key has its value (`The login: token = …`, `note: "token: …"`) or in the
 * marks of Markdown. The value is on the same line.
 */
function maskOtherKeys(text: string, hit: HitFn): string {
  const line = lineFinder(text);
  let out = "";
  let done = 0;
  ANY_KEY.lastIndex = 0;
  for (let m = ANY_KEY.exec(text); m; m = ANY_KEY.exec(text)) {
    const key = m[1]!;
    const close = m[2] ?? "";
    const sep = m[3]!;
    if (!isSecretName(key) || !text.startsWith(close, m.index - close.length)) continue;
    if (sep === "=" && !close) continue; // TIGHT_ASSIGN reads it
    // No blank behind the ":": an ID, an address, an image or a path (`dir:session:x1`, `//session:80/v1`, `token-api:1.2.0-rc1`, `shop.token:run1`).
    if (sep === ":" && !close && (/[:/@]/.test(text.charAt(m.index - 1)) || key.includes(".") || !isSecretOption(key))) continue;
    const from = m.index + m[0].length;
    ANY_VALUE.lastIndex = from;
    let value = ANY_VALUE.exec(text)?.[0];
    if (value === undefined || !isValueText(key, value) || isSafe(value) || JOINED.test(value)) continue;
    const start = text.slice(from, from + 300);
    if (CALL.test(start) || ENV_REF_AT.test(start)) continue;
    if (!/["'`]$/.test(value)) {
      REST_OF_RUN.lastIndex = from + value.length;
      value += REST_OF_RUN.exec(text)![0]; // it matches nothing too
    }
    ANY_KEY.lastIndex = from + value.length;
    if (!hit("key value", value, line(from), key)) continue;
    // The quotes stay as they are, also one that does not close: the text behind them is then read as before.
    const open = /^(?:\\?["'`])?/.exec(value)![0];
    out += `${text.slice(done, from)}${open}${MASK}${value.length > open.length && value.endsWith(open) ? open : ""}`;
    done = from + value.length;
  }
  return out + text.slice(done);
}

/**
 * Whether the line under an empty variable (`API_KEY=`, at `offset` in `text`) is the next variable of the file and so not its value.
 * Such a file has no value on the next line, but a person can write one there, so only what cannot be a secret counts as a variable:
 * - it is not indented more than the empty one (an INI file goes on with a value that way), and both are written as `NAME=`;
 * - its name is made of plain words, in the letter case of the empty one: random text and base64 mix the cases and the digits;
 * - a name of one word says less (`QUJD=` is base64, `abc=8sk2x` can be a password): it is a word for a secret, whose value is masked
 *   under that name, or a value that does not look random is behind it (`PORT=5432`, `DEBUG=true`; no letters and digits mixed, no `aB`).
 */
function isNextVariable(text: string, offset: number, key: string, sep: string): boolean {
  if (!EMPTY_VARIABLE.test(sep)) return false;
  const lead = VARIABLE_LEAD.exec(text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset));
  if (!lead || sep.length - 1 - sep.lastIndexOf("\n") > lead[1]!.length) return false;
  const from = offset + key.length + sep.length;
  const next = NEXT_VARIABLE.exec(text.slice(from, from + 210));
  if (!next) return false;
  const name = next[1]!;
  const behind = next[2]!;
  const both = name + key;
  if (both !== both.toUpperCase() && both !== both.toLowerCase()) return false;
  const words = name.split(/[_.]+/);
  if (!words.every((w) => NAME_WORD.test(w))) return false;
  if (words.length > 1 || SECRET_WORD.test(name)) return true;
  return /^[a-z]{3,}$/i.test(name) && /^[^=,;)}\]]/.test(behind) && !(/[a-z]/i.test(behind) && /\d/.test(behind)) && !/[a-z][A-Z]/.test(behind);
}

/**
 * The lines behind a key and a `\` (`PASSWORD = \`, then `abc=def`), or behind a value that ends in one (`PASSWORD=ab\`, then `cd`): the
 * value, whatever they look like. Not what a `\` behind a blank goes on with (`API_KEY=x \`, then `./run.sh`). `before` is the text as it came,
 * as the `\` is masked by now. What the other rules found on these lines is masked by now too, so a choice lets nothing of it through.
 */
function maskContinued(before: string, text: string, hit: HitFn): string {
  if (!before.includes("\\")) return text;
  const was = before.split("\n");
  const lines = text.split("\n");
  let key = "";
  /** What the next line is: all of it the value (behind a key and a `\`), more of the value on this one, or nothing of it. */
  let goesOn: "value" | "more" | "no" = "no";
  for (let i = 0; i < was.length; i++) {
    const line = lines[i]!;
    const value = line.trim();
    if (value === "") goesOn = "no";
    if (goesOn !== "no" && HOLDS_TEXT.test(value) && !isSafe(value) && hit("key value", value, i + 1, key)) {
      const indent = indentOf(line);
      lines[i] = `${line.slice(0, indent)}${MASK}${line.slice(indent + value.length)}`;
    }
    if (!was[i]!.trimEnd().endsWith("\\")) {
      goesOn = "no";
      continue;
    }
    if (goesOn === "value") continue;
    const m = LINE_ASSIGN.exec(was[i]!);
    const own = m && isSecretName(m[3]!) ? m[5]!.trim() : "";
    const quote = openQuote(own);
    // A string that closes on a later line is no such value: `redactLines` has read it whole.
    const more = TEXT_GOES_ON.test(own) && !(quote && closingLine(was, i, quote) >= 0);
    if (goesOn === "no" && own) key = m![3]!;
    goesOn = own === "\\" ? "value" : more || (goesOn === "more" && TEXT_GOES_ON.test(was[i]!)) ? "more" : "no";
  }
  return lines.join("\n");
}

/** A key with nothing behind it, at the end of a line (the last 100 characters of one), and not where another key has its value. */
const KEY_AT_END = /(?<![A-Za-z0-9_.-]|[:=][ \t]{0,4}["'`]?)([A-Za-z_][A-Za-z0-9_.-]{0,80})["'`]?[ \t]*[:=]$/;
/** A sign in front of a text: the mark of a list or of a comment, or a bracket. */
const SIGN = /^\s*([^\s\p{L}\p{N}"'`\\$•]{1,8})\s+(?=\S)/u;
/** One text behind such a sign, in quotes or without a blank, and what can stand between two and behind the last. */
const SIGN_ITEM = /(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s,"'`]+(?![^\s,"'`]))/y;
const SIGN_COMMA = /\s*,\s*/y;
const SIGN_END = /^[\s\])};,]*(?:(?:#|\/\/).*)?$/;
/** Behind a sign, no value: another assignment (`- LOG_LEVEL=debug`; base64 ends in its "=") or an address. */
const SIGN_OTHER = /^(?:[A-Za-z_][\w.-]{0,80}=(?!=|$)|[a-z][a-z0-9+.-]{0,20}:\/\/)/;

/**
 * The secrets in a list under a key (`api_keys:`, then `- …` on each line, or `[ … ]`), and one behind the "#" of a comment there. The sign is no
 * value, so no other rule looks behind it. Only a text that looks like a secret (`isValueText`), and only where nothing but such texts is on the
 * line: a sentence, a plain word and another assignment stay. `before` is the text as it came, as a key can be masked by now.
 */
function maskBehindSigns(before: string, text: string, hit: HitFn): string {
  const was = before.split("\n");
  const lines = text.split("\n");
  const keyOf = (line: string): string => {
    const key = KEY_AT_END.exec(line.trimEnd().slice(-100))?.[1];
    return key && isSecretName(key) ? key : "";
  };
  for (let i = 0; i < was.length; i++) {
    const key = keyOf(was[i]!);
    if (!key) continue;
    let first = "";
    for (let j = nextText(was, i); j < was.length; j++) {
      if (was[j]!.trim() === "") continue;
      const sign = SIGN.exec(was[j]!)?.[1];
      // Up to the first line that is no entry of this list, or a key with a list of its own: so each line is read once.
      if (!sign || (first && sign !== first) || keyOf(was[j]!)) break;
      first = sign;
      const line = lines[j]!;
      let at = SIGN.exec(line)?.[0].length;
      if (at === undefined) continue;
      const found: { from: number; value: string }[] = [];
      for (;;) {
        SIGN_ITEM.lastIndex = at;
        const value = SIGN_ITEM.exec(line)?.[0];
        if (value === undefined) break;
        found.push({ from: at, value });
        at += value.length;
        SIGN_COMMA.lastIndex = at;
        const comma = SIGN_COMMA.exec(line)?.[0];
        if (comma === undefined) break;
        at += comma.length;
      }
      if (!SIGN_END.test(line.slice(at))) continue;
      let out = "";
      let done = 0;
      for (const { from, value } of found) {
        if (!isValueText(key, value) || isSafe(value) || SIGN_OTHER.test(value) || !hit("key value", value, j + 1, key)) continue;
        out += line.slice(done, from) + quotedMask(value);
        done = from + value.length;
      }
      lines[j] = out + line.slice(done);
    }
  }
  return lines.join("\n");
}

/** What `hit` treats as no value: text that is only masks, quotes, spaces and separators (a value masked already). */
const ONLY_MASKS = new RegExp(`^(?:${MASK}|[\\s"'\`,;])*$`);

function redactUnsafe(text: string, policy: RedactPolicy | undefined, again: boolean): Redacted {
  let count = 0;
  const items: MaskItem[] = [];
  const hit: HitFn = (kind, value, line, key) => {
    // A value that is masked already is masked again as before (counted, not an item, never let through).
    const real = !ONLY_MASKS.test(value);
    const item: MaskItem = { line, ...(key !== undefined ? { key } : {}), kind };
    if (real && policy && !policy.decide(item, value)) return false;
    count++;
    if (real) items.push(item);
    return true;
  };
  let t = maskPem(text, hit);
  const at1 = lineFinder(t);
  t = t.replace(WEBHOOK, (m, base: string, off: number) => (hit("webhook url", m.slice(base.length), at1(off + base.length)) ? `${base}${MASK}` : m));
  t = maskUrlCredentials(t, hit);
  t = maskDsn(t, hit);
  t = redactLines(t, hit);
  t = maskXml(t, hit);
  /**
   * Whether a name with another key behind it is only a name. Judged on the text as it came: a mask can end what makes it JSON, and
   * then a choice would change what the preview lists. A text that was redacted before was judged then, when it was whole.
   */
  let onlyNames = (again || null) as boolean | null;
  const at2 = lineFinder(t);
  t = t.replace(KEYED_VALUE, (m, q: string, key: string, sep: string, value: string, off: number, all: string) => {
    if (!isSecretName(key) || isSafe(value)) return m;
    // `{"name": "credentials", "kind": "table"}`: a name in a list and the next key, no name and its value.
    if (sep.trim() === "," && KEY_BEHIND.test(all.slice(off + m.length, off + m.length + 80)) && (onlyNames ??= isPlainData(maskNamedValues(text, false, () => true).rest))) return m;
    if (!hit("key value", value, at2(off + m.length - value.length), key)) return m;
    return `${q}${key}${q}${sep}${quotedMask(value)}`;
  });
  const at3 = lineFinder(t);
  t = t.replace(SQL_PASSWORD, (m, kw: string, sep: string, value: string, off: number) => {
    if (isSafe(value)) return m;
    if (!hit("sql password", value, at3(off + m.length - value.length), kw.replace(/[ \t]+/g, " ").toUpperCase())) return m;
    return `${kw}${sep}${quotedMask(value)}`;
  });
  const at4 = lineFinder(t);
  t = t.replace(NPM_AUTH, (m, lead: string, value: string, off: number) => (isSafe(value) || !hit("key value", value, at4(off + lead.length), "_auth") ? m : `${lead}${MASK}`));
  const at5 = lineFinder(t);
  t = t.replace(AUTH_SCHEME, (m, key: string, sep: string, value: string, off: number) => {
    if (!isSecretName(key) || isSafe(value) || !hit("bearer", value, at5(off + m.length - value.length), key)) return m;
    return `${key}${sep}${MASK}`;
  });
  // Both rules below; each needs the lines of the text it reads, as the first one's masks move what stands behind them.
  let assignedAt = lineFinder(t);
  const assigned = (m: string, q: string, key: string, sep: string, value: string, offset: number, all: string): string => {
    if (!isSecretName(key) || isSafe(value)) return m;
    const from = offset + m.length - value.length;
    if (ENV_REF_AT.test(all.slice(from)) || SCHEME_DONE.test(all.slice(from, from + 24))) return m;
    // The same when its credential was let through: the scheme's name is no second value.
    if (policy && SCHEME.test(all.slice(from, from + 24)) && SCHEME_DONE.test(policy.strip(all.slice(from).split("\n", 1)[0]!))) return m;
    // A key on the next line is not the value of this one.
    if (sep.includes("\n") && value.endsWith(":") && /^\s?$/.test(all.slice(from + value.length, from + value.length + 1))) return m;
    // Nor is a sign there that no letter or digit follows ("#", "-").
    if (sep.includes("\n") && !/^["'`]/.test(value) && !HOLDS_TEXT.test(/^\S*/.exec(all.slice(from))![0])) return m;
    if (!q && isNextVariable(all, offset, key, sep)) return m;
    if (!hit("key value", value, assignedAt(from), key)) return m;
    return `${q}${key}${q}${sep}${quotedMask(value)}`;
  };
  t = t.replace(TIGHT_ASSIGN, (m, q: string, key: string, sep: string, value: string, offset: number, all: string) => {
    // A quote behind the `=` opens a value only where a word of a command can start; else it ends the string the name is in.
    if (/^["']/.test(value) && (JOINED.test(value) || !/^[\s;|(&"']?$/.test(all.slice(Math.max(0, offset - 1), offset)))) return m;
    return assigned(m, q, key, sep, value, offset, all);
  });
  assignedAt = lineFinder(t);
  t = t.replace(INLINE_ASSIGN, assigned);
  const at6 = lineFinder(t);
  t = t.replace(BEARER, (m, word: string, sep: string, off: number) =>
    hit("bearer", m.slice(word.length + sep.length), at6(off + word.length + sep.length)) ? `${word}${sep.includes("\n") ? sep : " "}${MASK}` : m,
  );
  const at7 = lineFinder(t);
  t = t.replace(JWT, (m, off: number) => (hit("jwt", m, at7(off)) ? MASK : m));
  for (const re of TOKENS) {
    const at = lineFinder(t);
    t = t.replace(re, (m, ...a: unknown[]) => (hit("token", m, at(offsetOf(a))) ? MASK : m));
  }
  t = maskHex(t, hit);
  const at8 = lineFinder(t);
  t = t.replace(RUN, (run, off: number) => (highEntropy(run) && hit("high entropy", valueOfRun(run), at8(off)) ? MASK : run));
  // Second net: a line the rules above missed but that still looks like it holds a secret is masked whole.
  t = t
    .split("\n")
    .map((line, i) => {
      // The shortest line it can find something in is `pin=abc123`.
      if (line.length < 10 || !secretLike(line.replace(REFS, ""))) return line;
      // Within a build, a line that looks secret only because of values let through already stays as it is.
      if (policy && !secretLike(policy.strip(line).replace(REFS, ""))) return line;
      if (!hit("secret-looking line", line.trim(), i + 1)) return line;
      return `${line.slice(0, line.length - line.trimStart().length)}${MASK} (line hidden: it looked like it held a secret)`;
    })
    .join("\n");
  // Behind all the others, so that they can only hide more: with their masks in the text the others would find less.
  let read = maskOtherKeys(again ? t : maskNamedValues(t, onlyNames === false, hit).text, hit);
  read = maskContinued(text, read, hit);
  // Each key that starts a line, read by itself: INLINE_ASSIGN took some for what stands behind the key above, and then not what stands
  // behind them (`A_KEY=`, `B_SECRET=` and a value under both). One with nothing behind it is read as it came: it can be masked by now.
  const was = text.split("\n");
  const lines = read.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const empty = EMPTY_KEY.exec(was[i]!);
    const key = empty ?? LINE_VARIABLE.exec(lines[i]!);
    if (!key || !isSecretName(key[3]!)) continue;
    const end = empty ? nextText(lines, i) : i;
    const all = empty ? [was[i], ...lines.slice(i + 1, end + 1)].join("\n") : lines[i]!;
    INLINE_ASSIGN_AT.lastIndex = key[1]!.length;
    const m = INLINE_ASSIGN_AT.exec(all);
    if (!m) continue;
    assignedAt = (off) => i + lineFinder(all)(off);
    const masked = assigned(m[0], m[1]!, m[2]!, m[3]!, m[4]!, m.index, all);
    if (masked === m[0]) continue;
    const done = key[1] + masked + all.slice(m.index + m[0].length);
    lines[end] = done.slice(done.lastIndexOf("\n") + 1);
  }
  read = maskBehindSigns(text, lines.join("\n"), hit);
  // With those masks in it, the others may read the text another way: once more, so that a later pass finds nothing new.
  const last = again || read === t ? null : redactUnsafe(read, policy, true);
  t = last?.text ?? read;
  if (last) {
    count += last.items.length;
    items.push(...last.items);
  }
  // Line numbers of the redacted text must be the file's own: a rule that joined or split lines is a failure.
  if (t.split("\n").length !== text.split("\n").length) throw new Error("redaction changed the number of lines");
  return { text: t, count, items };
}

/** A line without the "\r" at its end. By hand: a pattern for it is quadratic on many of them. */
function withoutReturn(line: string): string {
  let end = line.length;
  while (line[end - 1] === "\r") end--;
  return line.slice(0, end);
}

/**
 * `redactUnsafe` that fails closed: on any error the whole text is masked (`failed`, empty text, no items). The rules read a file from
 * Windows without its "\r", which "." and "$" of a pattern do not know; each line gets it back, a masked one too.
 */
function redactWith(text: string, policy: RedactPolicy | undefined, again = false): Redacted {
  try {
    if (!text.includes("\r")) return redactUnsafe(text, policy, again);
    const lines = text.split("\n");
    const bare = lines.map(withoutReturn);
    const r = redactUnsafe(bare.join("\n"), policy, again);
    const sent = r.text.split("\n").map((l, i) => l + lines[i]!.slice(bare[i]!.length));
    return { ...r, text: sent.join("\n") };
  } catch {
    return { text: "", count: 0, failed: true, items: [] };
  }
}

/**
 * `text` with secret values replaced by MASK, how many were replaced, and where each was (`items`: line, key name, kind;
 * never the value). Never returns the raw text on an error. Pure: no choice or list of a build applies (`secretIn` and the
 * export's checks use it as it is).
 */
export function redactText(text: string): Redacted {
  return redactWith(text, undefined);
}

/** Why `text` must not be kept as it is, or null: what `redactText` would mask. The secret itself is never part of the answer.
 *  Never affected by a "send as it is" choice or the "not a secret" list: an import file or a decision holding a secret is refused. */
export function secretIn(text: string): string | null {
  const r = redactText(text);
  if (r.failed) return "could not be checked for secrets";
  return r.count > 0 ? "looks like it holds a secret value (a password, key, token or connection string)" : null;
}

/** A JSON value with every string redacted (keys and structure kept), for the files written next to a
 *  handoff prompt. A string that cannot be redacted becomes MASK (fail closed). Within a build, the values the build let
 *  through stay as they are in the prompt. The strings are as they were typed, so every rule applies (not `redactAgain`). */
export function redactValue<T>(v: T): T {
  if (typeof v === "string") {
    const r = redactWith(v, active?.again());
    return (r.failed ? MASK : r.text) as T;
  }
  if (Array.isArray(v)) return v.map((x) => redactValue(x)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactValue(x)])) as T;
  return v;
}
