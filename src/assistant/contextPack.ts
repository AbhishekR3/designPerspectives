/**
 * Context packs (Wave 1, design item 2): the data blocks of one BMO prompt, built by a pure function from items
 * the caller assembled (model text, earlier turns, decision records, scan facts, code excerpts, doc sections).
 *
 * - The blocks come in the template's fixed order, and the first block is a **manifest**: what the material holds
 *   (items and tokens per block, and the block's budget) and what was left out and why.
 * - Budget: `totalTokens` is an input (the run size limit minus the system text; no number is hard-coded here). A
 *   block the template gives a share (`Template.shares`) may use at most that fraction of it (the code block also
 *   at most `codeCapTokens`); an unused share does not pass on. Items go in first-fit in the order given (their
 *   rank), whole: an item is never cut here, and each item that does not fit is named in the manifest. A block with
 *   no share is a required core block: it is never dropped (a prompt over the size limit is refused by `runTask`).
 *   Items the request asked for by key (`include`, Wave 33) go in before the shares are filled and use none of them.
 * - Redaction: every item is redacted (`redactText`) before it is measured, and the same text goes into the block
 *   and into the cite index. The assembled block must need no further redaction, or the prompt is refused, so the
 *   index always equals what was sent.
 * - Visibility: items a `VisibilityRule` hides (by object ID or path) never enter a pack; lines of dp's own text (model
 *   text, lints, decisions) that name a hidden ID, a hidden element's quoted name, a relationship touching one, or a hidden
 *   path are taken out (what the person typed is kept as typed); and the manifest never names them (a rule adds one line, with no names
 *   or counts). This is the second net: the version a pack is built from does not hold the hidden parts any more (Wave 19, `sight.ts`).
 * - Same input, same bytes: no dates, items in the order given, maps sorted where they become text.
 *
 * `PACK_FIELDS` says, for every field a panel shows about an object (the core fields and every `dp.*` key), where
 * it goes in a pack: always, under a lens section, or left out (named in the manifest with the reason). A new kind
 * of data is added there, in one place.
 */

import { createHash } from "node:crypto";
import type { CodeSource } from "../core/codeFiles.js";
import { trimEndSlashes, trimSlashes } from "../core/util.js";
import { buildIndex, getProps, TAG_PREFIX } from "../core/modelEdits.js";
import type { Workspace } from "../core/workspace.js";
import { ATTACHMENT_HASH_RE, OBSERVED_CALL_LABEL, type BmoPackInfo, type Decision, type DecisionLink, type Section, type SeenBy } from "../shared/types.js";
import { BmoError, estimateTokens } from "./backend.js";
import type { CiteAnswer, CiteFile, CiteIndex, Matchable } from "./citations.js";
import type { ObjectExcerpt, Sent } from "./codeExcerpts.js";
import { isContextFile } from "./contextFile.js";
import { sectionsOf, type MarkdownSection } from "./markdownSections.js";
import { asLines, oneRow } from "./modelText.js";
import { callText, isSettled, masksIn, type CallExcerpt, type CallShown } from "./observedCall.js";
import { dataBlock, fenced, type Block, type BlockName, type Template } from "./prompts.js";
import { MASK } from "../shared/secretFields.js";
import { readImpact, signed } from "../shared/characteristics.js";
import { redactItem, redactText, type FileSelector } from "./redact.js";

// ------------------------------------------------------------------ inputs

/** What a person may not see: object IDs and path prefixes. `visibilityOf` (sight.ts) makes it from the "Cannot see" list of their role. */
export interface VisibilityRule {
  ids: ReadonlySet<string>;
  paths: readonly string[];
  /** Worked out from the whole version, because the version a pack is built from does not hold the hidden parts. Set for a role with a list also when that hides nothing now. */
  role?: {
    /** Names of the hidden elements. */
    names: readonly string[];
    /** Whether a path of the code folder is closed; `paths` then says only what to look for in a text. */
    closes(rel: string): boolean;
    /** Whether a part that the person can see holds this word, or this name, itself. A line with it tells them nothing then, and one that went missing would. */
    saysWord(word: string): boolean;
    saysName(name: string): boolean;
  };
}

export const NO_HIDDEN: VisibilityRule = { ids: new Set<string>(), paths: [] };

/**
 * What an item is (the cite index reads each kind its own way). `attachments`: the list of attached files, one numbered line
 * each (`listed` says which file each line is); `attachment`: the contents of one attached text file (Wave 16a). `answer`: one
 * statement of an earlier part's answer (the combine turn, Wave 33). `digest`: what dp noted of the code of one part, its summary, or a
 * section of the map (Wave 22, digestPack.ts); only the lines in `cites` can be cited. `call`: an observed call (Wave 29, observedCall.ts), which
 * is redacted by itself: nothing that this prompt lets through reaches it.
 */
export type PackItemKind = "model" | "file" | "doc" | "decision" | "fact" | "note" | "sticky" | "comment" | "attachments" | "attachment" | "help" | "answer" | "digest" | "call" | "plain";

/** One file of the attached-files list: line `n` of the list ("n. ...") is `listed[n - 1]`. */
export interface ListedAttachment {
  /** Unique in the list: a stored file's sha256, or `local:<n>` for a file on the person's computer (its path is never sent). */
  key: string;
  /** The name it is listed under (a file on the person's computer: its file name). */
  name: string;
  /** A stored file's sha256. */
  hash?: string;
}

/** One item of a block, placed whole or left out whole. */
export interface PackItem {
  /** Unique in the pack, stable: `object:api`, `file:src/x.ts`, `doc:README.md:12`, `decision:0003`, `turn:2`. */
  key: string;
  /** What the manifest calls it when it is left out ("the file src/x.ts"). */
  what: string;
  /** The text as placed (before redaction; the pack redacts it). */
  text: string;
  kind: PackItemKind;
  /** file, doc, fact: the path it comes from (the visibility rule's path check). */
  path?: string;
  /** doc, help: the section heading. */
  heading?: string;
  /** help: the help section's ID (`README.md#install`); decision: the number ("0003"); fact: the fact ID; note: the object's ID; sticky: the sticky's ID; comment: the thread's ID; attachment: the file's sha256. */
  id?: string;
  /** sticky: the key of the diagram that holds it. */
  diagram?: string;
  /**
   * In a block with `separate`: the name of this item's own data block, written by dp (a comment's "comment by <author>, not
   * reviewed"). Made safe here: only letters, digits, spaces and a few marks are kept.
   */
  label?: string;
  /**
   * Set on an item that goes first under the budget (a resolved thread: "a resolved thread"): it is placed only when every
   * item of the block without it fitted, and the manifest says why it went.
   */
  lowRank?: string;
  /** decision: its title; attachment: the file's name. */
  title?: string;
  /** attachments: the file each numbered line lists. */
  listed?: readonly ListedAttachment[];
  /** model: the object IDs the item is about (the visibility rule's ID check). */
  ids?: readonly string[];
  /** Wave 33: the objects the item belongs to when `ids` is not that (a file: whose code it is), for the splitter of a question. */
  of?: readonly string[];
  /** Its place in line for the block's share, lower first (default 0, then the order given); it is placed in the order given all the same. */
  rank?: number;
  /** Wave 33: what the manifest counts it under when it is left out ("statement" + "of part 2": one line for all of them, not one for each). */
  group?: { one: string; of: string };
  /** answer: which statement it is, how it was rated and what it cited. */
  answer?: Omit<CiteAnswer, "text">;
  /** digest: its lines that can be cited, by the ref of a cite of the kind "fact". `line`: as it stands in `text`; `says`: what of it a quote must be in. A line that redaction changed cannot be cited. */
  cites?: readonly { ref: string; line: string; says: string }[];
  /** call: the lines of its two messages as they stand in `text`. */
  call?: NonNullable<CiteIndex["call"]>;
  /** digest: what its text names, so that a statement about it needs a cite. */
  names?: readonly Matchable[];
  /** file, doc: what the preview lists. */
  sent?: Sent;
  /** Typed by the person (the question, earlier turns): placed as written, never filtered line by line. */
  typed?: boolean;
  /**
   * attachment, call: the values masked when the file was read (`redactAttachmentText`), before the item came to the pack. Its
   * text is masked already, so the pack's own redaction finds nothing more: these count for the prompt when the item is placed.
   */
  premasked?: number;
  /** call: dp's rules were just run over exactly this text and found nothing more (`isSettled`), so the pack does not do it again. */
  settled?: true;
}

