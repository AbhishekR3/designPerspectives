/**
 * System testing mode: the rules that need no server (RUN-06).
 *
 * An intercept point is a local port of dp that a calling service is pointed at instead of the real target.
 * This file says which relationships a point covers, which relationship a call belongs to, where a point may
 * forward to, how a message is shown (secret-looking values hidden) and how an edit of the shown message is
 * turned back into the real one, and when a breakpoint stops a call.
 *
 * The target of a relationship is the address its destination runs at (`dp.run.url`), or that of the nearest
 * parent that has one: endpoints sit on relationships into components, and the address belongs to the
 * container that hosts them. A calling service has one base URL per target, so a point is keyed by
 * (calling service, target element) and covers every relationship between the two.
 */

import { endpointMatches, suggestEndpoint } from "./endpoints.js";
import { listFlows } from "./flows.js";
import { isLinkLocal, isLoopback } from "./hosts.js";
import { buildIndex, ENDPOINTS_KEY, getJson, ModelError, runUrlOf, STAGES_KEY, type Index } from "./modelEdits.js";
import type { Workspace } from "./workspace.js";
import { MASK, SECRET_FIELD } from "../shared/secretFields.js";
import type { Breakpoint, BreakpointCondition, CallMessage, Endpoint, Stage } from "../shared/types.js";

// ------------------------------------------------------------------ where a relationship's calls go

/** The element whose address `elementId` runs at: itself, or the nearest parent with an address. */
export function targetOf(idx: Index, elementId: string): { elementId: string; url: string } | null {
  for (let id: string | null = elementId; id; id = idx.parentOf(id)) {
    const url = runUrlOf(idx.elements.get(id));
    if (url) return { elementId: id, url };
  }
  return null;
}

/** The running thing a call leaves from: a component's container, otherwise the element itself. */
function callerOf(idx: Index, elementId: string): string {
  return idx.kindOf(elementId) === "component" ? (idx.parentOf(elementId) ?? elementId) : elementId;
}

export interface InterceptGroup {
  id: string;
  relationshipId: string;
  stageId?: string;
  callerId: string;
  targetElementId: string;
  target: string;
  /** Every relationship from the caller to the same target address, in model order. */
  members: string[];
}

/** The intercept point a relationship (or one stage of its pipeline) belongs to. Throws a ModelError when it cannot have one. */
export function interceptGroup(ws: Workspace, relationshipId: string, stageId?: string): InterceptGroup {
  const idx = buildIndex(ws);
  const rel = idx.rel(relationshipId);
  const callerId = callerOf(idx, rel.sourceId);
  if (stageId) {
    const stage = getJson<Stage>(rel, STAGES_KEY).find((s) => s.id === stageId);
    if (!stage) throw new ModelError(`"${rel.description || relationshipId}" has no stage "${stageId}".`);
    const t = stage.elementId && idx.elements.has(stage.elementId) ? targetOf(idx, stage.elementId) : null;
    if (!t) throw new ModelError(`The stage "${stage.name}" is not live: link it to an element that has an address it runs at.`);
    return { id: `stage:${relationshipId}:${stageId}`, relationshipId, stageId, callerId, targetElementId: t.elementId, target: t.url, members: [relationshipId] };
  }
  const t = targetOf(idx, rel.destinationId);
  if (!t) throw new ModelError(`"${idx.el(rel.destinationId).name}" has no address it runs at. Set one on it (or on what contains it) first.`);
  const members = [...idx.relationships.values()].filter((r) => callerOf(idx, r.sourceId) === callerId && targetOf(idx, r.destinationId)?.elementId === t.elementId).map((r) => r.id);
  return { id: `${callerId}--${t.elementId}`, relationshipId, callerId, targetElementId: t.elementId, target: t.url, members };
}

const MASK_IN_URL = encodeURIComponent(MASK);
/** The relationship a call through a point belongs to: the first member with a matching endpoint, the point's own relationship first. */
export function matchCall(
  ws: Workspace,
  group: Pick<InterceptGroup, "relationshipId" | "members" | "target" | "stageId">,
  method: string,
  pathAndQuery: string,
): { relationshipId: string; endpoint: Endpoint | null; suggested: Endpoint | null } {
  if (group.stageId) return { relationshipId: group.relationshipId, endpoint: null, suggested: null };
  let url: URL;
  try {
    url = new URL(shownPath(pathAndQuery), group.target); // an endpoint, which everybody may see, says nothing about a hidden value
  } catch {
    return { relationshipId: group.relationshipId, endpoint: null, suggested: null };
  }
  const idx = buildIndex(ws);
  for (const id of [group.relationshipId, ...group.members.filter((m) => m !== group.relationshipId)]) {
    const rel = idx.relationships.get(id);
    const endpoint = rel && getJson<Endpoint>(rel, ENDPOINTS_KEY).find((ep) => endpointMatches(ep, method, url));
    if (endpoint) return { relationshipId: id, endpoint, suggested: null };
  }
  return { relationshipId: group.relationshipId, endpoint: null, suggested: suggestEndpoint(method, url, (segment) => segment.includes(MASK_IN_URL)) };
}

