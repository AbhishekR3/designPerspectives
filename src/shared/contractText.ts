/**
 * A contract of a relationship in words (Wave 13), for the page, `dp diff`, `dp contracts` and the labels of changes. Pure: free of Node
 * and DOM imports. What dp stores of a contract is in src/core/contractData.ts.
 */

import { CONTRACT_KINDS, type ContractChange, type ContractRef } from "./types.js";

/** What of a contract, or of a mark, the words need. */
type Named = Pick<ContractRef, "kind" | "file" | "pointer"> & { direction?: string };

/** One part of a JSON pointer as it reads: "~1api~1orders" is "/api/orders". */
export const pointerPart = (part: string): string => part.replace(/~1/g, "/").replace(/~0/g, "~");

/** The operation that a pointer into an OpenAPI file leads to, "POST /api/orders" for "/paths/~1api~1orders/post"; null for any other pointer, also for one whose path does not start with "/", which no path of such a file does. */
export function operationWords(pointer: string | undefined): string | null {
  const parts = (pointer ?? "").split("/");
  if (parts.length !== 4 || parts[0] !== "" || parts[1] !== "paths" || !parts[2]!.startsWith("~1") || !/^[a-z]+$/i.test(parts[3]!)) return null;
  return `${parts[3]!.toUpperCase()} ${pointerPart(parts[2]!)}`;
}

/** The operation that a pointer into an OpenAPI file leads to, as a method and a path; null for any other pointer. */
export function operationOfPointer(pointer: string | undefined): { method: string; path: string } | null {
  const words = operationWords(pointer);
  if (words === null) return null;
  const space = words.indexOf(" ");
  return { method: words.slice(0, space), path: words.slice(space + 1) };
}

/** What a contract is of, in a few words: "POST /api/orders (response)", "schemas/order.json /definitions/Order (message)", "the example data". A text of the model, on one line. */
export function contractWords(ref: Named): string {
  const operation = ref.kind === "openapi" ? operationWords(ref.pointer) : null;
  const what = operation ?? ([ref.file, ref.pointer].filter(Boolean).join(" ") || (ref.kind === "sample" ? "the example data" : `a contract of the kind "${ref.kind}"`));
  return ref.direction ? `${what} (${ref.direction})` : what;
}

const KIND_WORDS: Readonly<Record<string, string>> = { openapi: "OpenAPI", jsonschema: "JSON Schema", sample: "sample" } satisfies Record<(typeof CONTRACT_KINDS)[number], string>;

/** The name of a kind, for people; one that this dp does not know as it is stored. */
export const contractKindWords = (kind: string): string => (Object.hasOwn(KIND_WORDS, kind) ? KIND_WORDS[kind]! : kind);

/** One contract with its kind and its file, on one line: "OpenAPI file api/openapi.json, POST /api/orders, response". */
export function contractText(ref: Named): string {
  const operation = ref.kind === "openapi" ? operationWords(ref.pointer) : null;
  const what = ref.file ? `${contractKindWords(ref.kind)} file ${ref.file}` : ref.kind === "sample" ? "sample: the example data" : contractKindWords(ref.kind);
  return [what, operation ?? ref.pointer, ref.direction].filter(Boolean).join(", ");
}

/** A list of contracts on one line, for a table cell or a changed field; "none" when there is none. */
export const contractListText = (refs: readonly Named[]): string => refs.map(contractText).join("; ") || "none";

// ------------------------------------------------------------------ what changed

/** Things a sentence lists before it counts the rest. */
const SHOWN = 10;

/** The first of a list, and how many more there are: "a; b; and 3 more". */
export const firstOf = (list: readonly string[], most = SHOWN, between = "; "): string => [...list.slice(0, most), ...(list.length > most ? [`and ${list.length - most} more`] : [])].join(between);