export interface PackBlockInput {
  name: BlockName;
  items: PackItem[];
  /** A fixed line placed before the items (written by dp, never content). */
  head?: string;
  /** Between items; default "\n". */
  joiner?: string;
  /**
   * "end": the last item has the best rank (earlier turns: newest first), and the items kept are one unbroken tail: from
   * the first item (from the end) that does not fit, every earlier one is left out too, so no turn is skipped between
   * kept turns. The items are still placed in the order given. "start" (the default): first-fit in rank order.
   */
  rankFrom?: "start" | "end";
  /** Each item is its own data block, named by its `label` (comments: the author outside the text). The head is not used. */
  separate?: boolean;
}

/** How the key of an attached file starts (`PackItem.key`); a stored file's sha256 follows. */
export const ATTACHMENT_KEY = "attachment:";
/** How the key of a file picked on the person's computer starts: it is read for one run and never stored. */
export const LOCAL_FILE_KEY = `${ATTACHMENT_KEY}local:`;

/** One thing left out of a pack, and why. Only `what` and `reason` are in the prompt; the rest is for the caller's own summaries and the splitter. */
export interface LeftOut {
  what: string;
  /** Starts with one of: "budget", "lens", "not opened", "left out on purpose", "not carried yet". */
  reason: string;
  block?: BlockName;
  /** The item was sent, cut: this names the part after the cut. */
  cut?: boolean;
  /** With `cut`: cut there only because the context window is small, so more of it goes in when less is asked for at once (Wave 33). */
  small?: boolean;
  /** A drop for size: "share" (the block's share of the size limit), "cap" (the code cap) or "files" (over the number of code files one prompt opens). */
  by?: "share" | "cap" | "files";
  /** Wave 33: the item's key (`PackItem.key`), where `include` can bring it back whole. */
  key?: string;
  /** Wave 33: the objects it belongs to, for the splitter of a question. */
  of?: readonly string[];
  /** Wave 33: what it would have taken, for an item the pack measured. */
  tokens?: number;
  /** The evidence digest itself lists it, with the reason: the manifest counts it (this many files) and does not list it again. */
  inDigest?: number;
}

export interface PackInput {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  template: Template<any>;
  blocks: PackBlockInput[];
  /** Tokens the blocks may use together (the run size limit minus the system text), or null: no limit. */
  totalTokens: number | null;
  /** The code block uses at most this many tokens as well (the ask task's cap), or null/undefined: only its share. */
  codeCapTokens?: number | null;
  /** A block whose first item always goes in, whatever its share: what the task is about (Wave 14a, a small context window). */
  keepFirst?: BlockName;
  /** Wave 33: the keys of items that always go in. Set (also empty) only for a request that may ask for them: then `info.leftOut` says which left-out items it can. */
  include?: ReadonlySet<string>;
  /** Wave 33: the keys of items the prompt makes no sense without (the best statement of every part): they always go in, or the prompt is too large. */
  must?: ReadonlySet<string>;
  /** Wave 33: names a statement may use that need a cite although nothing here is about them (what the parts' answers named). */
  names?: readonly Matchable[];
  /** Wave 33: decision numbers named the same way. */
  namedDecisions?: ReadonlySet<string>;
  hidden?: VisibilityRule;
  /** What the caller already left out (files not opened, sections the lens hides, fields left out on purpose). */
  leftOut?: LeftOut[];
  /** The model version the prompt is built from: IDs in model text resolve against it for the cite index. */
  workspace?: Workspace;
}

export interface PackManifest {
  included: { block: BlockName; items: number; tokens: number; budget: number | null }[];
  leftOut: LeftOut[];
}

export interface ContextPack {
  /** The data blocks, manifest first, as placed in the user text. */
  blocks: Block[];
  /** The file excerpts and doc sections placed (what the preview lists). */
  attachments: Sent[];
  /** Everything a cite may point at: built from the same redacted text as the blocks. */
  index: CiteIndex;
  manifest: PackManifest;
  /** What the preview and the run log show. */
  info: BmoPackInfo;
  /** sha1 over the blocks' text. */
  hash: string;
  /** The keys of the items placed, `head:<block>` for a block's head line, and `manifest` (Wave 25a: which masked items the prompt holds). */
  placed: string[];
  /** The items placed with what each takes and belongs to (Wave 33: what the splitter counts). */
  items: { key: string; block: BlockName; tokens: number; of: readonly string[] }[];
  /** Every item the pack could hold, by block, with its text as sent; the block's head line is one more. `placed`: it is in the prompt (`seenByOf`). */
  texts: ReadonlyMap<string, readonly { key: string; text: string; placed: boolean }[]>;
}

// ------------------------------------------------------------------ the fields an object's panels show (screen parity, COD-11)

type FieldScope = "element" | "relationship" | "flow" | "diagram";
type FieldPack = "always" | { section: Section } | { leftOut: string };

const ON_PURPOSE_SECRET = "left out on purpose: it may hold secrets, tokens or personal data";
const NOT_YET = "not carried yet";

/**
 * Every field a panel shows about an element, a relationship, a flow or a diagram, and where a pack carries it. The
 * keys are the core fields and every key of `DP_PROPERTY_KEYS` (tests/unit check both lists stay covered).
 */