/** The address a point may forward to: http(s), on this machine or on a host allowed at start, never a link-local or metadata address. */
export function checkTarget(address: string, allowHosts: readonly string[]): URL {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    throw new ModelError(`"${address}" is not a URL.`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new ModelError("An intercept point forwards to http:// or https:// addresses only.");
  if (u.username || u.password) throw new ModelError("The address must not contain a user name or password.");
  const host = u.hostname.toLowerCase();
  if (isLinkLocal(host)) throw new ModelError(`${u.hostname} is a link-local or metadata address: an intercept point never forwards there.`);
  if (!isLoopback(host) && !allowHosts.includes(host.replace(/^\[|\]$/g, "")) && !allowHosts.includes(host))
    throw new ModelError(`${u.hostname} is not this machine. To let intercept points forward there, start dp with: dp serve --allow-target-host ${u.hostname}`);
  return u;
}

// ------------------------------------------------------------------ messages: shown masked, edited, turned back

/** A request or a reply as it travels: nothing hidden. Kept in server memory only. */
export interface RawMessage {
  method?: string;
  /** Path and query. */
  path?: string;
  status?: number;
  headers: [string, string][];
  body: Buffer;
}

/** So many encodings of a name or a value are looked through: %-codes and \u-codes. The escaped quotes of JSON in a string are none. */
const CODES = 3;
/** Each %-code and \u-code of a plain character as that character: names and signs have no others. Anything else stays as it is, a broken code too. */
const decoded = (text: string): string => text.replace(/(?:%|\\u00)[0-7][\da-f]/gi, (code) => String.fromCharCode(parseInt(code.slice(-2), 16)));

/** Names of secrets that `SECRET_FIELD`, which the traces share, does not have: a second password field, `pwd`, a passphrase or a passcode, a private key or an access key. */
const MORE_SECRETS = /pass(?:word|wd)?[-_. ]?(?:confirm|(?:\d+|repeat|again|new|old|hash)$)|pwd$|passphrase|passcode|private[-_.]?key|access[-_.]?key$/i;
const isSecret = (name: string): boolean => SECRET_FIELD.test(name) || MORE_SECRETS.test(name);
/** What stands between the parts of a name: `user[password]`, `user.password`, and what is left of a broken code or of quotes. */
const NAME_PARTS = /[[\].%"'`\\]+/;
/** Whether a field's name says that its value is a secret: the whole name or one of its parts, as it stands or without its codes. */
function secretName(name: string): boolean {
  let n = name.replaceAll("+", " ");
  for (let level = 0; level <= CODES; level++) {
    if (isSecret(n.trim()) || (NAME_PARTS.test(n) && n.split(NAME_PARTS).some((part) => isSecret(part.trim())))) return true;
    const next = decoded(n);
    if (next === n) return false;
    n = next;
  }
  return true; // still in codes: nobody can say what it is
}

/**
 * Whether a value is, or holds, JSON, form data or an address with a value under a secret name in it. It is not taken apart: each time its
 * codes are read once more, the whole text is gone through for `name=` and `"name":`, so the time it takes grows with its length only.
 */
function holdsSecret(value: string): boolean {
  let text = value;
  for (let level = 0; level <= CODES; level++) {
    if (secretsIn(text, false).some((s) => text.slice(s.start, s.end) !== MASK)) return true;
    const next = decoded(text);
    if (next === text) return false;
    text = next;
  }
  return true; // still in codes
}

/** The one rule for a field that is shown as "•••": it has a value, and its name says that this is a secret, or a secret is in it. */
const hides = (name: string, value: unknown): boolean => value !== null && value !== undefined && value !== "" && (secretName(name) || (typeof value === "string" && holdsSecret(value)));

const SECRET_HEADERS = new Set(["authorization", "proxy-authorization", "cookie", "set-cookie", "x-api-key"]);
/** Whether a header's value is hidden. */
export function secretHeader(name: string): boolean {
  return SECRET_HEADERS.has(name.toLowerCase()) || secretName(name);
}
/** Headers whose value is an address: what is secret in one is hidden as in the path of a request. */
const ADDRESS_HEADERS = new Set(["referer", "location"]);

/** Levels of a JSON body that dp reads. Each takes room on the stack, and lines that are indented further and further. */
const JSON_LEVELS = 100;
/** The most characters of a body as it is shown. A JSON body is laid out in lines only while it stays below this. */
export const SHOWN_MAX = 8_000_000;
/** Of the hidden fields this many are named, each with at most this many characters. */
const NAMES_MAX = 1000;
const NAME_MAX = 200;

const cutTo = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
/** The name of a field in what holds it. It is cut on the way down, so that no name is put together from a long one again and again. */
const fieldIn = (at: string, key: string | number): string => (at.length >= NAME_MAX ? at : cutTo(`${at}.${key}`, NAME_MAX));
function note(masked: string[], name: string): void {
  if (masked.length < NAMES_MAX) masked.push(name);
}

function header(headers: [string, string][], name: string): string {
  return headers.find(([k]) => k.toLowerCase() === name)?.[1] ?? "";
}

/** How a body can be shown and edited, from its content type. */
export function bodyKindOf(headers: [string, string][], body: Buffer): CallMessage["bodyKind"] {
  if (!body.length) return "none";
  const type = header(headers, "content-type").toLowerCase();
  if (header(headers, "content-encoding")) return "binary";
  if (/[/+]json\b/.test(type)) return "json";
  if (type.startsWith("application/x-www-form-urlencoded")) return "form";
  if (type.startsWith("text/") || /[/+]xml\b/.test(type) || type.startsWith("application/javascript")) return "text";
  // No type given: text when it reads as text.
  if (!type && !body.includes(0)) return "text";
  return "binary";
}

/** An object, or a list of objects or lists. */
const JSON_LIKE = /^\s*(?:\{|\[\s*[[{])/;
/** One line of pairs with no character that a form would have encoded. */
const FORM_LIKE = /^[^\s=&<>"`{}]+=[^\s<>"`{}]*\s*$/;
/** What a body is by its text, when its type says no more than text, or form. Many a program sends JSON under the type that it takes when nobody names one. */
function kindOfText(kind: CallMessage["bodyKind"], text: string): CallMessage["bodyKind"] {
  if (kind !== "text" && kind !== "form") return kind;
  if (JSON_LIKE.test(text)) return "json";
  return FORM_LIKE.test(text) ? "form" : kind;
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text.replace(/^\uFEFF/, "")) };
  } catch {
    return { ok: false };
  }
}

/** What comes up while a JSON body is masked. */
interface Found {
  masked: string[];
  /** The characters that laying it out in lines adds, or a few more. */
  layout: number;
  /** It cannot be shown: it is nested too deep, or a secret stands in the name of a field. */
  unclear: boolean;
}

function maskJson(v: unknown, at: string, found: Found, level = 1): unknown {
  if (typeof v === "string" && holdsSecret(v)) {
    note(found.masked, at);
    return MASK;
  }
  if (!v || typeof v !== "object") return v;
  if (level > JSON_LEVELS) {
    found.unclear = true;
    return null;
  }
  const line = 2 * level + 2;
  if (Array.isArray(v)) {
    found.layout += (v.length + 1) * line;
    return v.map((x, i) => maskJson(x, fieldIn(at, i), found, level + 1));
  }
  const entries = Object.entries(v);
  found.layout += (entries.length + 1) * line;
  // With no prototype a field called __proto__ is a field like any other.
  const out = Object.create(null) as Record<string, unknown>;
  for (const [k, x] of entries) {
    if (holdsSecret(k)) found.unclear = true;
    const p = fieldIn(at, k);
    if (x !== null && x !== "" && secretName(k)) {
      note(found.masked, p);
      out[k] = MASK;
    } else out[k] = maskJson(x, p, found, level + 1);
  }
  return out;
}

/** A pair of a form or a query, as it is written: `name=` and its value. What has no "=" is a value without a name, and so is one with a secret in its name (JSON sent as a form). */
function pairOf(pair: string): [name: string, value: string] {
  const i = pair.indexOf("=") + 1;
  return i > 0 && !holdsSecret(pair.slice(0, i - 1)) ? [pair.slice(0, i), pair.slice(i)] : ["", pair];
}

/** Every pair stays as it was written; of one that hides something the value is "•••". */
function maskPairs(text: string, at: string, masked: string[]): string {
  return text
    .split("&")
    .map((pair) => {
      const [name, value] = pairOf(pair);
      if (!hides(name.slice(0, -1), value)) return pair;
      note(masked, name ? fieldIn(at, decoded(name.slice(0, -1))) : at);
      return name + MASK;
    })
    .join("&");
}

/** What stands before and after the first `sign`; all of it and "" without one. */
function splitAt(text: string, sign: string): [string, string] {
  const i = text.indexOf(sign);
  return i < 0 ? [text, ""] : [text.slice(0, i), text.slice(i + 1)];
}
const splitPath = (p: string): [string, string] => splitAt(p, "?");

/** A parameter of a path itself: `;name=value`, as in `/cart;jsessionid=…`. */
const PATH_PARAM = /;([^;=/]+)=([^;/]*)/g;
/** Whether a whole segment of a path is hidden: a secret is in it that is no parameter in plain sight (`/token=…`, an address in codes). */
const hidesSegment = (segment: string): boolean => holdsSecret(segment.replace(PATH_PARAM, (all, name: string, value: string) => (hides(name, value) && !holdsSecret(name) ? "" : all)));
/** A path with its query, the values of secret names in both hidden. `inPath` and `inQuery`: what the names in `masked` start with. */
function maskPath(path: string, inPath: string, inQuery: string, masked: string[]): string {
  const [p, q] = splitPath(path);
  const shown = p
    .split("/")
    .map((segment) => {
      if (hidesSegment(segment)) {
        note(masked, inPath);
        return MASK;
      }
      return segment.replace(PATH_PARAM, (all, name: string, value: string) => {
        if (!hides(name, value)) return all;
        note(masked, fieldIn(inPath, name));
        return `;${name}=${MASK}`;
      });
    })
    .join("/");
  return q ? `${shown}?${maskPairs(q, inQuery, masked)}` : shown;
}

/** The path and query of a request as the browser may see it. */
export const shownPath = (path: string): string => maskPath(path, "path", "query", []);

function maskHeader(name: string, value: string, masked: string[]): string {
  const at = `header.${name.toLowerCase()}`;
  if (secretHeader(name)) {
    note(masked, at);
    return MASK;
  }
  if (!ADDRESS_HEADERS.has(name.toLowerCase())) {
    if (!holdsSecret(value)) return value;
    note(masked, at);
    return MASK;
  }
  // A sign-in service sends its token back behind the "#".
  const inside: string[] = [];
  const [address, fragment] = splitAt(value, "#");
  const shown = maskPath(address, at, at, inside) + (fragment ? `#${maskPairs(fragment, at, inside)}` : "");
  if (!inside.length) return value;
  for (const n of inside) note(masked, n);
  return shown;
}

// A text that should be JSON and is not (cut off, a comma too many, several values, a form under the wrong name) has fields all the same.

/** A value under a secret name in a text: `text.slice(start, end)`. */
interface Secret {
  name: string;
  start: number;
  end: number;
}

const QUOTES = "\"'`";
const BLANKS = " \t\r\n";
/** No name without quotes has one of these. */
const NOT_IN_NAME = new Set(`${BLANKS}${QUOTES}{}[](),;&=:?<>|#`);
/** What comes behind a quoted value. */
const AFTER_VALUE = new Set(",}]&;)\r\n");
/** No name of a secret is shorter ("pin"), and a hostile text can hold a great many of those that are. */
const NAME_MIN = 3;
/** Whether a value without quotes ends at `i`. Behind "=" only a "&" or the end of the line ends it, and behind ":" a "," or a "&" with the next field behind it, or a bracket with nothing but the end or another sign behind it. */
const NEXT_FIELD = /,\s*(?:["'`{[\]}]|[\w$.-]+\s*[:=]|$)|&[\w$.%[\]-]+=|[}\]][ \t]*(?:[,}\]&\r\n]|$)/y;
function endsBare(text: string, i: number, sign: string): boolean {
  const c = text[i]!; // i is a position in text
  if (c === "\r" || c === "\n") return true;
  if (sign === "=") return c === "&";
  if (c !== "," && c !== "&" && c !== "}" && c !== "]") return false;
  NEXT_FIELD.lastIndex = i;
  return NEXT_FIELD.test(text);
}

/** The name before the ":" or "=" at `sign`, from `floor` on: what its quotes hold, else back to a character that is in no name. */
function nameBefore(text: string, sign: number, floor: number): { name: string; quoted: boolean } {
  let end = sign;
  while (end > floor && BLANKS.includes(text[end - 1]!)) end--; // above floor, which is 0 or more
  const last = end > floor ? text[end - 1]! : ""; // above floor
  const quoted = last !== "" && QUOTES.includes(last);
  const open = quoted && end > 1 ? text.lastIndexOf(last, end - 2) : -1;
  if (quoted) end--;
  let start = end;
  if (open >= floor) start = open + 1;
  else {
    const brackets = last === "]"; // `user[password]`
    while (start > floor && (!NOT_IN_NAME.has(text[start - 1]!) || (brackets && "[]".includes(text[start - 1]!)))) start--; // above floor
  }
  while (end > start && text[end - 1] === "\\") end--; // JSON in a string: its quotes are escaped
  return { name: text.slice(start, end), quoted };
}

/**
 * Whether a quote with `run` backslashes before it closes a value whose opening quote has `slashes` of them: none in JSON itself, one in
 * JSON in a string, three in a string of that. One with fewer closes the string around the value.
 */
const closes = (run: number, slashes: number): boolean => run < slashes || run % (2 * slashes + 2) === slashes;

/** The end of the group that opens at `from`, or of the text. */
function groupEnd(text: string, from: number): number {
  let open = 0;
  let quoted = false;
  let slashes = -1; // of the first quote in it
  for (let i = from, run = 0; i < text.length; i++) {
    const c = text[i]!; // i is a position in text
    if (c === "\\") {
      run++;
      continue;
    }
    if (c === '"') {
      if (slashes < 0) slashes = run;
      quoted = !quoted || !closes(run, slashes);
    } else if (!quoted) {
      if (c === "{" || c === "[") open++;
      else if ((c === "}" || c === "]") && --open === 0) return i + 1;
    }
    run = 0;
  }
  return text.length;
}

/** The value behind the ":" or "=" before `from`. Where its end is not clear it is taken to be longer: hidden too much and not too little. */
function valueAfter(text: string, from: number): { start: number; end: number; quoted: boolean } {
  let start = from;
  while (start < text.length && BLANKS.includes(text[start]!)) start++; // a position in text
  let slashes = 0;
  while (text[start + slashes] === "\\") slashes++;
  const first = text[start + slashes] ?? "";
  if (first && QUOTES.includes(first)) {
    start += slashes + 1;
    // A quote with more of the value behind it does not end it: one that was not escaped is why many a body does not parse.
    for (let i = start, run = 0; i < text.length; i++) {
      if (text[i] === "\\") {
        run++;
        continue;
      }
      if (text[i] === first && closes(run, slashes)) {
        let next = i + 1;
        while (text[next] === " " || text[next] === "\t") next++;
        const after = text[next];
        if (after === undefined || AFTER_VALUE.has(after) || (slashes > 0 && (after === "\\" || after === '"'))) return { start, end: i - Math.min(run, slashes), quoted: true };
        i = next - 1;
      }
      run = 0;
    }
    return { start, end: text.length, quoted: true };
  }
  let end = first === "{" || first === "[" ? groupEnd(text, start) : start;
  while (end < text.length && !endsBare(text, end, text[from - 1]!)) end++; // above 0: the sign
  while (end > start && BLANKS.includes(text[end - 1]!)) end--; // above start
  return { start, end, quoted: false };
}

/**
 * The values under secret names, in order: after `name=` and `"name":`, and with `bare` after `name:` too, which is a word of a sentence
 * just as often. No part of the text is looked at more than a few times.
 */
function secretsIn(text: string, bare: boolean): Secret[] {
  const out: Secret[] = [];
  const signs = /[:=]/g;
  let floor = 0;
  while (signs.test(text)) {
    const behind = signs.lastIndex;
    const { name, quoted: named } = nameBefore(text, behind - 1, floor);
    if (name.length < NAME_MIN || (text[behind - 1] === ":" && !bare && !named) || !secretName(name)) continue;
    const { start, end, quoted } = valueAfter(text, behind);
    if (end > start && (quoted || text.slice(start, end) !== "null")) out.push({ name, start, end });
    signs.lastIndex = floor = Math.max(end, behind);
  }
  return out;
}

/** `text` with other values in the places of `secrets`, and what is left of it without them. */
function withValues(text: string, secrets: readonly Secret[], valueOf: (s: Secret) => string): { text: string; rest: string } {
  const out: string[] = [];
  const rest: string[] = [];
  let at = 0;
  for (const s of secrets) {
    const before = text.slice(at, s.start);
    rest.push(before);
    out.push(before, valueOf(s));
    at = s.end;
  }
  const last = text.slice(at);
  return { text: [...out, last].join(""), rest: [...rest, last].join("") };
}

type ShownBody = Pick<CallMessage, "body" | "bodyKind" | "masked">;

/**
 * The text of a body as the browser may see it. One that dp cannot go through to its end, or whose text would be too long, is withheld as a
 * body that is no text: it is never cut, and never shown as it is.
 */
function maskBody({ headers, body }: RawMessage): ShownBody {
  const withheld: ShownBody = { body: null, bodyKind: "binary", masked: [] };
  const byType = bodyKindOf(headers, body);
  if (byType !== "json" && byType !== "form" && byType !== "text") return { ...withheld, bodyKind: byType };
  const raw = body.toString("utf-8");
  const kind = kindOfText(byType, raw);
  const shown: ShownBody & { body: string } = { body: raw, bodyKind: kind, masked: [] };
  if (kind === "form") shown.body = maskPairs(raw, "body", shown.masked);
  if (kind === "json") {
    const parsed = parseJson(raw);
    if (parsed.ok) {
      const found: Found = { masked: shown.masked, layout: 0, unclear: false };
      const value = maskJson(parsed.value, "body", found);
      if (found.unclear) return withheld;
      shown.body = body.length + found.layout > SHOWN_MAX ? JSON.stringify(value) : JSON.stringify(value, null, 2);
    } else if (body.includes(0))
      return withheld; // two bytes for each character: no name in it can be read
    else {
      shown.bodyKind = "text";
      const secrets = secretsIn(raw, true);
      for (const s of secrets) note(shown.masked, fieldIn("body", s.name));
      shown.body = withValues(raw, secrets, () => MASK).text;
      if (holdsSecret(shown.body)) return withheld; // one more in codes, and where its value ends is not known
    }
  }
  return shown.body.length > SHOWN_MAX ? withheld : shown;
}

/** The message as the browser may see it. The same raw message always gives the same text, so an untouched edit can be told apart. */
export const maskMessage = (raw: RawMessage): CallMessage => shownOf(raw).message;

/** The same, with whether its body has values that are hidden or is not shown at all. */
function shownOf(raw: RawMessage): { message: CallMessage; bodyHides: boolean } {
  const masked: string[] = [];
  const headers = raw.headers.map(([k, v]): [string, string] => [k, maskHeader(k, v, masked)]);
  const path = raw.path === undefined ? undefined : maskPath(raw.path, "path", "query", masked);
  const shown = maskBody(raw);
  const message: CallMessage = {
    ...(raw.method !== undefined ? { method: raw.method } : {}),
    ...(path !== undefined ? { path } : {}),
    ...(raw.status !== undefined ? { status: raw.status } : {}),
    headers,
    body: shown.body,
    bodyKind: shown.bodyKind,
    bytes: raw.body.length,
    masked: [...masked, ...shown.masked].slice(0, NAMES_MAX),
  };
  return { message, bodyHides: shown.masked.length > 0 || (shown.body === null && raw.body.length > 0) };
}

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const hidden = (what: string) => new ModelError(`${what} is "${MASK}", but there is no hidden value there to keep. Type the value, or leave the field as it was shown.`);
/** A character in words: itself, or its number when it is one that nobody sees. */
const inWords = (c: string): string => (/[\p{C}\p{Z}]/u.test(c) ? `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}` : `"${c}"`); // one character

/** Refuses a header that a person typed and Node would not send: `writeHead` and `request` throw for the same characters in a name and in a value. */
export function checkHeader(name: string, value: string): void {
  if (!TOKEN.test(name)) throw new ModelError(`"${name}" is not a header name.`);
  if (/[\r\n\0]/.test(value)) throw new ModelError(`The value of the header ${name} has a line break.`);
  const bad = /[^\t\x20-\x7e\x80-\xff]/u.exec(value);
  if (bad) throw new ModelError(`The value of the header ${name} has a character that a header cannot hold: ${inWords(bad[0])}.`);
}

/** Lists of values by name, each made once however often a name comes. */
function byName(pairs: Iterable<readonly [string, string]>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [k, v] of pairs) {
    const list = out.get(k);
    if (list) list.push(v);
    else out.set(k, [v]);
  }
  return out;
}
/** Counts the times a name came before. */
function counter(): (name: string) => number {
  const seen = new Map<string, number>();
  return (name) => {
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return n;
  };
}

const tooDeep = (v: unknown, level = 1): boolean => v !== null && typeof v === "object" && (level > JSON_LEVELS || Object.values(v).some((x) => tooDeep(x, level + 1)));

// The way back. With `keep` no hidden value of a body is in what is made: "•••" stays, or other characters stand for it. `refuseShown` compares with that.

function restoreJson(edited: unknown, original: unknown, at: string, keep: boolean): unknown {
  if (edited === MASK) {
    if (original === undefined) throw hidden(at);
    return keep ? MASK : original;
  }
  if (Array.isArray(edited)) {
    const orig = Array.isArray(original) ? original : [];
    if (edited.length !== orig.length && JSON.stringify(edited).includes(`"${MASK}"`))
      throw new ModelError(`${at} has hidden values and its number of items changed, so dp cannot tell which hidden value belongs where. Type the values, or keep the number of items.`);
    return edited.map((x, i) => restoreJson(x, orig[i], `${at}.${i}`, keep));
  }
  if (edited && typeof edited === "object") {
    const orig = original && typeof original === "object" && !Array.isArray(original) ? (original as Record<string, unknown>) : {};
    return Object.fromEntries(Object.entries(edited).map(([k, x]) => [k, restoreJson(x, x !== MASK || hides(k, orig[k]) ? orig[k] : undefined, `${at}.${k}`, keep)]));
  }
  return edited;
}

/** Refuses to put a value back when there were several of its name and their number changed: which one it was is not to be told. */
function sameNumber(name: string, was: readonly string[] | undefined, now: readonly string[] | undefined): void {
  if (was && was.length > 1 && was.length !== now?.length)
    throw new ModelError(`The number of ${name} changed, so dp cannot tell which hidden value belongs where. Type the values, or keep as many as there were.`);
}

/** Pairs are matched by their names as they are written. Only a pair that a person changed is written anew, in the codes of a form unless `asTyped`. */
function restorePairs(edited: string, original: string, at: string, keep: boolean, asTyped = false): string {
  const orig = byName(original.split("&").map(pairOf));
  const pairs = edited.split("&");
  const now = byName(pairs.map(pairOf));
  const nth = counter();
  return pairs
    .map((pair) => {
      const [name, value] = pairOf(pair);
      const real = orig.get(name)?.[nth(name)];
      if (value === real) return pair;
      const typed = value.replaceAll("%E2%80%A2", "•");
      if (!typed.includes(MASK)) return asTyped ? pair : new URLSearchParams(pair).toString();
      const field = name ? `${at}.${decoded(name.slice(0, -1))}` : `A part of the ${at}`;
      if (typed !== MASK || real === undefined || !hides(name.slice(0, -1), real)) throw hidden(field);
      sameNumber(name ? `fields ${field}` : `values without a name in the ${at}`, orig.get(name), now.get(name));
      return name + (keep ? MASK : real);
    })
    .join("&");
}

/** The real path of an edited one: what was hidden in it and in its query is put back by name. */
function restorePath(edited: string, original: string, inPath: string, inQuery: string): string {
  const [p, q] = splitPath(edited);
  const [origP, origQ] = splitPath(original);
  const whole: string[] = [];
  const seen: string[] = [];
  for (const s of origP.split("/")) (hidesSegment(s) ? whole : seen).push(s);
  const paramsOf = (all: readonly string[]) => byName(all.flatMap((s) => [...s.matchAll(PATH_PARAM)].map(([, name = "", value = ""]) => [name, value] as const)));
  const orig = paramsOf(seen);
  const nth = counter();
  const segments = p.split("/");
  const now = paramsOf(segments);
  // Segments have no names: they are told apart by their order, so their number has to stay.
  const kept = segments.filter((s) => s === MASK).length;
  if (kept && kept !== whole.length) throw hidden("A part of the path");
  let at = 0;
  const path = segments
    .map((segment) => {
      if (segment === MASK) return whole[at++]!; // as many as there are
      if (segment.replace(PATH_PARAM, (all, _name, value: string) => (value === MASK ? "" : all)).includes(MASK)) throw hidden("A part of the path");
      return segment.replace(PATH_PARAM, (all, name: string, value: string) => {
        const n = nth(name);
        if (value !== MASK) return all;
        const real = orig.get(name)?.[n];
        if (real === undefined || !hides(name, real)) throw hidden(`${inPath}.${name}`);
        sameNumber(`parameters ${inPath}.${name}`, orig.get(name), now.get(name));
        return `;${name}=${real}`;
      });
    })
    .join("/");
  return q ? `${path}?${restorePairs(q, origQ, inQuery, false)}` : path;
}

/** Where a browser goes with an address, without its path; it can be on a page of either kind. Null: it is no address. */
function placesOf(address: string): string | null {
  try {
    return ["http://dp.invalid/", "https://dp.invalid/"]
      .map((base) => new URL(address, base))
      .map((u) => `${u.protocol}//${u.username}:${u.password}@${u.host}`)
      .join(" ");
  } catch {
    return null;
  }
}

/** The scheme and the host as they are written, for programs that read them in another way than a browser: a "\" or a number that starts with 0 in the host. */
const writtenPlace = (address: string): string => (/^(?:[a-z][a-z\d+.-]*:)?(?:[\\/]{2,}[^/?#]*)?/i.exec(address)?.[0] ?? "").toLowerCase();
const goesElsewhere = (at: string) =>
  new ModelError(`${at} holds a hidden value ("${MASK}") and now goes to another address, so dp does not put the value back. Keep the scheme and the host, or type the value.`);
/** An address goes to the same place as before when a hidden value in it is kept: else an edit could send that value to another host. */
function restoreAddress(edited: string, original: string, at: string): string {
  const place = placesOf(edited);
  if (place === null || place !== placesOf(original) || writtenPlace(edited) !== writtenPlace(original)) throw goesElsewhere(at);
  const [address, fragment] = splitAt(edited, "#");
  const [origAddress, origFragment] = splitAt(original, "#");
  const real = restorePath(address, origAddress, at, at);
  return fragment ? `${real}#${restorePairs(fragment, origFragment, at, false)}` : real;
}

const LETTERS = "abcdfghijklmnopqrstuvwxyz";
/** The next of a kind: a text made of them reads like the one before to every parser, and says something else. Signs, and codes of them, stay. */
function nextOf(c: string): string {
  const hex = /^(?:%|\\u)(.+)$/.exec(c.length > 2 ? c : "")?.[1];
  if (hex) {
    const n = parseInt(hex, 16);
    const char = String.fromCharCode(n);
    const next = n > 127 ? n ^ 1 : /[\da-z]/i.test(char) ? nextOf(char).charCodeAt(0) : n;
    return c.slice(0, -hex.length) + next.toString(16).padStart(hex.length, "0");
  }
  if (c.length > 1) return c === "true" ? "false" : c === "false" ? "true" : c;
  if (/\d/.test(c)) return c === "9" ? "1" : String(Number(c) + 1);
  if (/e/i.test(c)) return c === "e" ? "f" : "F";
  const i = LETTERS.indexOf(c.toLowerCase());
  if (i < 0) return c === "\u00a4" ? "\u00a7" : "\u00a4";
  const next = LETTERS[(i + 1) % LETTERS.length]!; // within the letters
  return c === c.toLowerCase() ? next : next.toUpperCase();
}
const TO_CHANGE = /\\u[\da-fA-F]{4}|\\[^]|%[\da-fA-F]{2}|\b(?:true|false|null)\b|(?<!\d)[eE]|[eE](?![+-]?\d)|[\da-df-zA-DF-Z]|[^\0-\x7f]/g;
/** A value of the same shape as a hidden one of a text, with other letters and digits. ("e" stays in numbers such as 1e5.) It is never the value itself: what has none of them gets a number where JSON can have one, else "•••". */
function standIn(value: string): string {
  const other = value.replace(TO_CHANGE, nextOf);
  return other !== value ? other : parseJson(value).ok ? "7" : MASK;
}

/** The real text of an edited one that is no JSON (`secretsIn`). The fields of one name are told apart by their order, so their number has to stay. */
function restoreText(edited: string, original: string, keep: boolean): string {
  const was = secretsIn(original, true);
  const orig = byName(was.map((s) => [s.name, original.slice(s.start, s.end)] as const));
  const now = secretsIn(edited, true);
  const names = byName(now.map((s) => [s.name, ""] as const));
  const nth = counter();
  const { text, rest } = withValues(edited, now, (s) => {
    const value = edited.slice(s.start, s.end);
    const n = nth(s.name);
    if (!value.includes(MASK)) return value;
    const reals = orig.get(s.name);
    const real = reals?.[n];
    if (value !== MASK || !reals) throw hidden(`body.${s.name}`);
    if (real === undefined || reals.length !== names.get(s.name)?.length)
      throw new ModelError(`The number of fields called ${s.name} changed, so dp cannot tell which hidden value belongs where. Type the values, or keep the fields as they were.`);
    return keep ? standIn(real) : real;
  });
  if (rest.includes(MASK) && !withValues(original, was, () => "").rest.includes(MASK)) throw hidden("A part of the body");
  // A value behind "=" can be in an address.
  if (now.some((s) => edited[s.start - 1] === "=" && edited.slice(s.start, s.end) === MASK) && placesIn(edited) !== placesIn(original)) throw goesElsewhere("body");
  return text;
}

/** The hosts of the addresses in a text, as they are written. */
const placesIn = (text: string): string => (text.match(/(?:https?:)?[\\/]{2,}[^\s"'`/?#]*|https?:[^\s"'`/?#]*/gi) ?? []).join(" ").toLowerCase();

/** The body of an edited text; `kind`: how the original was shown. */
function restoreBody(text: string, raw: RawMessage, kind: CallMessage["bodyKind"], keep: boolean): string {
  const original = raw.body.toString("utf-8");
  // A text that only looks like a form, such as Base64 with its "=" at the end, is sent as it was typed.
  if (kind === "form") {
    const asTyped = bodyKindOf(raw.headers, raw.body) !== "form";
    const real = restorePairs(text, original, "body", keep, asTyped);
    if (asTyped && real !== text && placesIn(text) !== placesIn(original)) throw goesElsewhere("body"); // `https://…?page=1&token=•••`
    return real;
  }
  // JSON that is shown as text could not be read.
  if (kind === "text") return kindOfText(bodyKindOf(raw.headers, raw.body), original) === "json" ? restoreText(text, original, keep) : text;
  if (kind !== "json") return text;
  const parsed = parseJson(text);
  if (!parsed.ok) {
    if (text.includes(MASK)) throw new ModelError(`The body is not valid JSON, so dp cannot put the hidden values ("${MASK}") back. Fix the JSON, or type the values.`);
    return text;
  }
  if (tooDeep(parsed.value)) throw new ModelError(`The body is nested more than ${JSON_LEVELS} levels deep, so dp cannot change it.`);
  const orig = parseJson(original);
  return JSON.stringify(restoreJson(parsed.value, orig.ok ? orig.value : undefined, "body", keep));
}

/**
 * Refuses an edit after which dp would show what it hides of the body: a new type or a new text around a value can make dp read a body in
 * another way. What is shown of it may not depend on the hidden values: it is the same with others in their places, or it is withheld.
 */
function refuseShown(raw: RawMessage, shown: CallMessage, out: RawMessage, edit: string | null | undefined): void {
  const changed = edit !== undefined && edit !== shown.body;
  const typed = changed ? restoreBody(edit ?? "", raw, shown.bodyKind, true) : shown.body;
  if (changed && typed === out.body.toString("utf-8")) return; // no hidden value is in it, however "•••" was written
  const { body: now, bodyKind } = maskBody(out);
  if (now === null || (!changed && now === shown.body)) return;
  if (typed === null) {
    // It was withheld. As JSON that can be read each of its values has a name to go by; read in any other way a secret can be missed.
    if (bodyKind === "json") return;
    throw new ModelError("dp does not show this body, and after this change it would, without knowing what is secret in it. Leave the Content-Type and the Content-Encoding as they were.");
  }
  if (now !== maskBody({ ...out, body: Buffer.from(typed, "utf-8") }).body)
    throw new ModelError(
      `After this change dp would show what it hides of the body now, so it does not make it. Leave the Content-Type and the text around "${MASK}" as they were, or type the values.${shown.bodyKind === "form" ? ' In a form write a space as "+" and a quote as "%22".' : ""}`,
    );
}

/**
 * The real message after a person's edit of the shown one. A value left as "•••" keeps the hidden value that was
 * there; "•••" anywhere else is refused, so a hidden value can never be moved to another field, to another host or into sight.
 */
export function mergeMasked(raw: RawMessage, edit: Partial<CallMessage>): { message: RawMessage; edited: boolean } {
  const { message: shown, bodyHides } = shownOf(raw);
  const out: RawMessage = { ...raw, headers: raw.headers.map(([k, v]): [string, string] => [k, v]) };
  let edited = false;

  if (edit.method !== undefined && edit.method.toUpperCase() !== raw.method?.toUpperCase()) {
    if (!TOKEN.test(edit.method)) throw new ModelError(`"${edit.method}" is not an HTTP method.`);
    out.method = edit.method.toUpperCase();
    edited = true;
  }
  if (edit.status !== undefined && edit.status !== raw.status) {
    if (!Number.isInteger(edit.status) || edit.status < 100 || edit.status > 599) throw new ModelError("A status is a number from 100 to 599.");
    out.status = edit.status;
    edited = true;
  }
  if (edit.path !== undefined && edit.path !== shown.path) {
    if (!edit.path.startsWith("/") || /[\r\n\s]/.test(edit.path)) throw new ModelError('A path starts with "/" and has no spaces.');
    out.path = restorePath(edit.path, raw.path ?? "", "path", "query");
    const bad = /[^\x21-\xff]/u.exec(out.path);
    if (bad) throw new ModelError(`The path has a character that cannot be sent as it is: ${inWords(bad[0])}. Write it as a %-code.`);
    edited = true;
  }
  if (edit.headers !== undefined && JSON.stringify(edit.headers) !== JSON.stringify(shown.headers)) {
    const lower = ([k, v]: [string, string]) => [k.toLowerCase(), v] as const;
    const orig = byName(raw.headers.map(lower));
    const was = byName(shown.headers.map(lower));
    const now = byName(edit.headers.map(lower));
    const nth = counter();
    out.headers = edit.headers.map(([k, v]): [string, string] => {
      const key = k.toLowerCase();
      const n = nth(key);
      const real = orig.get(key)?.[n];
      if (real !== undefined && v.includes(MASK)) sameNumber(`headers ${k}`, orig.get(key), now.get(key));
      if (real !== undefined && v === was.get(key)?.[n]) {
        // Left as it was shown. Another letter case in the name can make another word of its end ("PAN", "Span").
        if (v.includes(MASK) && maskHeader(k, real, []) !== v)
          throw new ModelError(`Under the name ${k} dp would show the hidden value of this header, so it does not change the name. Type the value.`);
        return [k, real];
      }
      if (real === undefined || !v.includes(MASK) || !ADDRESS_HEADERS.has(key)) {
        if (v.includes(MASK)) throw hidden(`The header ${k}`);
        checkHeader(k, v);
        return [k, v];
      }
      const value = restoreAddress(v, real, `header.${key}`);
      checkHeader(k, value);
      return [k, value];
    });
    edited = true;
  }
  if (edit.body !== undefined && edit.body !== shown.body) {
    if (shown.bodyKind === "binary") throw new ModelError("This body is not text, so it cannot be changed here. The path and the headers can.");
    out.body = Buffer.from(restoreBody(edit.body ?? "", raw, shown.bodyKind, false), "utf-8");
    edited = true;
  }
  // Of two fields with one name JSON has the last only: a secret in the other is in the text all the same.
  if (edited && (bodyHides || (shown.bodyKind === "json" && holdsSecret(raw.body.toString("utf-8"))))) refuseShown(raw, shown, out, edit.body);
  return { message: out, edited };
}

// ------------------------------------------------------------------ breakpoints and watches

/** The value of a field of a shown message ("" for an empty one, undefined when it is not there). Values are the shown ones: a hidden value reads "•••". */
export function fieldValue(msg: CallMessage, field: string): string | undefined {
  return fieldReader(msg)(field);
}

/** Reads fields of one shown message, each as `fieldValue` does: a JSON body is parsed once, however many fields are asked for. */
export function fieldReader(msg: CallMessage): (field: string) => string | undefined {
  let json: ReturnType<typeof parseJson> | null = null;
  return (field) => {
    const dot = field.indexOf(".");
    const head = (dot < 0 ? field : field.slice(0, dot)).toLowerCase();
    const rest = dot < 0 ? "" : field.slice(dot + 1);
    if (head === "status") return msg.status === undefined ? undefined : String(msg.status);
    if (head === "method") return msg.method;
    if (head === "path") return msg.path === undefined ? undefined : splitPath(msg.path)[0];
    if (head === "header") return msg.headers.find(([k]) => k.toLowerCase() === rest.toLowerCase())?.[1];
    if (head === "query") return msg.path === undefined ? undefined : (new URLSearchParams(splitPath(msg.path)[1]).get(rest) ?? undefined);
    if (head !== "body" || msg.body === null) return undefined;
    if (msg.bodyKind === "form") return new URLSearchParams(msg.body).get(rest) ?? undefined;
    if (msg.bodyKind !== "json") return rest ? undefined : msg.body;
    json ??= parseJson(msg.body);
    if (!json.ok) return undefined;
    let v: unknown = json.value;
    for (const part of rest ? rest.split(".") : []) {
      if (v === null || typeof v !== "object") return undefined;
      v = (v as Record<string, unknown>)[part];
    }
    if (v === undefined) return undefined;
    return typeof v === "string" ? v : JSON.stringify(v);
  };
}

export function evalCondition(c: BreakpointCondition, msg: CallMessage): boolean {
  const v = fieldValue(msg, c.field);
  if (c.op === "exists") return v !== undefined;
  if (v === undefined) return c.op === "!=";
  switch (c.op) {
    case "=":
      return v === c.value;
    case "!=":
      return v !== c.value;
    case "contains":
      return v.includes(c.value);
    case ">":
      return Number(v) > Number(c.value);
    case "<":
      return Number(v) < Number(c.value);
  }
}

const OPS = new Set(["=", "!=", "contains", ">", "<", "exists"]);
const FIELD = /^(status|method|path|body(\.[^\s.]+)*|header\.[^\s.]+|query\.[^\s]+)$/i;

/** A field path as a breakpoint condition or a watch names it. */
export function cleanField(value: unknown): string {
  const f = String(value ?? "").trim();
  if (!FIELD.test(f) || f.length > 200) throw new ModelError(`"${f}" is not a field. Use body.<name>, header.<name>, query.<name>, status, method or path.`);
  return f;
}

/** Checks a breakpoint a client sent; unknown keys are dropped. */
export function cleanBreakpoint(ws: Workspace, value: unknown): Breakpoint {
  const b = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const on = (b.on && typeof b.on === "object" ? b.on : {}) as Record<string, unknown>;
  const idx = buildIndex(ws);
  const s = (v: unknown) => String(v ?? "");
  let target: Breakpoint["on"];
  if (on.type === "relationship") target = { type: "relationship", id: idx.rel(s(on.id)).id };
  else if (on.type === "element") target = { type: "element", id: idx.el(s(on.id)).id };
  else if (on.type === "step") {
    const flow = listFlows(ws).find((f) => f.key === s(on.flow));
    if (!flow?.steps.some((x) => x.order === s(on.order))) throw new ModelError("That flow has no such step.");
    target = { type: "step", flow: flow.key, order: s(on.order) };
  } else if (on.type === "stage") {
    const rel = idx.rel(s(on.relationshipId));
    if (!getJson<Stage>(rel, STAGES_KEY).some((x) => x.id === s(on.stageId))) throw new ModelError("That relationship has no such stage.");
    target = { type: "stage", relationshipId: rel.id, stageId: s(on.stageId) };
  } else throw new ModelError("A breakpoint is on a relationship, an element, a flow step or a stage.");
  const phase = b.phase === "response" || b.phase === "both" ? b.phase : "request";
  const method = s(b.method).trim().toUpperCase();
  if (method && !TOKEN.test(method)) throw new ModelError(`"${method}" is not an HTTP method.`);
  const path = s(b.path).trim();
  if (path && (!path.startsWith("/") || path.length > 500)) throw new ModelError('A breakpoint path starts with "/".');
  const conditions = (Array.isArray(b.conditions) ? b.conditions : []).slice(0, 10).map((c: Record<string, unknown>): BreakpointCondition => {
    const op = s(c?.op);
    if (!OPS.has(op)) throw new ModelError(`"${op}" is not a comparison. Use =, !=, contains, >, < or exists.`);
    return { field: cleanField(c?.field), op: op as BreakpointCondition["op"], value: s(c?.value).slice(0, 500) };
  });
  const id = /^[A-Za-z0-9_-]{1,40}$/.test(s(b.id)) ? s(b.id) : "";
  if (!id) throw new ModelError("A breakpoint needs an ID.");
  return { id, on: target, phase, ...(method ? { method } : {}), ...(path ? { path } : {}), conditions, enabled: b.enabled !== false };
}

/** Does the breakpoint stop this call in this phase? `request` and `response` are the shown messages. */
export function breakpointHits(
  ws: Workspace,
  bp: Breakpoint,
  call: { relationshipId: string; stageId?: string },
  phase: "request" | "response",
  request: CallMessage,
  response: CallMessage | null,
): boolean {
  if (!bp.enabled) return false;
  const idx = buildIndex(ws);
  const on = bp.on;
  if (on.type === "step") {
    const step = listFlows(ws)
      .find((f) => f.key === on.flow)
      ?.steps.find((s) => s.order === on.order);
    if (!step || step.relationshipId !== call.relationshipId || call.stageId) return false;
    if ((step.response ? "response" : "request") !== phase) return false;
  } else {
    if (bp.phase !== "both" && bp.phase !== phase) return false;
    if (on.type === "relationship" && (on.id !== call.relationshipId || call.stageId)) return false;
    if (on.type === "stage" && (on.relationshipId !== call.relationshipId || on.stageId !== call.stageId)) return false;
    if (on.type === "element") {
      const rel = idx.relationships.get(call.relationshipId);
      let inside = false;
      for (let id: string | null = rel?.destinationId ?? null; id; id = idx.parentOf(id)) if (id === on.id) inside = true;
      if (!inside) return false;
    }
  }
  if (bp.method && bp.method !== "*" && bp.method !== request.method?.toUpperCase()) return false;
  if (bp.path) {
    let url: URL;
    try {
      url = new URL(request.path ?? "/", "http://x");
    } catch {
      return false;
    }
    if (!endpointMatches({ method: "*", path: bp.path }, "GET", url)) return false;
  }
  const subject = phase === "response" && response ? response : request;
  // Query, method and path are the request's in either phase.
  return bp.conditions.every((c) => evalCondition(c, /^(query|method|path)\b/i.test(c.field) ? request : subject));
}
