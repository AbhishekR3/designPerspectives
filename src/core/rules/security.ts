/** The rules of the preset "Security basics" (Wave 8): what the model says, not a scan of what runs. */

import { endsAsEvidence, inGroup, lineName, notRun, resting, withIndex, type Check, type FindingKey, type Found, type NotRun, type ProducerResult } from "../findings.js";
import { getJson, SENSITIVE_KEY, DATA_KEY, splitTech, TAG_PREFIX, type Index } from "../modelEdits.js";
import { isObj, str } from "../util.js";
import type { Element, Relationship } from "../workspace.js";
import type { RuleId } from "../../shared/rules.js";
import {
  boxOf,
  containerOf,
  firstNames,
  groupBy,
  isWholeSystem,
  labelOf,
  listed,
  modelOrder,
  nameIn,
  namesOf,
  oneLine,
  plural,
  remembered,
  restingAround,
  technologyText,
  type AccessFacts,
  type RuleContext,
} from "./context.js";

// ------------------------------------------------------------------ what faces the outside

const facingLine = oneLine((n) => `${plural(n, "container or system faces", "containers and systems face")} the outside`);

/** A line as the evidence shows it: its label and its technology. */
const overLine = (r: Relationship): string => [`a line ${labelOf(r)}`, technologyText(splitTech(r.technology))].filter(Boolean).join(", over ");

/**
 * The containers with a line from an external person or an external software system, or from something inside one; a component's
 * line counts for its container. Nothing inside an external system is one: it is the outside.
 */
function externalFacing(idx: Index): ProducerResult {
  const rule = "security/external-facing";
  const facing = new Map<string, Relationship[]>();
  /** Lines from outside that stop at a whole system: which of its containers gets them is not said. */
  const atSystem: Relationship[] = [];
  /** System and who from outside has a line to one of its containers. */
  const drawn = new Set<string>();
  const pair = (system: string, from: string): string => JSON.stringify([system, idx.top(from)]);
  for (const r of idx.relationships.values()) {
    const { sourceId, destinationId } = r;
    if (!idx.elements.has(sourceId) || !idx.isExternal(sourceId) || idx.isExternal(destinationId)) continue;
    if (isWholeSystem(idx, destinationId)) atSystem.push(r);
    const box = boxOf(idx, destinationId);
    if (box === null) continue;
    drawn.add(pair(idx.top(box), sourceId));
    const lines = facing.get(box);
    if (lines) lines.push(r);
    else facing.set(box, [r]);
  }
  const inOrder = modelOrder(idx);
  const found = inOrder([...facing.keys()]).map((box): Found => {
    const lines = facing.get(box) ?? [];
    const of = groupBy(lines, (r) => r.sourceId);
    const who = inOrder([...of.keys()]);
    const name = nameIn(idx, box);
    return {
      rule,
      target: { type: "element", id: box },
      facts: [],
      title: `"${name}" faces the outside`,
      detail: `It has ${plural(lines.length, "line")} from outside, from: ${namesOf(idx, who)}. Check here who asks, what they may do and how often.`,
      evidence: listed(who.map((element) => ({ element, fact: firstNames((of.get(element) ?? []).map(overLine)) }))),
      involved: who,
      restsOn: resting(lines.map((r) => r.id)),
      line: inGroup(facingLine, name),
    };
  });
  const unsaid = atSystem.filter((r) => !drawn.has(pair(r.destinationId, r.sourceId)));
  const open = [...new Set(unsaid.map((r) => r.destinationId))];
  const reason = `${plural(open.length, "software system has", "software systems have")} a line from outside, and the model does not say which of the containers gets it: ${namesOf(idx, open)}. Draw the line to the container.`;
  return { rules: [rule], found, notRun: open.length ? [{ rules: [rule], reason, restsOn: resting(unsaid.map((r) => r.id)) }] : [] };
}

// ------------------------------------------------------------------ sensitive data that is not encrypted

/** Characters of a technology that are read: no name is as long, and a file can hold any length. */
const TECHNOLOGY_READ = 1_000;

/** A slash between two names, "HTTP/HTTPS": both are used. One before a version, "HTTP/2", is not. */
const NAME_SLASH = /(?<=\p{L})\/(?=\p{L})/gu;