export const PACK_FIELDS: Record<string, { scopes: FieldScope[]; pack: FieldPack }> = {
  name: { scopes: ["element", "relationship", "flow", "diagram"], pack: "always" },
  description: { scopes: ["element", "relationship", "flow", "diagram"], pack: "always" },
  technology: { scopes: ["element", "relationship"], pack: "always" },
  tags: { scopes: ["element"], pack: "always" },
  url: { scopes: ["element", "relationship"], pack: { leftOut: "left out on purpose: a link may hold a token" } },
  parent: { scopes: ["element"], pack: "always" },
  relationships: { scopes: ["element"], pack: "always" },
  // Decision links in the pack: web links as origin and path only (no query, fragment or user:password@); code: paths with lines; local: path text as written.
  decisions: { scopes: ["element", "relationship"], pack: "always" },
  comments: { scopes: ["element", "relationship", "flow", "diagram"], pack: "always" },
  "sticky notes": { scopes: ["element", "relationship", "diagram", "flow"], pack: "always" },
  // Wave 16a: listed with who and when; a text file's contents redacted, images, PDFs and Office files listed only (packAttachments.ts).
  attachments: { scopes: ["element", "relationship"], pack: "always" },
  "dp.acks": { scopes: ["element", "relationship", "diagram", "flow"], pack: { leftOut: "left out on purpose: an acknowledgement of a finding names who wrote it" } },
  "dp.archType": { scopes: ["element"], pack: "always" },
  "dp.attachments": { scopes: ["element", "relationship", "diagram", "flow"], pack: "always" },
  "dp.catalog": { scopes: ["element"], pack: "always" },
  // Without who set the stars and when (`withoutPerson`, modelText.ts).
  "dp.characteristics": { scopes: ["element"], pack: { section: "characteristics" } },
  "dp.code.from": { scopes: ["relationship"], pack: { section: "code" } },
  "dp.code.key": { scopes: ["element"], pack: { section: "code" } },
  "dp.code.paths": { scopes: ["element", "relationship"], pack: { section: "code" } },
  "dp.code.to": { scopes: ["relationship"], pack: { section: "code" } },
  "dp.condition": { scopes: ["relationship"], pack: "always" },
  "dp.contract": { scopes: ["relationship"], pack: "always" },
  "dp.contract.seen": { scopes: ["relationship"], pack: { leftOut: "left out on purpose: a mark that a contract was checked names who checked it" } },
  "dp.cost": { scopes: ["element"], pack: { section: "cost" } },
  "dp.data": { scopes: ["element"], pack: "always" },
  "dp.data.access": { scopes: ["relationship"], pack: "always" },
  "dp.details": { scopes: ["element"], pack: { leftOut: "left out on purpose: detail tables often hold connection settings" } },
  "dp.endpoints": { scopes: ["relationship"], pack: { section: "code" } },
  "dp.example": { scopes: ["relationship"], pack: { leftOut: "left out on purpose: sample payloads may hold real data" } },
  "dp.flow": { scopes: ["flow"], pack: "always" },
  "dp.format": { scopes: ["relationship"], pack: "always" },
  "dp.kind": { scopes: ["relationship"], pack: "always" },
  "dp.level": { scopes: ["diagram"], pack: "always" },
  "dp.links": { scopes: ["element"], pack: { leftOut: "left out on purpose: a link may hold a token" } },
  "dp.notes": { scopes: ["element", "relationship"], pack: "always" },
  "dp.otel.service": { scopes: ["element"], pack: { section: "code" } },
  "dp.owner": { scopes: ["element"], pack: "always" },
  "dp.run.url": { scopes: ["element"], pack: { leftOut: "left out on purpose: the address a service runs at" } },
  "dp.sensitive": { scopes: ["element", "relationship"], pack: { leftOut: ON_PURPOSE_SECRET } },
  "dp.stages": { scopes: ["relationship"], pack: "always" },
  "dp.stepData": { scopes: ["flow"], pack: { leftOut: "left out on purpose: sample payloads may hold real data" } },
  "dp.stickies": { scopes: ["diagram", "flow"], pack: "always" },
  "dp.tag.*": { scopes: ["element"], pack: "always" },
  "dp.tradeoffs": { scopes: ["element"], pack: { section: "tradeoffs" } },
  "dp.ui.url": { scopes: ["element"], pack: { leftOut: "left out on purpose: the address a service runs at" } },
  "dp.usage": { scopes: ["element"], pack: { section: "usage" } },
  "dp.variant": { scopes: ["flow"], pack: "always" },
  "dp.variantOf": { scopes: ["flow"], pack: "always" },
};

/** The core fields of PACK_FIELDS (the rest are `dp.*` keys). */
export const CORE_FIELDS = ["name", "description", "technology", "tags", "url", "parent", "relationships", "decisions", "comments", "sticky notes", "attachments"] as const;

/**
 * Kinds of data most packs do not carry, named once in the manifest of every text pack without a block for them. Notes, sticky notes
 * and comments are carried since Wave 2b (REC-03): notes whatever the lens, comments by the rule of `packComments.ts`; attached files
 * since Wave 16a (`packAttachments.ts`). The coupling figures of Wave 7 go into the reviews only (Wave 11, COD-11: their coupling
 * block). A kind of data added later that packs do not carry yet is named here too.
 */
export const NOT_CARRIED_YET: readonly string[] = ["coupling figures (who depends on whom as numbers, instability, dependency cycles)"];

/**
 * What a pack leaves out about one element or relationship: the fields it holds that the lens hides or that are left
 * out on purpose, each named with its key and the reason. Fields it does not hold are not named.
 */
export function fieldLeftOuts(ws: Workspace, id: string, sections: readonly string[], lensName: string | null): LeftOut[] {
  const idx = buildIndex(ws);
  const el = idx.elements.get(id);
  const rel = el ? undefined : idx.relationships.get(id);
  const obj = el ?? rel;
  if (!obj) return [];
  const scope: FieldScope = el ? "element" : "relationship";
  const props = getProps(obj);
  const has = (key: string): boolean => {
    if (key === "url") return !!obj.url;
    if (key === "dp.tag.*") return Object.keys(props).some((k) => k.startsWith(TAG_PREFIX));
    if ((CORE_FIELDS as readonly string[]).includes(key)) return false;
    const v = props[key];
    return v !== undefined && v.trim() !== "" && v.trim() !== "[]";
  };
  const out: LeftOut[] = [];
  for (const key of Object.keys(PACK_FIELDS).sort()) {
    const f = PACK_FIELDS[key]!;
    if (!f.scopes.includes(scope) || f.pack === "always" || !has(key)) continue;
    if ("section" in f.pack) {
      if (!sections.includes(f.pack.section)) out.push({ what: `${key} of ${id}`, reason: `lens: ${lensName ? `the lens "${lensName}"` : "this task"} does not show ${f.pack.section}` });
    } else out.push({ what: `${key} of ${id}`, reason: f.pack.leftOut });
  }
  // A stage's sample payload is left out with the other samples; its name and description are sent.
  if (rel && /"example"\s*:/.test(props["dp.stages"] ?? "")) out.push({ what: `stage examples (dp.stages) of ${id}`, reason: "left out on purpose: sample payloads may hold real data" });
  return out;
}

// ------------------------------------------------------------------ items

const oneLineOf = (s: string | undefined, max: number): string => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export const plainItem = (key: string, what: string, text: string): PackItem => ({ key, what, text, kind: "plain" });

export const modelItem = (key: string, what: string, text: string, ids: readonly string[] = []): PackItem => ({ key, what, text, kind: "model", ids });

/** An observed call, or a part of one (Wave 29): its text was redacted until nothing more was found (`shownOf`). */
export function callItem(s: CallShown): PackItem {
  const lines = (x: CallExcerpt | undefined) => x && { first: x.span.first, lines: x.lines };
  const [request, reply] = [lines(s.request), lines(s.reply)];
  return {
    key: "call",
    what: "the observed call",
    text: callText(s),
    kind: "call",
    premasked: masksIn(s),
    ...(isSettled(s) ? { settled: true as const } : {}),
    call: { ...(request ? { request } : {}), ...(reply ? { reply } : {}) },
  };
}

/** A code excerpt of `objectExcerpts` (its `### path` title and numbered lines) as an item. */
export function fileItem(e: ObjectExcerpt): PackItem {
  const { path, first, lines, found } = e.sent;
  // A further excerpt of a file is an item of its own; one that a search found is called by its lines.
  return {
    key: first === undefined ? `file:${path}` : `file:${path}:${first}`,
    what: found && first !== undefined ? `${path}, lines ${first}-${first + lines - 1}` : `the file ${path}`,
    text: e.block,
    kind: "file",
    path,
    sent: e.sent,
  };
}

/** A decision link's path text: a web link as origin and path only (see `webOriginPath`), the repository path with its lines, or the local path (path text goes to BMO as written). */
const decisionLinkPath = (l: DecisionLink): string => {
  if (l.kind === "web") return webOriginPath(l.target);
  return l.kind === "code" && l.lines ? `${l.target}#L${l.lines.from}${l.lines.to !== l.lines.from ? `-L${l.lines.to}` : ""}` : l.target;
};

