/**
 * API endpoints: which relationship an HTTP call belongs to.
 *
 * A relationship lists the HTTP calls it carries as endpoints (`dp.endpoints`, see modelEdits.ts).
 *
 * Endpoint matching: the method must be equal (or "*"). A path pattern is compared segment by
 * segment with the call's path: ":name" matches one segment, a final "*" matches the rest, anything
 * else must be equal. A pattern that is a full URL is compared with the call's origin and path. The parameters
 * of a call's own path (";name=value", such as a session ID) do not count, and are in no endpoint that dp suggests.
 *
 * Which operations of an API description an endpoint is about (`operationsFor`, Wave 13) is another question: there both sides are
 * patterns, and a call is not needed to answer it.
 * - The method must be equal, or "*" on either side. The query of an endpoint does not count.
 * - A path is compared segment by segment, letter case included. ":name" and "{name}" are the same whatever the name is, also as a part
 *   of a segment ("{id}.json"); a parameter of the endpoint is never a fixed word of the description.
 * - A fixed word of the endpoint fills a parameter of the description ("/orders/42" is "/orders/{id}"), but only where the description
 *   has no path that says the word: "/orders/latest" is that path when there is one, whatever its methods are.
 * - A final "*" matches the rest, or nothing.
 * - A path of the description is tried as it is and behind each of its bases (the path of a server), so an endpoint may have the base or
 *   leave it out. An endpoint that is a full URL counts by its path: the same service may be drawn at another address.
 */

import type { Endpoint } from "../shared/types.js";

function segments(p: string): string[] {
  return p.split("/").filter(Boolean);
}

/** A path without the parameters of its segments: "/cart;jsessionid=1/items" is "/cart/items", and so is "/cart/;jsessionid=1/items". */
const plainOf = (path: string): string => path.replace(/;[^/]*/g, "");

function pathMatches(pattern: string, path: string): boolean {
  const ps = segments(pattern);
  // A segment that is only parameters is none, unless the endpoint names it.
  const named = ps.some((p) => p.startsWith(";"));
  const xs = segments(path).filter((x) => named || !x.startsWith(";"));
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i]!;
    if (p === "*" && i === ps.length - 1) return true;
    const x = xs[i];
    if (x === undefined) return false;
    if (p.startsWith(":")) continue;
    if (p !== x && p !== plainOf(x)) return false;
  }
  return ps.length === xs.length;
}

/** Does the endpoint match a call with this method and absolute URL? */
export function endpointMatches(ep: Endpoint, method: string, url: URL): boolean {
  if (ep.method !== "*" && ep.method !== method.toUpperCase()) return false;
  if (/^https?:\/\//.test(ep.path)) {
    let pat: URL;
    try {
      pat = new URL(ep.path.replace(/\*$/, "__dp_rest__"));
    } catch {
      return false;
    }
    if (pat.origin !== url.origin) return false;
    return pathMatches(decodeURI(pat.pathname).replace(/__dp_rest__$/, "*"), url.pathname);
  }
  return pathMatches(ep.path, url.pathname);
}

/** A segment that looks like an ID: a number, a UUID, a long hex or base-32 token. */
const ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|[0-9A-Za-z_-]{20,}|[a-z]+_[0-9A-Za-z]{6,})$/i;

/** An endpoint for a call: its path with ID-like segments, and those that `hidden` names, replaced by ":id". */
export function suggestEndpoint(method: string, url: URL, hidden: (segment: string) => boolean = () => false): Endpoint {
  const parts = segments(plainOf(url.pathname)).map((s) => (ID_SEGMENT.test(s) || hidden(s) ? ":id" : s));
  return { method: method.toUpperCase(), path: "/" + parts.join("/") };
}

// ------------------------------------------------------------------ the operations of an API description (Wave 13)

/** An operation of an API description: a method and a path with "{name}" for its parameters. */
export interface PathTemplate extends Endpoint {
  /** The paths of the servers it is behind ("/v1"). */
  bases?: readonly string[];
}

/** What stands for a parameter in a segment that is made ready to compare: no name is that. */
const PARAM = "{}";

