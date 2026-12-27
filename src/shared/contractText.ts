/**
 * A contract of a relationship in words (Wave 13), for the page, `dp diff`, `dp contracts` and the labels of changes. Pure: free of Node
 * and DOM imports. What dp stores of a contract is in src/core/contractData.ts.
 */

import { CONTRACT_KINDS, type ContractRef } from "./types.js";

/** What of a contract, or of a mark, the words need. */
type Named = Pick<ContractRef, "kind" | "file" | "pointer"> & { direction?: string };

/** One part of a JSON pointer as it reads: "~1api~1orders" is "/api/orders". */
export const pointerPart = (part: string): string => part.replace(/~1/g, "/").replace(/~0/g, "~");

/** The operation that a pointer into an OpenAPI file leads to, "POST /api/orders" for "/paths/~1api~1orders/post"; null for any other pointer. */
export function operationWords(pointer: string | undefined): string | null {
  const parts = (pointer ?? "").split("/");
  if (parts.length !== 4 || parts[0] !== "" || parts[1] !== "paths" || !/^[a-z]+$/i.test(parts[3]!)) return null;
  return `${parts[3]!.toUpperCase()} ${pointerPart(parts[2]!)}`;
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