/** A web link as origin and path only: no user:password@, no query string and no fragment (they may hold a token). */
export function webOriginPath(target: string): string {
  try {
    const u = new URL(target);
    return `${u.protocol}//${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return target.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#@]*@/i, "$1").replace(/[?#].*$/, "");
  }
}

/** How much of one section of a decision goes in: beside the subject, and when the decision itself is what is asked about (Wave 11). */
const DECISION_SECTION_MAX = 1500;
export const DECISION_SECTION_FULL = 6000;

/**
 * One decision record as an item: its number, title, status and the text a person wrote. `full`: the decision is checked against the
 * design, so it goes in with longer sections, what would make a rejected option right, and when to look at it again; `onCut` hears of
 * a text that is longer still.
 */
export function decisionItem(d: Decision, full = false, onCut: () => void = () => undefined): PackItem {
  const cut = (s: string | undefined, max: number): string => {
    if (oneLineOf(s, Infinity).length > max) onCut();
    return oneLineOf(s, max);
  };
  const max = full ? DECISION_SECTION_FULL : DECISION_SECTION_MAX;
  const out = [`### Decision ${d.id}: ${cut(d.title, 300)}`, `Status: ${d.status} (${d.kind})`];
  // Who wrote it (COD-11: text written by people carries its author); the record names deciders, not roles.
  if (d.deciders.length) out.push(`Decided by: ${d.deciders.map((x) => cut(x, 100)).join(", ")}`);
  if (d.date) out.push(`Date: ${d.date}`);
  if (d.affects.length) out.push(`About: ${d.affects.join(", ")}`);
  if (d.context.trim()) out.push(`Context: ${cut(d.context, max)}`);
  if (d.decision.trim()) out.push(`Decision: ${cut(d.decision, max)}`);
  if (d.alternatives.length)
    out.push(
      "Alternatives:",
      ...d.alternatives.map(
        (a) =>
          `- ${cut(a.name, 200)}${a.whyNot ? `: ${cut(a.whyNot, full ? 1000 : 400)}` : ""}${full && a.wouldChooseIf.length ? ` (would be chosen if: ${cut(a.wouldChooseIf.join("; "), 1000)})` : ""}`,
      ),
    );
  const impacts = d.impacts.map((item) => {
    const read = readImpact(item);
    return read ? `${read.name} ${signed(read.change)}` : item;
  });
  if (d.impactsRaw !== undefined) impacts.push(d.impactsRaw);
  if (impacts.length) out.push(`Expected impact: ${cut(impacts.join(", "), max)}`);
  if (d.consequences.trim()) out.push(`Consequences: ${cut(d.consequences, max)}`);
  if (d.compliance?.trim()) out.push(`Compliance: ${cut(d.compliance, max)}`);
  if (full && d.appliesTo) out.push(`Applies to: ${cut(d.appliesTo, 400)}`);
  if (full && d.triggers.length) out.push("Look at it again when:", ...d.triggers.map((t) => `- ${cut(t.text, 500)}${t.met ? " (marked as happened)" : ""}`));
  // Links as path text only: a code or local file is never read here.
  if (d.links?.length) out.push("Links:", ...d.links.map((l) => `- ${cut(l.title, 200)} (${l.kind}: ${cut(decisionLinkPath(l), 600)})${l.note ? `: ${cut(l.note, 500)}` : ""}`));
  if (d.supersedes.length) out.push(`Replaces: ${d.supersedes.join(", ")}`);
  if (d.supersededBy.length) out.push(`Replaced by: ${d.supersededBy.join(", ")}`);
  return { key: `decision:${d.id}`, what: `decision ${d.id}`, text: asLines(out), kind: "decision", id: d.id, title: d.title };
}

/** One scan fact (its line as the evidence digest writes it) as an item. */
export const factItem = (id: string, line: string, path: string): PackItem => ({ key: `fact:${id}`, what: `the scan fact ${id}`, text: line, kind: "fact", id, path });

// ------------------------------------------------------------------ Markdown docs under the code root

export interface DocOptions {
  /** Names and IDs of the subject: a section is a candidate when it mentions one (rank: how many it mentions). */
  terms: string[];
  /** Paths a person picked (the `docs` selector): every section of them, first. */
  selected?: string[];
  /** Folder entries looked at, at most (default 200). */
  maxEntries?: number;
  /** Bytes of one section that are sent, at most (default 6,000): the rest is cut, and the manifest says where. */
  maxSectionBytes?: number;
  /** Sections offered to the pack, at most (default 30). */
  maxSections?: number;
  /**
   * Folders, relative to the code root, that are never walked: the project's own `architecture/` folder and its handoff
   * folder. "" closes the whole walk (the code root is inside one of them).
   */
  skip?: string[];
}

/** A dp model folder: `architecture/` holding a `workspace.json`, or any folder holding a `workspace.json` with dp's `designperspectives.json` beside it. */
function isModelFolder(code: CodeSource, rel: string, name: string): boolean {
  const at = (f: string) => (rel ? `${rel}/${f}` : f);
  if (code.kind(at("workspace.json")) !== "file") return false;
  return name === "architecture" || code.kind(at("designperspectives.json")) === "file";
}

const bytesOf = (s: string): number => Buffer.byteLength(s, "utf-8");
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const isMd = (p: string): boolean => /\.md$/i.test(p);

export interface DocItems {
  items: PackItem[];
  leftOut: LeftOut[];
  /** The notes in `leftOut` on sections that were cut: the lines behind the cut, first and last. */
  cuts: { note: LeftOut; path: string; label: string; lines: [number, number] }[];
}

/**
 * Sections of the Markdown files (`*.md`) under the code root, read through the file gate (the deny-list,
 * must-not-open, the ignore list, hidden paths) and redacted by it: ranked by how many of `terms` they mention,
 * then by path and line, or every section of the files a person picked. Each is one item, titled
 * `### path § Heading (lines a-b)` with the file's own line numbers. Deterministic for the same files and terms.
 * dp's model folders are not walked, at any depth (an `architecture/` folder holding `workspace.json`, or any folder
 * holding `workspace.json` and `designperspectives.json`), nor the folders in `skip` (the project's own model folder and
 * its handoff folder): the project's decisions come as decisions, and a handoff prompt is not documentation. Nor is a file that
 * `dp context --write` made.
 */
export function docItems(code: CodeSource, gate: FileSelector, opts: DocOptions): DocItems {
  const leftOut: LeftOut[] = [];
  const cuts: DocItems["cuts"] = [];
  if (!code.hasRoot) return { items: [], leftOut, cuts };
  const maxEntries = opts.maxEntries ?? 200;
  const maxBytes = opts.maxSectionBytes ?? 6000;
  const maxSections = opts.maxSections ?? 30;
  const selected = [...new Set((opts.selected ?? []).map((p) => p.replace(/\\/g, "/").replace(/^\.?\/+/, "")))];
  const found: string[] = [];
  const skip = new Set((opts.skip ?? []).map((p) => trimSlashes(p.replace(/\\/g, "/"))));
  if (opts.terms.length && !skip.has("") && !isModelFolder(code, "", "")) {
    const queue = [""];
    let walked = 0;
    while (queue.length && walked < maxEntries) {
      const d = queue.shift()!;
      for (const e of [...code.list(d)].sort((a, b) => cmp(a.name, b.name))) {
        if (e.name.startsWith(".") || e.name === "node_modules") continue;
        const rel = d ? `${d}/${e.name}` : e.name;
        if (++walked > maxEntries) break;
        if (e.type === "dir") {
          if (skip.has(rel) || isModelFolder(code, rel, e.name)) continue;
          queue.push(rel);
        } else if (isMd(rel)) found.push(rel);
      }
    }
  }
  const terms = [...new Set(opts.terms.map((t) => t.trim()).filter((t) => t.length >= 3))].sort(cmp);
  const res = terms.map((t) => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(t).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}_])`, "iu"));
  type Cand = { path: string; sec: MarkdownSection; score: number; pick: number };
  const cands: Cand[] = [];
  let closed = 0;
  const read = (rel: string, pick: number) => {
    const r = gate.read(rel);
    if ("refused" in r) {
      if (pick >= 0) leftOut.push({ what: `the doc ${rel}`, reason: `not opened: ${r.refused}`, block: "docs" });
      else closed++;
      return;
    }
    // Written by dp from the model, which the prompt has already: as a document it would look like a second source that agrees with it.
    if (isContextFile(r.text)) {
      if (pick >= 0) leftOut.push({ what: `the doc ${rel}`, reason: "left out on purpose: dp made it from the model, which is here already", block: "docs" });
      return;
    }
    for (const sec of sectionsOf(r.text)) {
      const body = sec.lines.join("\n");
      const score = pick >= 0 ? Infinity : res.filter((re) => re.test(body)).length;
      if (score > 0) cands.push({ path: rel, sec, score, pick });
    }
  };
  selected.forEach((rel, i) => {
    if (!isMd(rel)) leftOut.push({ what: `the doc ${rel}`, reason: "not opened: only Markdown files (.md) are read as docs", block: "docs" });
    else read(rel, i);
  });
  for (const rel of found) if (!selected.includes(rel)) read(rel, -1);
  if (closed)
    leftOut.push({
      what: `${closed} Markdown file${closed === 1 ? "" : "s"}`,
      reason: "not opened: closed by the file rules (hidden, closed by the intake or the ignore list, or likely to hold secrets)",
      block: "docs",
    });
  cands.sort((a, b) => {
    if (a.pick >= 0 || b.pick >= 0) return (a.pick < 0 ? Infinity : a.pick) - (b.pick < 0 ? Infinity : b.pick) || a.sec.start - b.sec.start;
    return b.score - a.score || cmp(a.path, b.path) || a.sec.start - b.sec.start;
  });
  const items: PackItem[] = [];
  for (const c of cands.slice(0, maxSections)) {
    const kept: string[] = [];
    let used = 0;
    for (const l of c.sec.lines) {
      const b = bytesOf(l) + 1;
      if (used + b > maxBytes && kept.length) break;
      kept.push(l.length > maxBytes ? l.slice(0, maxBytes) : l);
      used += b;
    }
    const first = c.sec.start;
    const last = first + c.sec.lines.length - 1;
    const sentLast = first + kept.length - 1;
    const heading = oneLineOf(c.sec.heading, 200);
    const label = `${c.path} § ${heading}`;
    const body = kept.map((l, i) => `${first + i}: ${l}`).join("\n");
    const text = `### ${label} (lines ${first}-${sentLast})\n\`\`\`\n${body}\n\`\`\``;
    if (sentLast < last) {
      const note: LeftOut = { what: `${label}, lines ${sentLast + 1}-${last}`, reason: `budget: cut after line ${sentLast}`, block: "docs", cut: true };
      leftOut.push(note);
      cuts.push({ note, path: c.path, label, lines: [sentLast + 1, last] });
    }
    const content = kept.join("\n");
    items.push({
      key: `doc:${c.path}:${first}`,
      what: `the doc section ${label}`,
      text,
      kind: "doc",
      path: c.path,
      heading,
      // What a person picked comes first, also before a section that a search found something in (`sentOnce` in runTask.ts).
      ...(c.pick >= 0 ? { rank: -2 } : {}),
      sent: { path: c.path, first, bytes: bytesOf(content), lines: kept.length, redactions: content.split(MASK).length - 1 },
    });
  }
  if (cands.length > maxSections)
    leftOut.push({ what: `${cands.length - maxSections} more doc sections that mention the subject`, reason: `budget: only the best ${maxSections} are considered`, block: "docs" });
  return { items, leftOut, cuts };
}