/** The words of a text: runs of letters and digits, case ignored. "HTTP/2" has the word "http", "JSON/HTTPS" has not. */
const wordsOf = (text: string): string[] =>
  text
    .slice(0, TECHNOLOGY_READ)
    .toLowerCase()
    .replace(NAME_SLASH, " and ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Words that say that something is encrypted on the way: "HTTP over TLS" and "HTTPS (HTTP/2)" are, although they name HTTP too. */
const ENCRYPTED: ReadonlySet<string> = new Set(["https", "tls", "mtls", "ssl", "dtls", "wss", "sftp", "ftps", "ssh", "ldaps", "amqps", "mqtts", "ipsec", "vpn", "encrypted"]);
/** Those that carry everything on a line when they are one of its technologies: "HTTP" and "TLS 1.3" side by side are HTTP over TLS. */
const CHANNELS: ReadonlySet<string> = new Set(["tls", "mtls", "ssl", "dtls", "ssh", "ipsec", "vpn"]);
/** The protocols that have an encrypted twin, by that twin: "HTTP and HTTPS" are two ways, "MQTT and WSS" can be one over the other. */
const TWIN_OF: ReadonlyMap<string, string> = new Map([
  ["https", "http"],
  ["wss", "ws"],
  ["ftps", "ftp"],
  ["sftp", "ftp"],
  ["ldaps", "ldap"],
  ["amqps", "amqp"],
  ["mqtts", "mqtt"],
]);

const NOT: ReadonlySet<string> = new Set(["no", "non", "not", "without"]);
/** What may stand between the "not" and the name: "not over TLS", "without any TLS". In "over non-blocking TLS" the "non" is about something else. */
const BETWEEN: ReadonlySet<string> = new Set(["any", "over", "using", "via", "with", "plain"]);
const OFF: ReadonlySet<string> = new Set(["off", "disabled", "none"]);
const ON: ReadonlySet<string> = new Set(["on", "yet", "used", "enabled", "enforced", "required", "supported", "configured"]);
/** Whether the words before the name at `i` say that it is not used: "not HTTP", "without any TLS". */
const isDenied = (words: readonly string[], i: number): boolean => NOT.has(words[i - 1] ?? "") || (BETWEEN.has(words[i - 1] ?? "") && NOT.has(words[i - 2] ?? ""));
/** Whether the words from `end` on, after the name, do: "TLS disabled", "TLS is not enabled". */
function isOff(words: readonly string[], end: number): boolean {
  const at = words[end] === "is" ? end + 1 : end;
  return OFF.has(words[at] ?? "") || (words[at] === "not" && ON.has(words[at + 1] ?? ""));
}
const isOptional = (words: readonly string[], i: number): boolean => words[i - 1] === "optional" || words[i + 1] === "optional" || (words[i + 1] === "is" && words[i + 2] === "optional");
const encryptsAt = (words: readonly string[], i: number): boolean => ENCRYPTED.has(words[i] ?? "") && !isOptional(words, i) && !isDenied(words, i) && !isOff(words, i + 1);
const isEncrypted = (words: readonly string[]): boolean => words.some((_, i) => encryptsAt(words, i));

/** "HTTP or HTTPS", "HTTPS and plain HTTP", "HTTP (HTTPS)": the words from `i` up to `end` are one of two ways, and the other one encrypts. */
function isChoice(words: readonly string[], i: number, end: number): boolean {
  const isTwin = (other: string | undefined): boolean => TWIN_OF.get(other ?? "") === words[i];
  const joins = (word: string | undefined, other: string | undefined): boolean => (word === "or" && ENCRYPTED.has(other ?? "")) || (word === "and" && isTwin(other));
  let after = end;
  while (/^\d+$/.test(words[after] ?? "")) after++; // the version, as in "HTTP/1.1 or HTTPS"
  const before = words[i - 1] === "plain" ? i - 2 : i - 1;
  return isTwin(words[after]) || joins(words[after], words[after + 1]) || joins(words[before], words[before - 1]);
}

const isChannel = (technology: string): boolean => {
  const words = wordsOf(technology);
  return CHANNELS.has(words[0] ?? "") && encryptsAt(words, 0);
};

/** A place in the names of a list, word by word: the words that can come next, and the name that ends here. */
interface NameAt {
  next: Map<string, NameAt>;
  name: string | null;
  /** Whether the name itself says that it encrypts: a team can list what it does not trust, such as "TLS 1.0". */
  encrypts: boolean;
}
const nameAt = (): NameAt => ({ next: new Map(), name: null, encrypts: false });

/**
 * Finds a name of a list in a technology, compared word by word; a name of several words has to be there as a run of words. The names
 * are walked together, so many long ones that begin alike cost no more than one.
 */
function finder(names: readonly string[]): (technology: string) => string | null {
  const root = nameAt();
  for (const name of names) {
    const words = wordsOf(name);
    let at = root;
    for (const word of words) {
      const next = at.next.get(word) ?? nameAt();
      at.next.set(word, next);
      at = next;
    }
    if (at === root) continue;
    at.name ??= name.trim();
    at.encrypts = isEncrypted(words);
  }
  return (technology) => {
    const words = wordsOf(technology);
    const encrypted = isEncrypted(words);
    for (const i of words.keys()) {
      if (isDenied(words, i)) continue;
      let at = root.next.get(words[i] ?? "");
      for (let end = i + 1; at; end++) {
        if (at.name !== null && !isOff(words, end) && (!encrypted || at.encrypts || isChoice(words, i, end))) return at.name;
        at = at.next.get(words[end] ?? "");
      }
    }
    return null;
  };
}

/** The first tag of an element or a line that is in `wanted` (lower case), as it is written there: a plain tag, or the value of a tag group (`dp.tag.<group>`). */
function tagIn(o: Element | Relationship, wanted: ReadonlySet<string>): string | null {
  const has = (tag: string): boolean => wanted.has(tag.toLowerCase());
  const plain = (typeof o.tags === "string" ? o.tags.split(",") : []).map((t) => t.trim()).find(has);
  if (plain !== undefined) return `the tag "${plain}"`;
  for (const [key, value] of Object.entries(isObj(o.properties) ? o.properties : {})) {
    const tag = key.startsWith(TAG_PREFIX) ? str(value).trim() : "";
    if (tag && has(tag)) return `the tag "${tag}" (${key.slice(TAG_PREFIX.length)})`;
  }
  return null;
}

/** The sensitive items of an element or a line (`dp.sensitive`). One marked public is not something to hide. */
const itemsOf = (o: Element | Relationship): string[] =>
  getJson<unknown>(o, SENSITIVE_KEY).flatMap((x) => (isObj(x) && typeof x.item === "string" && x.item.trim() && x.level !== "public" ? [x.item.trim()] : []));

/** The data of an element that is marked sensitive, and its sensitive items. */
const sensitiveIn = (el: Element): string[] => [...getJson<unknown>(el, DATA_KEY).flatMap((x) => (isObj(x) && x.sensitive && typeof x.name === "string" && x.name ? [x.name] : [])), ...itemsOf(el)];

const unencryptedLine = oneLine((n) => `Sensitive data is not encrypted in ${plural(n, "place")}`);

/**
 * Sensitive data on a line whose technology is one of `technologies`, or on a line or an element with one of `tags`. On a line it is
 * the data marked sensitive that its letters name, and its own sensitive items; on an element its own data marked sensitive, and its
 * own sensitive items. An element is only found by its own tag: what goes over a line is said once, at the line.
 */
function unencrypted(idx: Index, facts: AccessFacts | null, limits: { technologies: readonly string[]; tags: readonly string[] }): ProducerResult {
  const rule = "security/unencrypted-sensitive";
  const find = finder(limits.technologies);
  const tags = new Set(limits.tags.map((t) => t.trim().toLowerCase()).filter(Boolean));
  if (!tags.size && !limits.technologies.some((t) => wordsOf(t).length))
    return notRun([rule], "This project's lists of technologies and tags that do not encrypt are empty, so there was nothing to look for.");
  const columns = new Map(facts?.columns.map((c) => [c.key, c]));
  const entriesOf = groupBy(facts?.entries ?? [], (e) => e.relationshipId);
  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  const silent: Relationship[] = [];
  /** Lines without data letters over something that does not encrypt, at a box with sensitive data. */
  const open: Relationship[] = [];
  const hasOwn = remembered((id) => sensitiveIn(idx.el(id)).length > 0);
  const hasInside = remembered((id) => hasOwn(id) || idx.childrenOf(id).some((c) => hasOwn(c) || idx.childrenOf(c).some(hasOwn)));
  /** Whether there is sensitive data at an end of a line: its own, that of something inside it, or that of the container it is in. */
  const isSensitive = (id: string): boolean => idx.elements.has(id) && (hasInside(id) || hasOwn(containerOf(idx, id) ?? id));

  for (const r of idx.relationships.values()) {
    const target = { type: "relationship", id: r.id } as const;
    const entries = entriesOf.get(r.id) ?? [];
    const names = new Set([...entries.flatMap((e) => (columns.get(e.columnKey)?.sensitive ? [e.asset] : [])), ...itemsOf(r)]);
    /** Named on a line to a linked copy: whether it is sensitive is in the catalog, which is not looked at here. */
    const unknown = entries.flatMap((e) => (columns.get(e.columnKey)?.group === "shared-unavailable" && !names.has(e.asset) ? [e.asset] : []));
    if (!names.size && !unknown.length && (entries.length || !(isSensitive(r.sourceId) || isSensitive(r.destinationId)))) continue;
    const technologies = splitTech(r.technology);
    const carried = technologies.some(isChannel);
    const by = technologies.flatMap((technology) => {
      const name = find(technology);
      return name === null || (carried && !isChannel(technology)) ? [] : [{ technology, name }];
    })[0];
    const tag = tagIn(r, tags);
    if (!by && tag === null) {
      if (names.size && !technologies.length) silent.push(r);
      continue;
    }
    if (!names.size && !unknown.length) open.push(r);
    for (const asset of unknown) skipped.push({ rule, target, facts: [asset] });
    const line = lineName(idx, r);
    const why = by ? `goes over ${technologyText([by.technology])}` : `is on a line with ${tag}`;
    const evidence = [...(by ? [{ fact: `Technology: ${technologyText(technologies)}` }] : []), ...(tag === null ? [] : [{ fact: `It has ${tag}` }]), ...endsAsEvidence(idx, r)];
    for (const name of names) {
      found.push({
        rule,
        target,
        facts: [name],
        title: `The sensitive data "${name}" ${why}: "${line}"`,
        detail: `This project counts ${by ? `"${by.name}" as a technology that does not encrypt` : "that tag as “not encrypted”"}, so anybody on the way can read it. ${by ? "Use an encrypted one" : "Encrypt it and take the tag off"}, or acknowledge this and say why it is safe here.`,
        evidence,
        line: inGroup(unencryptedLine, `"${name}" on ${line}`),
      });
    }
  }

  for (const [id, el] of idx.elements) {
    const tag = tagIn(el, tags);
    if (tag === null) continue;
    for (const name of new Set(sensitiveIn(el))) {
      found.push({
        rule,
        target: { type: "element", id },
        facts: [name],
        title: `"${el.name}" has the sensitive data "${name}" and ${tag}`,
        detail: "This project counts that tag as “not encrypted”, so whoever gets to it can read the data. Encrypt it and take the tag off, or acknowledge this and say why it is safe here.",
        evidence: [{ element: id, fact: `has ${tag}` }],
        line: inGroup(unencryptedLine, `"${name}" of ${el.name}`),
      });
    }
  }
  const named = (lines: readonly Relationship[]): string => firstNames(lines.map((r) => lineName(idx, r)));
  const reasons: NotRun[] = [];
  if (silent.length)
    reasons.push({
      rules: [rule],
      reason: `${plural(silent.length, "line", "lines")} with sensitive data ${silent.length === 1 ? "names" : "name"} no technology, so dp cannot tell whether ${silent.length === 1 ? "it encrypts" : "they encrypt"} it: ${named(silent)}. Write the technology on ${silent.length === 1 ? "it" : "them"}.`,
      restsOn: resting(silent.map((r) => r.id)),
    });
  if (open.length)
    reasons.push({
      rules: [rule],
      reason: `${plural(open.length, "line that is", "lines that are")} not encrypted ${open.length === 1 ? "goes" : "go"} to or from a box with sensitive data and ${open.length === 1 ? "has" : "have"} no data letters, so dp cannot tell whether that data goes over ${open.length === 1 ? "it" : "them"}: ${named(open)}. Choose the letters on ${open.length === 1 ? "it" : "them"}.`,
      // The sensitive data can be that of a part of the box.
      restsOn: restingAround(
        idx,
        open.flatMap((r) => [r.sourceId, r.destinationId]),
      ),
    });
  return { rules: [rule], found, skipped, notRun: reasons };
}

/** A limit that is a list of words: the team's, or dp's own. */
function listLimit(ctx: RuleContext, rule: RuleId, param: string): string[] {
  const value = ctx.state(rule).params[param];
  if (!Array.isArray(value)) throw new Error(`The rule "${rule}" has no list "${param}" in the table.`);
  return value;
}

export function securityChecks(ctx: RuleContext): Check[] {
  const rule = "security/unencrypted-sensitive";
  return [
    withIndex(ctx.index, ["security/external-facing"], externalFacing),
    withIndex(ctx.index, [rule], (idx) => unencrypted(idx, ctx.access(), { technologies: listLimit(ctx, rule, "technologies"), tags: listLimit(ctx, rule, "tags") })),
  ];
}