/** A segment without the names of its parameters. */
function plainSegment(s: string): string {
  const plain = s.replace(/^:[\w-]+/, PARAM).replace(/\{[^{}]*\}/g, PARAM);
  return plain.startsWith(":") ? PARAM : plain;
}

/** The segments of a path or a full URL, ready to compare: no origin, no query, no names of parameters. */
function plainPath(p: string): string[] {
  let path = p.replace(/^[A-Za-z][A-Za-z\d+.-]*:\/\/[^/?#]*/, "").replace(/[?#].*$/s, "");
  try {
    path = decodeURI(path);
  } catch {
    // Not encoded: it stays as it is written.
  }
  return segments(path).map(plainSegment);
}

/** An endpoint as one text that is the same however its parameters are called and whether or not it has an address. */
export const endpointKey = ({ method, path }: Endpoint): string => `${method} /${plainPath(path).join("/")}`;

/** Whether a word can stand for a segment with parameters: every parameter is at least one character. */
function fills(word: string, segment: string): boolean {
  const [first = "", ...rest] = segment.split(PARAM);
  const last = rest.pop();
  if (last === undefined || !word.startsWith(first)) return false;
  let at = first.length;
  for (const fixed of rest) {
    const next = word.indexOf(fixed, at + 1);
    if (next === -1) return false;
    at = next + fixed.length;
  }
  return word.length - last.length > at && word.endsWith(last);
}

/** How many words of the endpoint fill a parameter of the path behind a base; null when it is another path. */
function filled(endpoint: readonly string[], base: readonly string[], path: readonly string[]): number | null {
  let n = 0;
  for (let i = 0; ; i++) {
    const [a, b] = [endpoint[i], i < base.length ? base[i] : path[i - base.length]];
    if ((a === "*" && i === endpoint.length - 1) || (b === "*" && i === base.length + path.length - 1) || (a === undefined && b === undefined)) return n;
    if (a === undefined || b === undefined) return null;
    if (a === b) continue;
    if (a.includes(PARAM) || !fills(a, b)) return null;
    n++;
  }
}

const NO_BASES: readonly string[] = [];

/** Which of the operations an endpoint is about, in the order given; the rules are at the top. The paths are made ready once, and each endpoint is looked up once. */
export function operationsFor<T extends PathTemplate>(operations: readonly T[]): (ep: Endpoint) => readonly T[] {
  /** Each list of bases, made ready once: thousands of paths can share it. */
  const behind = new Map<readonly string[], { n: number; bases: string[][] }>();
  const paths = new Map<string, { bases: readonly string[][]; path: string[]; operations: T[] }>();
  for (const op of operations) {
    const list = op.bases ?? NO_BASES;
    let ready = behind.get(list);
    if (!ready) behind.set(list, (ready = { n: behind.size, bases: [[], ...list.map(plainPath)] }));
    const key = `${ready.n} ${op.path}`;
    let at = paths.get(key);
    if (!at) paths.set(key, (at = { bases: ready.bases, path: plainPath(op.path), operations: [] }));
    at.operations.push(op);
  }
  const place = new Map(operations.map((op, i) => [op, i]));
  /** The operations of the paths that need the fewest words filled in. */
  const at = (endpoint: readonly string[]): T[] => {
    let fewest = Infinity;
    let found: T[] = [];
    for (const p of paths.values()) {
      const n = Math.min(...p.bases.map((base) => filled(endpoint, base, p.path) ?? Infinity));
      if (n === Infinity || n > fewest) continue;
      if (n < fewest) found = [];
      fewest = n;
      for (const op of p.operations) found.push(op);
    }
    return found.sort((a, b) => (place.get(a) ?? 0) - (place.get(b) ?? 0));
  };
  const known = new Map<string, readonly T[]>();
  return ({ method, path }) => {
    const key = `${method} ${path}`;
    let found = known.get(key);
    if (!found) known.set(key, (found = at(plainPath(path)).filter((op) => method === "*" || op.method === "*" || op.method === method)));
    return found;
  };
}