// ------------------------------------------------------------------ building a pack

const fmt = (n: number): string => n.toLocaleString("en-US");
const MAX_MANIFEST_LINES = 60;

/** The rule as the pack applies it: the hidden IDs plus the relationships that touch a hidden element, and the hidden elements' names, also as the model text quotes them. */
interface Hidden extends VisibilityRule {
  names: { name: string; quoted: string }[];
}

function expand(rule: VisibilityRule, ws: Workspace | undefined): Hidden {
  const quote = (names: Iterable<string>) => [...new Set(names)].map((name) => ({ name, quoted: JSON.stringify(name) })).sort((a, b) => cmp(a.quoted, b.quoted));
  if (rule.role) return { ...rule, names: quote(rule.role.names) };
  if (!rule.ids.size || !ws) return { ...rule, names: [] };
  const m = buildIndex(ws);
  const ids = new Set(rule.ids);
  for (const r of m.relationships.values()) if (ids.has(r.sourceId) || ids.has(r.destinationId)) ids.add(r.id);
  return { ids, paths: rule.paths, names: quote([...rule.ids].filter((id) => m.elements.has(id)).map((id) => m.elements.get(id)!.name)) };
}

/** Whether a word of a text is a hidden path, or one inside a hidden folder. */
const isHiddenPath = (p: string, rule: VisibilityRule): boolean =>
  rule.paths.some((h) => {
    const x = trimEndSlashes(h);
    return x !== "" && (p === x || p.startsWith(`${x}/`));
  }) &&
  (rule.role?.closes(p) ?? true);

/** The same for the file an item is made of. */
const isClosed = (p: string | undefined, rule: VisibilityRule): boolean => !!p && (rule.role ? rule.role.closes(p) : isHiddenPath(p, rule));

/** Kinds of items whose text a person wrote and can read as it is, whatever it names. */
const OWN_WORDS: ReadonlySet<PackItemKind> = new Set(["attachment", "answer"]);
/** Blocks whose left-out lines are about files the person can open, or a name they typed: kept whatever they name, since one that went missing would say that it is a hidden one. */
const OWN_FILES: ReadonlySet<BlockName | undefined> = new Set(["docs", "attached-files"]);
/** Whether the lines of an item are looked at one by one. */
const isLookedAt = (it: PackItem, rule: VisibilityRule): boolean => !(it.kind === "file" || it.kind === "doc" || it.kind === "help" || it.typed || (rule.role && OWN_WORDS.has(it.kind)));