/** A name that reads as it is in a path of fields: no character that a path uses itself or a list of them is parted by, none that nobody sees, and no space but a single one within it. */
const BARE_NAME = /^[^\s.[\]"'\\,;\p{C}]+(?: [^\s.[\]"'\\,;\p{C}]+)*$/u;
/**
 * A field's path as a person reads it. What dp stores (`fieldPath` in src/core/contractFields.ts) has a name that is no plain one as
 * JSON between brackets: `items[]["größe"]` reads "items[].größe" here. A name with a dot, a quote or a control character stands
 * between single quotes, "items[].'a.b'", and such a character as the escape it is stored as.
 */
const pathWords = (path: string): string =>
  path.replace(/\["((?:[^"\\]|\\.)*)"\]/g, (_, name: string, at: number) => {
    const shown = BARE_NAME.test(name) ? name : `'${name.replaceAll('\\"', '"')}'`;
    return at === 0 || path[at - 1] === " " ? shown : `.${shown}`;
  });
/** A part of a contract within a sentence: "response 200", "the request body". */
const partWords = (part: string): string => (/^response \S/.test(part) ? part : `the ${part || "contract"}`);
/** A parameter of the path goes by its place, "$1" (contractShape.ts): what it is called there is no part of a call. */
const inPath = (part: string, path: string): string | null => {
  const at = part === "request path" ? /^\$(\d+)$/.exec(path) : null;
  return at && `parameter ${at[1]} of the path`;
};
/** A field where it is: `"items[].id" in response 200`. */
const fieldWords = (part: string, path: string): string => inPath(part, path) ?? (path === "" ? partWords(part) : `"${pathWords(path)}" in ${partWords(part)}`);
const typeWords = (type: string | undefined): string => (type ?? "?").replaceAll("|", " or ");

/** An answer of an OpenAPI file as a part: its status, and the content type of its body when that is not application/json (contractShape.ts). */
const ANSWER = /^(response \S+)(?: \((.*)\))?$/;
/**
 * A whole part that is not there any more. A mark keeps the fields of the bodies, so of an answer dp cannot tell whether it is gone, has
 * no body now or has one of another type: the words are true of each.
 */
function goneWords(part: string): string {
  const answer = ANSWER.exec(part);
  return answer ? `${answer[1]} is gone, or has no ${answer[2] ?? "application/json"} body any more` : `there is no ${part || "contract"} any more`;
}

/** One change that breaks a consumer: `"total" is gone from response 200`. */
export function contractChangeWords({ kind, part, path, before, after }: ContractChange): string {
  if (kind === "removed-operation") return "the operation is gone";
  if (kind === "removed-field") return path === "" ? goneWords(part) : `"${pathWords(path)}" is gone from ${partWords(part)}`;
  if (kind === "type-changed") return `${fieldWords(part, path)} was ${typeWords(before)} and is ${typeWords(after)} now`;
  return before === undefined && path !== "" ? `${fieldWords(part, path)} is new and required` : `${fieldWords(part, path)} is required now`;
}

/** The changes in one sentence without its full stop, the first ten of them. Only those are put into words: there can be thousands, for thousands of consumers. */
export const contractChangesText = (changes: readonly ContractChange[], most = SHOWN): string =>
  [...changes.slice(0, most).map(contractChangeWords), ...(changes.length > most ? [`and ${changes.length - most} more`] : [])].join("; ");

/** Fields that are new, gone or of another type (`fieldsApart` in src/core/contractFields.ts), as sentences; "" when there are none. */
export function fieldsApartText({ added, gone, changed }: { added: readonly string[]; gone: readonly string[]; changed: readonly string[] }): string {
  // A sample has one part, so its name says nothing. A whole answer has no path, and what is new or gone of it can be its body alone.
  const name = (field: string): string =>
    pathWords(field)
      .replace(/^sample /, "")
      .replace(/^(?=response \S.* $)/, "the body of ")
      .replace(/^request path \$(\d+)$/, "parameter $1 of the path")
      .trim() || "the whole";
  const say = (what: string, list: readonly string[]): string[] => (list.length ? [`${what}: ${firstOf(list.map(name))}.`] : []);
  return [...say("New", added), ...say("Gone", gone), ...say("Of another type", changed)].join(" ");
}

/** Said beside "Consumers to tell" when dp stopped before the end. */
export const CONSUMERS_CUT = "dp stopped before it had compared every contract, so there can be more consumers to tell.";

/** What a contract that refers to another file leaves open. */
export const REFERS_ELSEWHERE = "It refers to another file, which dp does not follow, so a change there is not seen.";
