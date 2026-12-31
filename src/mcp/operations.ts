/**
 * What an agent is told of the `operations` of `propose_draft` (Wave 36, PRO-12): every operation with its fields, as a JSON Schema. A model gets
 * nothing else about them, so this is their manual.
 *
 * It only tells. dp's own reader decides (`parseBatch`, core/batch.ts), because it says which operation is wrong, what is allowed there and that
 * nothing was changed. That is why no operation says here that it takes no other field: an AI app that checks a list by this schema would stop it
 * with a worse sentence.
 *
 * The names of the fields are those of the reader's own types, so a field that is missing here, or that the reader does not have, does not compile.
 * tests/unit/mcp-propose.test.ts sends what this says through the reader.
 */

import { BATCH_MAX, type AddElement, type AddRelationship, type BatchOp, type ChangeObject, type DataEntry, type ElementFields, type RelationshipFields, type RemoveObject } from "../core/batch.js";
import { ARCH_TYPES, CONNECTOR_KINDS } from "../core/modelEdits.js";
import { CONTRACT_DIRECTIONS, CONTRACT_KINDS, DATA_KINDS, type Condition, type ContractRef, type KeyCodeEntry } from "../shared/types.js";

/** The part of JSON Schema that is used here. */
export interface Schema {
  type?: string | readonly string[];
  description?: string;
  enum?: readonly string[];
  items?: Schema;
  properties?: Readonly<Record<string, Schema>>;
  required?: readonly string[];
  additionalProperties?: Schema;
  anyOf?: readonly Schema[];
  minItems?: number;
  maxItems?: number;
}
/** Every field of `T`, and no other. */
type Fields<T> = { readonly [K in keyof T]-?: Schema };

const text = (description?: string): Schema => ({ type: "string", ...(description === undefined ? {} : { description }) });
const oneOf = (words: readonly string[], description?: string): Schema => ({ ...text(description), enum: words });
const listOf = (items: Schema, description: string): Schema => ({ type: "array", description, items });
const object = <T extends object>(properties: Fields<T>, required: readonly (keyof T & string)[], description?: string): Schema => ({
  type: "object",
  ...(description === undefined ? {} : { description }),
  properties,
  required,
});
const ids = (list: readonly [string, string][]): string[] => list.map(([id]) => id);

const ELEMENT: Fields<ElementFields> = {
  name: text("Its name. No part beside it has the same."),
  description: text("What it is for."),
  technology: listOf(text(), 'Of a container or a component, such as ["TypeScript", "Hono"].'),
  external: { type: "boolean", description: "Of a person or a system: true when it is not part of what this project builds." },
  archType: oneOf(ids(ARCH_TYPES), "The symbol it is drawn with."),
  owner: text("The team or person who looks after it."),
  notes: text("What else is good to know. It goes after the notes that are there."),
  tags: { type: "object", description: 'A value for a tag group of this project, such as {"Risk": "High"}; null takes the tag off.', additionalProperties: { type: ["string", "null"] } },
  codePaths: listOf(text(), "Its files and folders, from the code folder."),
  keyCode: listOf(
    object<KeyCodeEntry>({ path: text(), name: text("A class or function in the file."), line: { type: "integer" }, note: text() }, ["path"]),
    "The few files, or names in them, to look at first. They lie in its `codePaths`.",
  ),
  data: listOf(
    object<DataEntry>({ name: text(), kind: oneOf(DATA_KINDS), description: text() }, ["name", "kind"]),
    "Not of a person: the tables, topics and other data it holds. They go after those that are there.",
  ),
};

const RELATIONSHIP: Fields<RelationshipFields> = {
  description: text("One line that reads from `from` to `to`, such as `Sends payment requests to`."),
  technology: listOf(text(), 'Such as ["HTTPS", "JSON"].'),
  kind: oneOf(ids(CONNECTOR_KINDS)),
  notes: text("What else is good to know. It goes after the notes that are there."),
  endpoints: listOf(text(), "The HTTP calls it stands for, such as `GET /accounts/:id`."),
  dataAccess: listOf(
    object<{ asset: string; ops: string }>({ asset: text("The name of an entry of `data` at the other end."), ops: text("One or more letters, such as `RU`.") }, ["asset", "ops"]),
    "What is done with data at the other end: C creates it, R reads it, U changes it, D deletes it.",
  ),
  condition: object<Condition>({ flag: text(), value: text(), text: text() }, [], "When it is used only sometimes: a feature flag, with its value if it has one, or words (`text`)."),
  contract: listOf(
    object<ContractRef>(
      {
        kind: oneOf(CONTRACT_KINDS, "`sample` is example data."),
        file: text("From the code folder. Only a `sample` can be without one."),
        pointer: text("The place in the file, such as `/paths/~1accounts/get`. Not of a `sample`."),
        direction: oneOf(CONTRACT_DIRECTIONS, "What it describes. A `jsonschema` needs it."),
      },
      ["kind"],
    ),
    "The files that say what goes over it.",
  ),
  codePaths: listOf(text(), "The files that make the call, from the code folder."),
  codeFrom: text("The one file in the `codePaths` of `from` where it starts."),
  codeTo: text("The one file in the `codePaths` of `to` where it arrives."),
};

/** A field of `set`: only what type it has, because the operation that adds has the rest. */
const bare = ({ type, items }: Schema): Schema => ({ type, ...(items ? { items: { type: items.type } } : {}) });

const REF = text("A name of your own for it, such as `$ledger`, for later operations of this list.");
const op = (name: BatchOp["op"]): Schema => oneOf([name]);

const OPERATION: { readonly [K in BatchOp["op"]]: Schema } = {
  add_element: object<AddElement>(
    {
      op: op("add_element"),
      kind: oneOf(["person", "softwareSystem", "container", "component"] satisfies AddElement["kind"][], "A container is a program or a data store of a system, a component is a part of a container."),
      parent: text("The system of a container, or the container of a component: an ID or a `$` name. The other two have none."),
      ref: REF,
      ...ELEMENT,
    },
    ["op", "kind", "name"],
  ),
  add_relationship: object<AddRelationship>(
    { op: op("add_relationship"), from: text("Who uses, calls or sends: an ID or a `$` name."), to: text("Who is used, called or sent to: an ID or a `$` name."), ref: REF, ...RELATIONSHIP },
    ["op", "from", "to"],
  ),
  change: object<ChangeObject>(
    {
      op: op("change"),
      id: text("Of a part or a relationship."),
      set: {
        type: "object",
        description:
          "The fields to change, as the operation that adds one has them, but not the `kind` or `parent` of a part, nor `from` or `to`. A value takes the place of the whole old one, so send a list with all that is to be in it; an empty text or list clears. But `notes` and `data` only add, and of `tags` only the groups that you name change.",
        properties: Object.fromEntries(Object.entries({ ...ELEMENT, ...RELATIONSHIP }).map(([name, field]) => [name, bare(field)])),
      },
    },
    ["op", "id", "set"],
  ),
  remove: object<RemoveObject>(
    { op: op("remove"), id: text("Of a part or a relationship. What is in a part goes too, and so do its relationships. A flow loses the steps over them, and this tool cannot put steps back.") },
    ["op", "id"],
  ),
};

/** The field `operations`. */
export const OPERATIONS: Schema = {
  type: "array",
  description:
    "The changes, made in this order: all of them, or none when one is wrong. An ID is one that dP shows. What an earlier operation of the list adds has no ID yet: give it a `ref`, and use that in its place.",
  minItems: 1,
  maxItems: BATCH_MAX,
  items: { anyOf: Object.values(OPERATION) },
};