/** Word tokens of model text that could be IDs: runs without spaces, quotes, brackets or separators. */
export const idTokens = (text: string): string[] => text.match(/[^\s"'`(),;[\]{}<>=]+/g)?.map((t) => t.replace(/[:.]+$/, "")) ?? [];

/** Whether a line of text names a hidden ID, a hidden element by its quoted name, or a hidden path (or a path inside a hidden folder). */
const mentionsHidden = (line: string, rule: Hidden): boolean =>
  rule.names.some((n) => line.includes(n.quoted) && !rule.role?.saysName(n.name)) || idTokens(line).some((t) => (rule.ids.has(t) || isHiddenPath(t, rule)) && !rule.role?.saysWord(t));

/** Text without the lines that name something hidden. */
function withoutHidden(text: string, rule: Hidden): string {
  if (!rule.ids.size && !rule.paths.length) return text;
  return text
    .split("\n")
    .filter((l) => !mentionsHidden(l, rule))
    .join("\n");
}

/** Whether a row may be shown, for a text that is no pack (agentContext.ts): the same second look at what was made from the version as the role sees it. */
export function linesSeen(rule: VisibilityRule): (line: string) => boolean {
  const hidden = expand(rule, undefined);
  return !hidden.ids.size && !hidden.paths.length ? () => true : (line) => !mentionsHidden(line, hidden);
}

const NUMBER = /(?<![\p{L}\p{N}_./:#-])\d[\d,]*(?:\.\d+)?(?![\p{L}\p{N}_])/gu;

function addNumbers(into: Set<string>, text: string): void {
  for (const m of text.matchAll(NUMBER)) {
    const raw = m[0].replace(/,+$/, "");
    into.add(raw);
    into.add(raw.replace(/,/g, ""));
  }
}

/** The numbered lines of a `### title` + fenced excerpt as sent: the first line number and the line texts. */
function excerptLines(text: string): { first: number; lines: string[] } {
  const all = text.split("\n");
  const open = all.findIndex((l) => l === "```");
  const close = all.lastIndexOf("```");
  const body = open >= 0 && close > open ? all.slice(open + 1, close) : [];
  let first = 0;
  const lines = body.map((l) => {
    const m = /^(\d+):(?: (.*))?$/.exec(l);
    if (m && !first) first = Number(m[1]);
    return m ? (m[2] ?? "") : l;
  });
  return { first: first || 1, lines };
}

/** How the ref of a line of a digest starts. No scan fact has such an ID, unless somebody wrote one into the stored scan to pass for a digest. */
export const DIGEST_REF = "digest:";

interface Placed {
  item: PackItem;
  red: string;
  redactions: number;
}

/** An ID that is one run of these characters, as dp makes them; a file edited by hand can have others. */
const PLAIN_ID = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

/** The text with each of these IDs as a space, where it stands on its own (a dot can follow it), so their digits are not taken for numbers. */
function withoutIds(text: string, ids: ReadonlySet<string>): string {
  // One look at each run of characters, whatever number of IDs there is: a whole system in one item has thousands.
  let longest = 0;
  for (const id of ids) longest = Math.max(longest, id.length);
  let rest = text.replace(/[A-Za-z0-9_.-]+/g, (run) => {
    // An ID ends where the run does, or before a dot.
    let end = run.length <= longest ? run.length : run.lastIndexOf(".", longest);
    for (; end > 0; end = run.lastIndexOf(".", end - 1)) if (ids.has(run.slice(0, end))) return ` ${run.slice(end)}`;
    return run;
  });
  for (const id of ids) if (!PLAIN_ID.test(id)) rest = rest.replace(new RegExp(`(?<![A-Za-z0-9_.-])${escapeRe(id)}(?![A-Za-z0-9_-])`, "g"), " ");
  return rest;
}

/** The cite index of the placed items (see `CiteIndex`): from the redacted text exactly as sent. */
function indexOf(placed: Placed[], ws: Workspace | undefined, i: Pick<PackInput, "names" | "namedDecisions">): CiteIndex {
  const idx: CiteIndex = {
    objects: new Map(),
    notes: new Map(),
    stickies: new Map(),
    comments: new Map(),
    attachments: new Map(),
    files: [],
    decisions: new Map(),
    facts: new Map(),
    names: [],
    numbers: new Set(),
  };
  const m = ws ? buildIndex(ws) : null;
  // Added up, never joined: many objects can share one long text, and adding makes no copy of it.
  const objectTexts = new Map<string, string>();
  const names = new Map<string, Matchable>();
  const addText = (id: string, text: string) => {
    const had = objectTexts.get(id);
    objectTexts.set(id, had === undefined ? text : `${had}\n${text}`);
  };
  const addName = (x: Matchable) => names.set(`${x.ref}\u0000${x.text}`, x);
  for (const p of placed) {
    const { item, red } = p;
    if (item.kind === "model") {
      const ids = new Set<string>();
      if (m) for (const t of idTokens(red)) if (m.elements.has(t) || m.relationships.has(t)) ids.add(t);
      for (const id of ids) addText(id, red);
      addNumbers(
        idx.numbers,
        withoutIds(red, ids)
          .split("\n")
          .map((l) => l.replace(/^\s*(?:[-*]|\d+\.)\s+/, ""))
          .join("\n"),
      );
    } else if (item.kind === "file" || item.kind === "doc") {
      const { first, lines } = excerptLines(red);
      const f: CiteFile = { path: item.path!, first, lines };
      if (item.kind === "doc") f.doc = { heading: item.heading ?? "" };
      idx.files.push(f);
      for (const l of lines) addNumbers(idx.numbers, l);
    } else if (item.kind === "decision" && item.id) {
      idx.decisions.set(item.id, { title: item.title ?? "", text: red });
      addNumbers(idx.numbers, red.split("\n").slice(1).join("\n"));
    } else if (item.kind === "fact" && item.id) {
      if (!item.id.startsWith(DIGEST_REF)) idx.facts.set(item.id, red);
      addNumbers(idx.numbers, red.replace(item.id, " "));
    } else if (item.kind === "digest") {
      const lines = new Set(red.split("\n"));
      for (const c of item.cites ?? []) if (lines.has(c.line)) idx.facts.set(c.ref, c.says);
      item.names?.forEach(addName);
      addNumbers(idx.numbers, withoutIds(red, new Set(item.cites?.map((c) => c.ref))));
    } else if (item.kind === "note" && item.id) {
      // The note as sent; its object counts as sent too (a model cite may quote its note).
      idx.notes.set(item.id, red);
      if (m && (m.elements.has(item.id) || m.relationships.has(item.id))) addText(item.id, red);
      addNumbers(idx.numbers, red.split("\n").slice(1).join("\n"));
    } else if (item.kind === "sticky" && item.id && item.diagram) {
      idx.stickies!.set(item.id, { text: red, diagram: item.diagram });
      addNumbers(idx.numbers, red.split("\n").slice(1).join("\n"));
    } else if (item.kind === "help" && item.id) {
      // A help section of dp's own docs: what a `doc:` cite of the help task points at (`CiteIndex.help`).
      (idx.help ??= new Map()).set(item.id, { heading: item.heading ?? "", text: red });
      addNumbers(idx.numbers, red);
    } else if (item.kind === "comment" && item.id) {
      idx.comments!.set(item.id, red);
      addNumbers(idx.numbers, red.split("\n").slice(1).join("\n"));
    } else if (item.kind === "attachments" && item.listed) {
      // Each numbered line of the list, as sent; a name redaction changed is not a name a cite can use (the sha256 still is).
      for (const line of red.split("\n")) {
        const n = /^(\d+)\. /.exec(line);
        const f = n ? item.listed[Number(n[1]) - 1] : undefined;
        if (!f) continue;
        const name = line.includes(JSON.stringify(f.name)) ? f.name : null;
        const at = idx.attachments!.get(f.key);
        idx.attachments!.set(f.key, { ...at, name: at?.name ?? name, ...(f.hash ? { hash: f.hash } : {}), line });
      }
    } else if (item.kind === "attachment" && item.id) {
      // A text file's contents, numbered with its own lines, as sent; the numbers in them count as material (like an excerpt).
      const { first, lines } = excerptLines(red);
      const head = red.split("\n", 1)[0] ?? "";
      const at = idx.attachments!.get(item.id);
      const name = at?.name ?? (item.title !== undefined && head.includes(JSON.stringify(item.title)) ? item.title : null);
      // A stored file's ID is its sha256; a file on the person's computer that the person picked (Wave 16b) is `local:<n>`.
      const hash = ATTACHMENT_HASH_RE.test(item.id) ? item.id : at?.hash;
      idx.attachments!.set(item.id, { name, ...(hash ? { hash } : {}), line: at?.line ?? "", content: { first, lines } });
      for (const l of lines) addNumbers(idx.numbers, l);
    } else if (item.kind === "answer" && item.answer && red.trim()) {
      // One line: "2.3 (cited): the statement". Its own number is a cite's ref, not a number of the material.
      const text = red.trimEnd().slice(red.indexOf(": ") + 2);
      (idx.answers ??= new Map()).set(`${item.answer.part}.${item.answer.statement}`, { ...item.answer, text });
      addNumbers(idx.numbers, text);
    } else if (item.kind === "call" && item.call) {
      idx.call = item.call;
      for (const side of [item.call.request, item.call.reply]) for (const l of side?.lines ?? []) addNumbers(idx.numbers, l);
    }
  }
  for (const x of i.names ?? []) addName(x);
  if (i.namedDecisions?.size) idx.namedDecisions = i.namedDecisions;
  if (m) {
    for (const [id, text] of [...objectTexts].sort(([a], [b]) => cmp(a, b))) {
      const el = m.elements.get(id);
      if (el) {
        idx.objects.set(id, { name: el.name, kind: m.kindOf(id), text });
      } else {
        const r = m.relationships.get(id)!;
        const nm = (e: string) => m.elements.get(e)?.name ?? e;
        const desc = (r.description ?? "").trim();
        idx.objects.set(id, { name: `${nm(r.sourceId)} → ${nm(r.destinationId)}${desc ? `: ${desc}` : ""}`, kind: "relationship", text });
        if (desc.split(/\s+/).length >= 3) addName({ text: desc, ref: `model:${id}`, exactCase: false });
      }
    }
  }
  idx.names = [...names.values()].sort((a, b) => cmp(a.ref, b.ref) || cmp(a.text, b.text));
  return idx;
}

/** What the manifest says was left out. */
export function leftOutLines(leftOut: readonly LeftOut[]): string[] {
  if (!leftOut.length) return ["Nothing was left out."];
  const here = leftOut.filter((l) => !l.inDigest);
  const inDigest = leftOut.reduce((n, l) => n + (l.inDigest ?? 0), 0);
  return [
    `Left out (${here.length + inDigest}):`,
    ...here.slice(0, MAX_MANIFEST_LINES).map((l) => oneRow(`- ${l.what} — ${l.reason}`)),
    ...(here.length > MAX_MANIFEST_LINES ? [`- and ${here.length - MAX_MANIFEST_LINES} more`] : []),
    ...(inDigest ? [`- ${inDigest} file${inDigest === 1 ? "" : "s"} — listed with the reason under "Left out" in the evidence-digest block`] : []),
  ];
}

function manifestText(included: PackManifest["included"], leftOut: LeftOut[], hiddenLine: boolean): string {
  const out = ["dp wrote this manifest. The data blocks after it hold:"];
  for (const b of included) out.push(`- ${b.block}: ${b.items} item${b.items === 1 ? "" : "s"}, about ${fmt(b.tokens)} tokens${b.budget === null ? "" : ` (budget ${fmt(b.budget)} tokens)`}`);
  out.push("", ...leftOutLines(leftOut));
  if (hiddenLine) out.push("", "Some items are not shown to you and were not sent.");
  return out.join("\n") + "\n";
}

/**
 * A data block's name made from a label dp wrote around a person's name: only letters, digits, spaces and . , ' _ @ ( ) -
 * are kept (no quote, no angle bracket, no line break), at most 120 characters, so the name can never close the block line.
 */
export function blockLabel(label: string): string {
  const t = label
    .replace(/[^\p{L}\p{N} .,'_@()-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > 120 ? t.slice(0, 120).trimEnd() : t || "comment";
}

/** An observed call: redacted when it was read (`observedCall`), by the rules alone, so whatever they still find here is a reason to send nothing. */
function redactedCall(name: string, text: string): { text: string; count: number } {
  if (redactText(text).text !== text) throw new BmoError("refused", `The ${name} block still held a value that looked secret after redaction, so nothing was sent.`);
  return { text, count: 0 };
}

/** An item, the head line or the manifest, redacted with its pack key (`redactItem`: the masked items it holds carry that key). */
function redacted(name: string, text: string, item: { key: string; kind: string; path?: string; settled?: true }): { text: string; count: number } {
  if (item.kind === "call") return item.settled ? { text, count: 0 } : redactedCall(name, text);
  const r = redactItem(item, text);
  if (r.failed) throw new BmoError("refused", `Part of the ${name} could not be redacted, so nothing was sent.`);
  return { text: r.text, count: r.count };
}

/**
 * A data block whose content was redacted item by item: refused if redacting the assembled text would change it (a
 * secret only visible across items), so what the index holds is exactly what was sent. (The text is compared, not
 * the count: masking an already masked value counts again but changes nothing.)
 */
function placedBlock(name: string, content: string, redactions: number): Block {
  const block = dataBlock(name, content);
  if (block.text !== fenced(name, content)) throw new BmoError("refused", `The ${name} block still held a value that looked secret after redaction, so nothing was sent.`);
  return { text: block.text, redactions };
}

/**
 * Build the pack: the blocks in the template's order, the manifest first, each optional block within its share, the
 * cite index from what was placed. Throws `BmoError("refused")` when redaction fails, and a plain Error for a block the
 * template does not have (a programming error).
 */
export function buildPack(i: PackInput): ContextPack {
  const t = i.template;
  const ruleSet = !!i.hidden && (!!i.hidden.role || i.hidden.ids.size > 0 || i.hidden.paths.length > 0);
  const hidden = expand(i.hidden ?? NO_HIDDEN, i.workspace);
  const order = new Map(t.blocks.map((b, n) => [b, n] as const));
  for (const b of i.blocks) if (!order.has(b.name)) throw new Error(`The template ${t.id} has no block "${b.name}".`);
  if (new Set(i.blocks.map((b) => b.name)).size !== i.blocks.length) throw new Error(`A block is given twice for the template ${t.id}.`);
  const blocks = [...i.blocks].sort((a, b) => order.get(a.name)! - order.get(b.name)!);
  const all = i.totalTokens === null ? null : Math.max(0, Math.floor(i.totalTokens));
  const leftOut: LeftOut[] = [];
  // What the caller left out is never named when it is about something hidden.
  for (const l of i.leftOut ?? []) if ((hidden.role && OWN_FILES.has(l.block)) || !mentionsHidden(l.what, hidden)) leftOut.push(l);

  const placedAll: Placed[] = [];
  /** The keys of everything placed (items, head lines, the manifest): what the preview's masked items are filtered by. */
  const placedKeys: string[] = [];
  const built: {
    name: BlockName;
    content: string;
    /** A block with `separate`: one data block per item. */
    parts?: { name: string; content: string; redactions: number }[];
    redactions: number;
    items: number;
    tokens: number;
    budget: number | null;
  }[] = [];
  const itemsPlaced: ContextPack["items"] = [];
  const texts = new Map<string, { key: string; text: string; placed: boolean }[]>();
  // Every block's visible items first, redacted and measured: what was asked for by key comes off the total before the shares are taken.
  const measured = new Map<BlockName, (Placed & { tokens: number })[]>();
  let asked = 0;
  const forced = (key: string): boolean => !!i.include?.has(key) || !!i.must?.has(key);
  for (const b of blocks) {
    const joiner = b.joiner ?? "\n";
    // Visibility first: a hidden item is not measured, not placed and not named.
    const visible = b.items
      .filter((it) => !isClosed(it.path, hidden) && ![...(it.ids ?? []), ...((hidden.role && it.of) ?? [])].some((id) => hidden.ids.has(id)))
      .map((it) => (isLookedAt(it, hidden) ? { ...it, text: withoutHidden(it.text, hidden) } : it));
    const red = visible.map((it) => {
      const r = redacted(b.name, it.text, it);
      return { item: it, red: r.text, redactions: r.count + (it.premasked ?? it.sent?.redactions ?? 0), tokens: estimateTokens(r.text + joiner) };
    });
    measured.set(b.name, red);
    if (t.shares[b.name] !== undefined) for (const x of red) if (forced(x.item.key)) asked += x.tokens;
  }
  const total = all === null ? null : Math.max(0, all - asked);
  /** The items left out that the manifest counts instead of listing. */
  const counted = new Map<string, { line: LeftOut; one: string; of: string; n: number }>();
  for (const b of blocks) {
    const share = t.shares[b.name];
    const required = share === undefined;
    let budget: number | null = null;
    let by: "share" | "cap" = "share";
    if (!required) {
      budget = total === null ? null : Math.floor(share * total);
      const cap = b.name === "code" ? i.codeCapTokens : null;
      if (cap !== null && cap !== undefined && (budget === null || cap <= budget)) {
        budget = Math.max(0, Math.floor(cap));
        by = "cap";
      }
    }
    const joiner = b.joiner ?? "\n";
    const red = measured.get(b.name)!;
    const rank = b.rankFrom === "end" ? [...red.keys()].reverse() : [...red.keys()].sort((x, y) => (red[x]!.item.rank ?? 0) - (red[y]!.item.rank ?? 0) || x - y);
    const keep = new Set<number>();
    let used = 0;
    let full = false;
    // An item with `lowRank` goes in only when nothing of the block was dropped before it (resolved threads go first).
    let dropped = false;
    for (const n of rank) {
      const x = red[n]!;
      const low = x.item.lowRank !== undefined;
      if (budget === null || forced(x.item.key)) {
        keep.add(n);
      } else if ((b.name === i.keepFirst && n === rank[0]) || (!full && !(low && dropped) && used + x.tokens <= budget)) {
        keep.add(n);
        used += x.tokens;
      } else {
        // A tail block stops at the first item that does not fit (no gap between the items kept).
        if (b.rankFrom === "end") full = true;
        dropped = true;
        const g = x.item.group;
        const same = g && counted.get(`${b.name}\u0000${g.of}`);
        if (same) {
          same.n++;
          same.line.what = `${same.n} ${same.one}s ${same.of}`;
          same.line.tokens = (same.line.tokens ?? 0) + x.tokens;
          continue;
        }
        const line: LeftOut = {
          what: g ? `1 ${g.one} ${g.of}` : x.item.what,
          reason:
            by === "cap"
              ? `budget: did not fit in the code budget of ${fmt(budget)} tokens`
              : low
                ? `budget: ${x.item.lowRank}, left out first to stay within the size limit`
                : "budget: left out to stay within the size limit",
          block: b.name,
          by,
          // A found piece is there only while the search finds it, so nothing can ask for it by its key.
          ...(g || (x.item.kind === "file" && x.item.sent?.found) ? {} : { key: x.item.key }),
          of: x.item.of ?? x.item.ids ?? [],
          tokens: x.tokens,
        };
        leftOut.push(line);
        if (g) counted.set(`${b.name}\u0000${g.of}`, { line, ...g, n: 1 });
      }
    }
    const placed = red.filter((_, n) => keep.has(n));
    texts.set(
      b.name,
      red.map((x, n) => ({ key: x.item.key, text: x.red, placed: keep.has(n) })),
    );
    if (!placed.length) continue;
    placedAll.push(...placed);
    itemsPlaced.push(...placed.map((p) => ({ key: p.item.key, block: b.name, tokens: p.tokens, of: p.item.of ?? p.item.ids ?? [] })));
    placedKeys.push(...placed.map((p) => p.item.key));
    if (b.separate) {
      const parts = placed.map((p) => ({ name: blockLabel(p.item.label ?? b.name), content: p.red, redactions: p.redactions }));
      built.push({
        name: b.name,
        content: parts.map((x) => x.content).join("\n"),
        parts,
        redactions: placed.reduce((n, p) => n + p.redactions, 0),
        items: placed.length,
        tokens: parts.reduce((n, x) => n + estimateTokens(x.content), 0),
        budget,
      });
      continue;
    }
    const head = b.head ? redacted(b.name, b.head, { key: `head:${b.name}`, kind: "plain" }) : null;
    if (head) {
      placedKeys.push(`head:${b.name}`);
      texts.get(b.name)!.push({ key: `head:${b.name}`, text: head.text, placed: true });
    }
    const content = [head?.text, placed.map((p) => p.red).join(joiner)].filter((x): x is string => x !== undefined && x !== "").join("\n\n");
    built.push({
      name: b.name,
      content,
      redactions: placed.reduce((n, p) => n + p.redactions, 0) + (head?.count ?? 0),
      items: placed.length,
      tokens: estimateTokens(content),
      budget,
    });
  }
  if (t.output === "text" && !order.has("coupling")) for (const w of NOT_CARRIED_YET) leftOut.push({ what: w, reason: NOT_YET });

  const included: PackManifest["included"] = built.map((b) => ({ block: b.name, items: b.items, tokens: b.tokens, budget: b.budget }));
  const manifest = redacted("manifest", manifestText(included, leftOut, ruleSet), { key: "manifest", kind: "plain" });
  placedKeys.push("manifest");
  const out: Block[] = [
    placedBlock("manifest", manifest.text, manifest.count),
    ...built.flatMap((b) => (b.parts ? b.parts.map((x) => placedBlock(x.name, x.content, x.redactions)) : [placedBlock(b.name, b.content, b.redactions)])),
  ];
  const hash = createHash("sha1")
    .update(out.map((b) => b.text).join("\n\n"), "utf-8")
    .digest("hex");
  const manifestTokens = estimateTokens(manifest.text);
  // Only a drop for size can be asked for by key, and only where a request may do so. Earlier turns have no key a request can use,
  // and a file picked for one run has none a stored turn could use later.
  const askable = (l: LeftOut): boolean => !!i.include && !!l.key && (!!l.by || !!l.cut) && l.block !== "earlier-conversation" && !l.key.startsWith(LOCAL_FILE_KEY);
  const shownLeftOut = leftOut.map((l) => ({ what: l.what, reason: l.reason, ...(askable(l) ? { include: l.key! } : {}) }));
  return {
    blocks: out,
    attachments: placedAll.filter((p) => p.item.sent).map((p) => p.item.sent!),
    index: indexOf(placedAll, i.workspace, i),
    manifest: { included: [{ block: "manifest", items: 1, tokens: manifestTokens, budget: null }, ...included], leftOut },
    info: {
      hash,
      blocks: [{ name: "manifest", items: 1, tokens: manifestTokens, budget: null }, ...included.map((b) => ({ name: b.block, items: b.items, tokens: b.tokens, budget: b.budget }))],
      leftOut: shownLeftOut,
    },
    hash,
    placed: placedKeys,
    items: itemsPlaced,
    texts,
  };
}

// ------------------------------------------------------------------ who can read what a block holds

/** What only the person has: what they typed for this run, and what they and BMO said before in their own conversation. */
const OWN_BLOCKS: ReadonlySet<string> = new Set<BlockName>([
  "question",
  "description",
  "earlier-conversation",
  "earlier answers from BMO, not verified",
  "open-questions",
  "other-parts",
  "told",
  "bmo-earlier",
]);
/** What only people with one more permission can open: an observed call is for those who may use System Testing. */
const SOME_BLOCKS: ReadonlySet<string> = new Set<BlockName>([OBSERVED_CALL_LABEL]);
/** What dp wrote itself, which says nothing of the project. */
const DP_BLOCKS: ReadonlySet<string> = new Set<BlockName>(["manifest", "lens", "help"]);
/**
 * The pack's blocks for the preview, each with who can read in dp what it holds (SEC-08). `others`: for each role with a "Cannot see" list the
 * pack that a person with that role gets for the same request (null: they get none); null instead of the list for a person who has such a
 * role, who learns only what is theirs alone. "anyone" is a promise, so it stands only where each of them gets the same text: whatever tells
 * the packs apart, a name, a figure or a line that is left out, makes the block one for some. This is beside the prompt: nothing of it is in
 * the prompt, or in its hash.
 */
export function seenByOf(pack: ContextPack, others: readonly (ContextPack | null)[] | null): BmoPackInfo["blocks"] {
  const same = (block: string, other: ContextPack | null): boolean => {
    const theirs = new Map(other?.texts.get(block)?.map((t) => [t.key, t.text]));
    return (pack.texts.get(block) ?? []).every((t) => !t.placed || theirs.get(t.key) === t.text);
  };
  const seenBy = (block: string): SeenBy | null => {
    if (DP_BLOCKS.has(block)) return null;
    if (OWN_BLOCKS.has(block) || pack.texts.get(block)?.some((t) => t.placed && t.key.startsWith(LOCAL_FILE_KEY))) return "you";
    if (!others) return null;
    if (SOME_BLOCKS.has(block)) return "some";
    return others.every((o) => same(block, o)) ? "anyone" : "some";
  };
  return pack.info.blocks.map((b) => {
    const state = seenBy(b.name);
    return state ? { ...b, seenBy: state } : b;
  });
}
