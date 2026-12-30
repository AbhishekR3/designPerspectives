/**
 * Model index and edit operations on a Structurizr workspace.
 *
 * All edits made through the UI go through these functions, so the rules live in one place:
 * - IDs are readable slugs (e.g. "api-application"). Structurizr only requires IDs to be unique
 *   (structurizr-core SequentialIntegerIdGeneratorStrategy: "any non-numeric IDs are ignored").
 *   New elements get the slug of their name, new relationships `<source>--<destination>` (numbered
 *   when taken). `createElement` and `createRelationship` also take an explicit `id` (the importer,
 *   COD-02): it must match EXPLICIT_ID, be its own slug (a relationship's: slugs joined by "--") and
 *   be free among elements and relationships (`isCleanId`).
 * - Names must be unique among people + software systems, among containers of one system, and
 *   among components of one container (structurizr-core Model.hydrate).
 * - Relationship descriptions must be unique per source/destination pair.
 * - Technology is a list of tags, stored in Structurizr's `technology` field as "A, B, C".
 * - IDs do not change on rename, except on request (`reslug`) for an element whose ID is still the
 *   slug of its old name: the first rename right after creation (`reslugElement`).
 * - Containers and components can move to another parent of the right kind (`moveElement`); they
 *   keep their ID, children and relationships.
 *
 * designPerspectives data stored on elements (and relationships) as Structurizr properties:
 *   dp.owner         owner (free text)                          elements
 *   dp.links         extra links, JSON [{"label","url"}]        elements
 *   dp.tag.<Group>   value in a tag group, e.g. dp.tag.Risk=High elements
 *   dp.archType      symbol/type (database, queue, ...)          elements
 *   dp.notes         free-form notes                             elements, relationships
 *   dp.details       JSON [{"title","columns","rows"}] tables    elements (connection info, columns, ...)
 *   dp.tradeoffs     JSON [{"kind","text"}]                      elements
 *   dp.usage         JSON [{"users","frequency","volume"}]       elements
 *   dp.sensitive     JSON [{"item","level"}]                     elements, relationships
 *   dp.characteristics JSON [{"name","rating","target","driving","note","by","date"}]   elements; one row per characteristic: current
 *                    stars ("rating") and needed stars ("target"), both 1 to 5 in steps of 0.25, and why ("note"). The server sets
 *                    "by" and "date" (a day) when the stars of the row change, never a request; a copy of the element does not
 *                    carry them, and no diff, prompt or table shows them (MOD-14). Keys dp does not know are kept
 *   dp.cost          JSON [{"item","monthly","note"}]            elements; monthly cost line items
 *   dp.code.paths    JSON ["path/relative/to/code/root", ...]    elements, relationships
 *   dp.code.key      JSON [{"path","name"?,"line"?,"note"?}]       elements; key code: main files and named things in them (at most KEY_CODE_MAX)
 *   dp.code.from     a path in the SOURCE element's code paths: where the call leaves it    relationships (C4 code
 *   dp.code.to       a path in the DESTINATION element's code paths: where it arrives       diagrams draw the line to it)
 *   dp.kind          connector kind (data-pipeline, ...)         relationships
 *   dp.stages        JSON [{"id","name","technologies",...,"example","format"}]  relationships;
 *                    a stage's example is the data leaving that stage
 *   dp.example       sample of the data on the relationship      relationships (text, at most SAMPLE_MAX characters, as a
 *                    stage's sample and a flow step's: src/shared/samples.ts, `cleanSample`)
 *   dp.format        what that data is (JSON, CSV row, ...)       relationships
 *   dp.endpoints     JSON [{"method","path"}]                  relationships; HTTP calls it carries
 *   dp.condition     JSON {"flag","value","text"}                 relationships; when the line is used: a feature flag and its
 *                    value, a flag, or words ("10% of users"). Only the parts set, in that order, each one line: flag and value
 *                    at most 60, text at most 200 characters; a value needs a flag (`cleanCondition`, `conditionOf`; the words
 *                    shown and the chip on a line: src/shared/conditions.ts)
 *   dp.contract      JSON [{"kind","file","pointer","direction"}]   relationships; the files that say what travels along it, at most
 *                    CONTRACTS_MAX, each once: an OpenAPI file, a JSON Schema or a sample (contractData.ts has the rules). A row of a
 *                    kind dp does not know (a newer dp's), one it cannot read, and the fields it does not know are kept (`cleanContracts`)
 *   dp.contract.seen JSON [{"kind","file","pointer","direction","line","hash","fields","cut","by","date"}]   the consumer's
 *                    relationship; what an operation, message or schema was when a person marked it as checked. Never set by
 *                    updateRelationship; the server sets by and date. "line", the ID of another relationship, follows its new ID
 *   dp.run.url       address it runs at (http/https, no path)     elements; where an intercept point of the testing mode
 *                    forwards to. Read from the older dp.ui.url when absent; a write removes the older key
 *   dp.otel.service  service.name in trace files                  elements; when it differs from the ID and name
 *   dp.catalog       ID of the shared catalog element this copies   elements (hub, HUB-06); its name, description
 *                    and technology come from the catalog and are refused here
 *   dp.data          JSON [{"name","kind","description","owner","sensitive"}]  elements; tables, topics, buckets
 *   dp.data.access   JSON [{"asset","mode","ops"}]                 relationships; data of the element at either end that the
 *                    relationship uses: "ops" letters in the order C R U D; "mode" "write" if any of C, U, D, else "read" (an older
 *                    dp reads only "mode"). A row with no "ops" is an old one, kept as it is ("write" reads as C, U, D): `accessOf`, `cleanAccess`
 *   dp.ui.url        the older key for dp.run.url                 elements; read only, removed on the next write
 *   dp.attachments   JSON [{"hash","name","type","size","by","at"} | {"local","name","by","at"}]   elements, relationships;
 *                    files attached to it, in the order attached: a stored file (architecture/attachments/<hash>.<ext>,
 *                    attachments.ts) or a file on the reader's computer (its path only: opened on request, or read
 *                    once for BMO when picked, only where dp runs on that computer, Wave 16b). Changed only by
 *                    `setAttachments` (never by updateElement / updateRelationship); the server sets type, size, by, at
 *   dp.acks          JSON [{"finding","reason","by","date"}]     elements, relationships, views and the workspace itself;
 *                    findings about it that someone acknowledged, in the order given ("finding": the finding's ID, made and
 *                    checked by ackData.ts). Changed only by acknowledgements.ts; the server sets by and date. A copy of the
 *                    object does not carry them, and `reslugElement` keeps their IDs in step with the object's
 *
 * and on views:
 *   dp.level         C4 level of a view dp keeps (C1 to C4)        views (diagrams.ts LEVEL_PROPERTY)
 *   dp.flow          "true" on the dynamic views that are flows   views (flows.ts FLOW_PROPERTY)
 *   dp.stepData      JSON {"<order>": {"example","format"}}       views; a flow's step samples (flows.ts STEP_DATA_PROPERTY)
 *   dp.variant       a variant label ("A", "B", "control")       views; a flow that is one variant of a group: one line, at
 *                    most 40 characters, used once in its group (case ignored). Set with dp.variantOf or not at all
 *   dp.variantOf     the name of the flow's variant group         views; shown as the group's heading (a name, not a flow key),
 *                    one line, at most 80 characters (flows.ts `updateFlow`, `makeVariant`, `variantProblems`)
 *   dp.stickies      JSON [{"id","text","x","y","on"}]            views; sticky notes on a diagram or flow (stickyData.ts),
 *                    positions in CANVAS units (not Structurizr units); with "on" (an element or relationship
 *                    shown there) x, y is the offset from that object. Edited by stickies.ts; freed, never
 *                    deleted, when their object leaves the diagram
 *   dp.attachments   the list above, on a diagram's or flow's view: files attached to the diagram itself (connector
 *                    and code diagrams have no view, so they hold none). An unreadable value is reported by validate.ts
 *                    and never written over, as dp.stickies
 *
 * `withoutProperties` removes chosen keys (and, with `urls`, the Structurizr `url` of elements and relationships) from every element, relationship and view and from the workspace itself: the `--without` choices of a
 * static export (src/export/options.ts maps each name to its keys), run on the export's own copy of the model.
 *
 * DP_PROPERTY_KEYS below lists the same keys: keep the two in step (tests/unit/surface.test.ts checks that
 * every "dp." string in src/ is in the list).
 */

import path from "node:path";
import { BUILT_IN_DOTS, closedInModel, hiddenInModel } from "./dotPaths.js";
import { attachmentNameProblem, cleanAttacher, inlineJson, isObj, lineBreaksAsSpaces, localPathProblem, ONE_LINE_BAD, round2, str, trimEndSlashes, type Obj } from "./util.js";
import { ACKS_KEY, retargetAcks } from "./ackData.js";
import {
  CONTRACT_KEY,
  CONTRACT_SEEN_KEY,
  contractKey,
  contractProblem,
  contractRows,
  isContractKind,
  marksReadable,
  readContract,
  renameMarkLines,
  storedContracts,
  writeContracts,
} from "./contractData.js";
import { anchorOn, freeStickies, readStickies, STICKIES_KEY, stickyProblems, writeStickies } from "./stickyData.js";
import { followTagGroup } from "./rulesData.js";
import { readPins, setPins, STYLE_KEYS, type Sidecar } from "./designPerspectivesFile.js";
import { tagsFor, VIEW_LISTS, type Element, type Kind, type Relationship, type Workspace } from "./workspace.js";
import {
  ATTACHMENT_HASH_RE,
  ATTACHMENT_TYPES,
  ATTACHMENTS_PER_OBJECT,
  CONTRACTS_MAX,
  DATA_ACCESS_LETTERS,
  DATA_ACCESS_MAX,
  DATA_KINDS,
  DATA_NAME_MAX,
  KEY_CODE_MAX,
  TAG_DESCRIPTION_MAX,
  type AttachmentChange,
  type AttachmentRef,
  type AttachmentType,
  type CommentTarget,
  type Condition,
  type DataAccess,
  type DataAsset,
  type DataKind,
  type NoteTarget,
} from "../shared/types.js";
import type {
  CharacteristicDef,
  CostItem,
  Decision,
  DetailTable,
  ElementSummary,
  Endpoint,
  Enums,
  KeyCodeEntry,
  Rating,
  Relationship as RelationshipSummary,
  SensitiveItem,
  Stage,
  Style,
  Tradeoff,
  Usage,
} from "../shared/types.js";
import { nameTypeProblem } from "../shared/attachmentNames.js";
import { CATEGORY_MAX, impactHalves, LIST_MAX, MEASURE_MAX, NAME_MAX, nameFinder, overlayCharacteristic, renamedImpacts, withoutPerson } from "../shared/characteristics.js";
import { CONDITION_FLAG_MAX, CONDITION_TEXT_MAX, CONDITION_VALUE_MAX } from "../shared/conditions.js";
import { SAMPLE_MAX, sampleTooLong } from "../shared/samples.js";
import { trimNewlines, trimSample, trimTrailingNewlines } from "../shared/text.js";
import { NOTE_ADD_MAX } from "../shared/talkWords.js";

export const OWNER_KEY = "dp.owner";
export const LINKS_KEY = "dp.links";
/** Files attached to an element, a relationship or a diagram's view (Wave 16a): see `setAttachments`. */
export const ATTACHMENTS_KEY = "dp.attachments";
export const TAG_PREFIX = "dp.tag.";
export const ARCH_KEY = "dp.archType";
export const NOTES_KEY = "dp.notes";
export const TRADEOFFS_KEY = "dp.tradeoffs";
export const USAGE_KEY = "dp.usage";
export const SENSITIVE_KEY = "dp.sensitive";
export const CODE_KEY = "dp.code.paths";
/** Key code (Wave 5a, COD-15): an element's main files and the named things in them, `[{path, name?, line?, note?}]`. */
export const KEY_CODE_KEY = "dp.code.key";
/** The file in the source element's code where a relationship leaves it, and the file in the destination's where it arrives. */
export const CODE_FROM_KEY = "dp.code.from";
export const CODE_TO_KEY = "dp.code.to";
export const KIND_KEY = "dp.kind";
export const STAGES_KEY = "dp.stages";
export const EXAMPLE_KEY = "dp.example";
export const FORMAT_KEY = "dp.format";

export const ENDPOINTS_KEY = "dp.endpoints";
export const RUN_URL_KEY = "dp.run.url";
/** The older key for the same address (the live UI address); read when RUN_URL_KEY is absent. */
export const UI_URL_KEY = "dp.ui.url";
export const OTEL_SERVICE_KEY = "dp.otel.service";
export const CATALOG_KEY = "dp.catalog";
export const DATA_KEY = "dp.data";
export const ACCESS_KEY = "dp.data.access";
/** When a relationship is used (Wave 4): see `cleanCondition` and `conditionOf`. */
export const CONDITION_KEY = "dp.condition";
/**
 * Every `dp.*` property key dp reads or writes, sorted; "dp.tag.*" stands for the keys that start with TAG_PREFIX.
 * The same list as the header comment of this file; part of the public surface (scripts/surface.ts).
 */
export const DP_PROPERTY_KEYS: readonly string[] = [
  "dp.acks",
  "dp.archType",
  "dp.attachments",
  "dp.catalog",
  "dp.characteristics",
  "dp.code.from",
  "dp.code.key",
  "dp.code.paths",
  "dp.code.to",
  "dp.condition",
  "dp.contract",
  "dp.contract.seen",
  "dp.cost",
  "dp.data",
  "dp.data.access",
  "dp.details",
  "dp.endpoints",
  "dp.example",
  "dp.flow",
  "dp.format",
  "dp.kind",
  "dp.level",
  "dp.links",
  "dp.notes",
  "dp.otel.service",
  "dp.owner",
  "dp.run.url",
  "dp.sensitive",
  "dp.stages",
  "dp.stepData",
  "dp.stickies",
  "dp.tag.*",
  "dp.tradeoffs",
  "dp.ui.url",
  "dp.usage",
  "dp.variant",
  "dp.variantOf",
];

/** A key of dp's own properties: the namespace, not one key. */
export const DP_KEY = /^dp\./;
const HTTP_METHODS = new Set(["*", "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

/** Endpoints from objects ({method, path}) or lines ("GET /api/accounts/:id", "/health" = any method). */
export function cleanEndpoints(items: unknown): Endpoint[] {
  const rows = Array.isArray(items) ? items : typeof items === "string" ? items.split("\n") : [];
  const out: Endpoint[] = [];
  const seen = new Set<string>();
  for (const x of rows) {
    let method: string;
    let p: string;
    if (typeof x === "string") {
      const parts = x.trim().split(/\s+/);
      if (!parts[0]) continue;
      [method, p] = parts.length > 1 ? [parts[0], parts.slice(1).join("")] : ["*", parts[0]];
    } else if (isObj(x)) {
      method = str(x.method).trim() || "*";
      p = str(x.path).trim();
    } else continue;
    method = method.toUpperCase();
    if (!HTTP_METHODS.has(method)) throw new ModelError(`"${method}" is not an HTTP method. Use GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS or *.`);
    if (!/^(\/|https?:\/\/)/.test(p)) throw new ModelError(`Endpoint "${p}" must start with "/" (a path) or "http://" / "https://" (a full URL).`);
    if (p.length > 500) throw new ModelError("An endpoint is at most 500 characters.");
    const key = `${method} ${p}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ method, path: p });
  }
  return out;
}

/** The address something runs at: http or https, a host and a port only (a local or test address; it is committed with the model). */
export function cleanRunUrl(value: unknown): string {
  const text = str(value).trim();
  if (!text) return "";
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new ModelError(`"${text}" is not a URL. Use the address it runs at, e.g. http://localhost:3000/.`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new ModelError("The address must start with http:// or https://.");
  if (u.username || u.password) throw new ModelError("The address must not contain a user name or password.");
  if (u.pathname !== "/" || u.search || u.hash) throw new ModelError("The address is a host and a port only, e.g. http://localhost:3000/. Paths belong in the API endpoints of a relationship.");
  return u.href;
}

/** The address an element runs at (`dp.run.url`, or the older `dp.ui.url`), or "". */
export function runUrlOf(el: HasProps | undefined | null): string {
  const props = el?.properties ?? {};
  return props[RUN_URL_KEY] ?? props[UI_URL_KEY] ?? "";
}

/** The samples one holder stores (a relationship's own, its stages', a flow's steps'), counted: the multiset `cleanSample` uses up. */
export type StoredSamples = Map<string, number>;

/**
 * A holder's stored samples as `cleanSample` takes them: each cleaned with `trim`, as an edit cleans what it is sent, and
 * counted as often as it is stored. Only those over SAMPLE_MAX are kept: a shorter text is never refused.
 */
export function storedSamples(values: Iterable<unknown>, trim: (s: string) => string = trimSample): StoredSamples {
  const out: StoredSamples = new Map();
  for (const v of values) {
    if (typeof v !== "string") continue;
    const text = trim(v);
    if (text.length > SAMPLE_MAX) out.set(text, (out.get(text) ?? 0) + 1);
  }
  return out;
}

/**
 * A sample on a relationship, a stage or a flow step (RUN-01): cleaned with `trim` (`trimSample`; a flow step's with
 * `trimNewlines`), then refused with `sampleTooLong` when longer than SAMPLE_MAX; never cut. Only a new or changed sample is
 * refused: a text equal to one the holder already stores is kept as it is, however long (`dp check` warns about it).
 * `stored` holds the holder's stored samples (`storedSamples`, cleaned with the same `trim`) and each long text kept uses one
 * up. The caller passes one `stored` for the whole edit of a holder, so a stored text may come back as many times as it is
 * stored and no more: a long stage sample cannot be copied into a new stage. The cleaning is linear, so a long text costs one
 * pass before it is refused.
 */
export function cleanSample(raw: unknown, what: string, stored: StoredSamples, trim: (s: string) => string = trimSample): string {
  const text = trim(str(raw));
  if (text.length <= SAMPLE_MAX) return text;
  const left = stored.get(text) ?? 0;
  if (!left) throw new ModelError(sampleTooLong(what, text.length));
  if (left === 1) stored.delete(text);
  else stored.set(text, left - 1);
  return text;
}
export const DETAILS_KEY = "dp.details";
export const CHARS_KEY = "dp.characteristics";
export const COST_KEY = "dp.cost";

export const ARCH_TYPES: [string, string][] = [
  ["box", "Box (generic)"],
  ["service", "Service / application"],
  ["web", "Web UI"],
  ["mobile", "Mobile app"],
  ["database", "Database"],
  ["cache", "Cache"],
  ["queue", "Queue / stream"],
  ["pipeline", "Pipeline / job"],
  ["storage", "Object / file storage"],
  ["cloud", "Cloud service"],
  ["document", "Document / file"],
];
export const SENSITIVITY = ["public", "internal", "confidential", "restricted"];
export const FREQUENCIES = ["rarely", "monthly", "weekly", "daily", "hourly", "continuous"];
export const TRADEOFF_KINDS = ["benefit", "cost", "risk"];
export const CONNECTOR_KINDS: [string, string][] = [
  ["sync-api", "Synchronous API (REST / RPC)"],
  ["async-message", "Message / event"],
  ["stream", "Streaming"],
  ["data-pipeline", "Data pipeline (ETL / ELT)"],
  ["batch", "Batch job"],
  ["db-connection", "Database connection"],
  ["file-transfer", "File transfer"],
  ["cloud-service", "Cloud service call"],
  ["other", "Other"],
];
export const ENUMS: Enums = {
  archTypes: ARCH_TYPES.map(([id, label]) => ({ id, label })),
  sensitivity: SENSITIVITY,
  frequencies: FREQUENCIES,
  tradeoffKinds: TRADEOFF_KINDS,
  connectorKinds: CONNECTOR_KINDS.map(([id, label]) => ({ id, label })),
};

export const SUGGESTED_TECH = [
  "Python",
  "Java",
  "Kotlin",
  "TypeScript",
  "JavaScript",
  "Go",
  "Rust",
  "C#",
  ".NET",
  "Ruby",
  "PHP",
  "SQL",
  "React",
  "Angular",
  "Vue",
  "Spring Boot",
  "Spring MVC",
  "FastAPI",
  "Django",
  "Flask",
  "Node.js",
  "Express",
  "PostgreSQL",
  "MySQL",
  "Oracle",
  "SQL Server",
  "MongoDB",
  "DynamoDB",
  "Redis",
  "Elasticsearch",
  "Snowflake",
  "Kafka",
  "RabbitMQ",
  "SQS",
  "SNS",
  "Kinesis",
  "Pub/Sub",
  "Airflow",
  "Spark",
  "dbt",
  "Flink",
  "HTTPS",
  "REST",
  "JSON",
  "gRPC",
  "GraphQL",
  "WebSocket",
  "SQL/TCP",
  "AMQP",
  "SFTP",
  "SMTP",
  "AWS Lambda",
  "AWS S3",
  "AWS Glue",
  "Azure Functions",
  "GCP Cloud Run",
  "Docker",
  "Kubernetes",
  "Terraform",
];

/** An edit that would break the model's rules. Shown to the user as-is. */
export class ModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelError";
  }
}

// --------------------------------------------------------------------------- index

export class Index {
  readonly elements = new Map<string, Element>();
  readonly kind = new Map<string, Kind>();
  readonly parent = new Map<string, string | null>();
  readonly children = new Map<string, string[]>();
  readonly relationships = new Map<string, Relationship>();
  readonly relOwner = new Map<string, string>();

  constructor(readonly ws: Workspace) {}

  add(el: Element, kind: Kind, parent: string | null): void {
    if (this.elements.has(el.id)) throw new ModelError(`Two elements share the ID "${el.id}".`);
    this.elements.set(el.id, el);
    this.kind.set(el.id, kind);
    this.parent.set(el.id, parent);
    if (!this.children.has(el.id)) this.children.set(el.id, []);
    if (parent) this.children.get(parent)!.push(el.id);
    for (const r of el.relationships) this.addRel(r, el.id);
  }

  addRel(r: Relationship, owner: string): void {
    if (this.relationships.has(r.id)) throw new ModelError(`Two relationships share the ID "${r.id}".`);
    this.relationships.set(r.id, r);
    this.relOwner.set(r.id, owner);
  }

  /** Whether an element or a relationship has this ID. */
  has(id: string): boolean {
    return this.elements.has(id) || this.relationships.has(id);
  }

  el(id: string): Element {
    const e = this.elements.get(id);
    if (!e) throw new ModelError(`No element with ID "${id}".`);
    return e;
  }

  rel(id: string): Relationship {
    const r = this.relationships.get(id);
    if (!r) throw new ModelError(`No relationship with ID "${id}".`);
    return r;
  }

  kindOf(id: string): Kind {
    return this.kind.get(id)!;
  }

  parentOf(id: string): string | null {
    return this.parent.get(id) ?? null;
  }

  childrenOf(id: string): string[] {
    return this.children.get(id) ?? [];
  }

  top(id: string): string {
    let cur = id;
    while (this.parent.get(cur)) cur = this.parent.get(cur)!;
    return cur;
  }

  /** The element itself, then its parent, grandparent, ... */
  ancestors(id: string): string[] {
    const out = [id];
    while (this.parent.get(out[out.length - 1]!)) out.push(this.parent.get(out[out.length - 1]!)!);
    return out;
  }

  descendants(id: string): string[] {
    const out: string[] = [];
    const stack = [...this.childrenOf(id)];
    while (stack.length) {
      const e = stack.pop()!;
      out.push(e);
      stack.push(...this.childrenOf(e));
    }
    return out;
  }

  isExternal(id: string): boolean {
    return this.elements.get(this.top(id))?.location === "External";
  }
}

/**
 * The whole model by ID: a pass over all of it. `createElement`, `updateElement`, `createRelationship`, `updateRelationship` and
 * `appendNote` make one each, or take the one of a caller that runs many of them in one edit (`runBatch`). It has to be of the model as
 * it is at that moment: the two that create add to it what they made, and after a removal or a new ID a new one is needed.
 */
export function buildIndex(ws: Workspace): Index {
  const idx = new Index(ws);
  for (const p of ws.model.people) idx.add(p, "person", null);
  for (const s of ws.model.softwareSystems) {
    idx.add(s, "softwareSystem", null);
    for (const c of s.containers ?? []) {
      idx.add(c, "container", s.id);
      for (const k of c.components ?? []) idx.add(k, "component", c.id);
    }
  }
  return idx;
}

// --------------------------------------------------------------------------- helpers

export function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "element";
}

/** An explicit ID given to `createElement` / `createRelationship` (the same shape as a draft ID). */
export const EXPLICIT_ID = /^[a-z0-9][a-z0-9-]{0,80}$/;

/** Whether `id` is a clean explicit ID: its own slug, or for a relationship (`pair`) slugs joined by
 *  "--", the form `createRelationship` makes (`api--database`). */
export function isCleanId(id: string, pair = false): boolean {
  if (!EXPLICIT_ID.test(id)) return false;
  return (pair ? id.split("--") : [id]).every((part) => slugify(part) === part);
}

/** Refuse an explicit ID that is not clean or is already used by an element or relationship. */
function checkExplicitId(idx: Index, id: string, pair = false): string {
  if (!isCleanId(id, pair)) {
    const how = pair ? 'slugs joined by "--", e.g. "web-app--api"' : 'e.g. "payment-service"';
    throw new ModelError(`"${id}" is not a usable ID: use lower-case letters, digits and single dashes (at most 81 characters), ${how}.`);
  }
  if (idx.elements.has(id) || idx.relationships.has(id)) throw new ModelError(`The ID "${id}" is already used by another element or relationship.`);
  return id;
}

export function unique(base: string, taken: { has(id: string): boolean }, sep = "-"): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}${sep}${n}`)) n++;
  return `${base}${sep}${n}`;
}

/** Names that a new/renamed element of this kind must not reuse. */
export function siblingNames(idx: Index, kind: Kind, parentId: string | null, exclude?: string): Set<string> {
  const ids = kind === "person" || kind === "softwareSystem" ? [...idx.ws.model.people.map((p) => p.id), ...idx.ws.model.softwareSystems.map((s) => s.id)] : [...idx.childrenOf(parentId ?? "")];
  return new Set(ids.filter((i) => i !== exclude).map((i) => idx.elements.get(i)!.name));
}

type HasProps = { properties?: Record<string, string> | null };

export function getProps(el: HasProps): Record<string, string> {
  return { ...(el.properties ?? {}) };
}

export function setProp(el: HasProps, key: string, value: string | null | undefined): void {
  const props = getProps(el);
  if (value === null || value === undefined || value === "") delete props[key];
  else props[key] = value;
  el.properties = Object.keys(props).length ? props : null;
}

export function getJson<T = Obj>(el: HasProps | undefined | null, key: string): T[] {
  if (!el) return [];
  const raw = getProps(el)[key];
  if (!raw) return [];
  try {
    const data = JSON.parse(raw);
    return Array.isArray(data) ? (data as T[]) : [];
  } catch {
    return [];
  }
}

/** Whether a stored list cannot be read: `getJson` takes it for an empty one, so what it was to say is not known. */
export function isUnreadList(o: HasProps | undefined | null, key: string): boolean {
  const raw = o?.properties?.[key];
  if (!raw) return false;
  try {
    return !Array.isArray(JSON.parse(raw));
  } catch {
    return true;
  }
}

/** An element's or relationship's stored code paths (`dp.code.paths`) that are text: a hand-edited entry of another kind is left out, so no reader fails on it. */
export const storedCodePaths = (o: HasProps | undefined | null): string[] => getJson<unknown>(o, CODE_KEY).filter((p): p is string => typeof p === "string");

export function setJson(el: HasProps, key: string, value: unknown[] | null): void {
  setProp(el, key, value && value.length ? inlineJson(value) : null);
}

export function elementTags(el: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(getProps(el))) if (k.startsWith(TAG_PREFIX)) out[k.slice(TAG_PREFIX.length)] = v;
  return out;
}

export function elementLinks(el: Element): { label: string; url: string }[] {
  return getJson(el, LINKS_KEY)
    .filter(isObj)
    .map((x) => ({ label: str(x.label), url: str(x.url) }));
}

export function splitTech(value: unknown): string[] {
  const items = Array.isArray(value) ? value : str(value).split(",");
  return [...new Set(items.map((t) => str(t).trim()).filter(Boolean))];
}

export function joinTech(value: unknown): string | null {
  return splitTech(value).join(", ") || null;
}

const asRows = (items: unknown): Obj[] => {
  if (items === null || items === undefined) return [];
  if (!Array.isArray(items)) throw new ModelError("Expected a list.");
  return items.map((x) => {
    if (!isObj(x)) throw new ModelError("Every row must be an object.");
    return x;
  });
};
const s = (v: unknown) => str(v).trim();
const blank = (v: unknown) => v === null || v === undefined || v === "";

// ---- cleaning of structured fields (throw ModelError with a readable message)

export function cleanTradeoffs(items: unknown): Tradeoff[] {
  const out: Tradeoff[] = [];
  for (const x of asRows(items)) {
    const text = s(x.text);
    if (!text) continue;
    const kind = x.kind ?? "benefit";
    if (!TRADEOFF_KINDS.includes(kind as string)) throw new ModelError(`Unknown tradeoff kind "${str(kind)}".`);
    out.push({ kind: kind as Tradeoff["kind"], text });
  }
  return out;
}

/** Free tables of extra information, e.g. connection details or a database's columns. */
export function cleanDetails(items: unknown): DetailTable[] {
  const out: DetailTable[] = [];
  for (const x of asRows(items)) {
    const title = s(x.title);
    const columns = (Array.isArray(x.columns) ? x.columns : []).map((c) => s(c));
    if (!title && !columns.length) continue;
    if (!columns.length || columns.some((c) => !c)) throw new ModelError(`Details table "${title}" needs a name for every column.`);
    const rows: string[][] = [];
    for (const r of Array.isArray(x.rows) ? x.rows : []) {
      const cells = (Array.isArray(r) ? r : []).slice(0, columns.length).map((c) => str(c));
      while (cells.length < columns.length) cells.push("");
      if (cells.some((c) => c.trim())) rows.push(cells);
    }
    out.push({ title: title || "Details", columns, rows });
  }
  return out;
}

export function cleanUsage(items: unknown): Usage[] {
  const out: Usage[] = [];
  for (const x of asRows(items)) {
    const users = s(x.users);
    if (!users) continue;
    const freq = x.frequency ?? "daily";
    if (!FREQUENCIES.includes(freq as string)) throw new ModelError(`Unknown usage frequency "${str(freq)}".`);
    const row: Usage = { users, frequency: freq as string };
    const volume = s(x.volume);
    if (volume) row.volume = volume;
    out.push(row);
  }
  return out;
}

function toInt(v: unknown): number | null {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === "string" && /^\s*[+-]?\d+\s*$/.test(v)) return parseInt(v, 10);
  return null;
}

/** A rating: a number (or numeric string) from 1 to 5 in steps of 0.25; anything else is null, never rounded. */
export function toRating(v: unknown): number | null {
  let n: number;
  if (typeof v === "number") n = v;
  else if (typeof v === "string" && /^\s*\d+(\.\d+)?\s*$/.test(v)) n = Number(v);
  else return null;
  return Number.isFinite(n) && n >= 1 && n <= 5 && Number.isInteger(n * 4) ? n : null;
}

/** Whether a stored entry is a rating row at all; its values are not looked at. */
export const isRatingRow = (x: unknown): x is Rating => isObj(x) && typeof x.name === "string";

/**
 * An element's stored rating rows that are rows: a hand-edited entry with no name is left out, so no reader fails on it. The
 * values of a row are as the file has them: whether they are stars is for `isStars` (shared/characteristics.ts) and validate.ts.
 */
export const storedRatings = (el: HasProps | undefined | null): Rating[] => getJson<unknown>(el, CHARS_KEY).filter(isRatingRow);

/** Who changes the stars of a row, and the day (YYYY-MM-DD). The server's own: a request never sets it. */
export interface RatingStamp {
  by: string;
  date: string;
}

/** The part of a row that a person sets. */
const RATING_FIELDS = ["rating", "target", "driving", "note"] as const;
type RatingChange = Partial<Record<(typeof RATING_FIELDS)[number], unknown>>;

/** What a stored value of stars means: null for none, a number typed as text is that number, and an odd value is only itself. */
const starsOf = (v: unknown): unknown => (blank(v) ? null : (toRating(v) ?? v));

/** Whether two rows have the same current and needed stars, whatever else they say. */
export const sameStars = (a: Partial<Rating> | undefined, b: Partial<Rating> | undefined): boolean => starsOf(a?.rating) === starsOf(b?.rating) && starsOf(a?.target) === starsOf(b?.target);

/** The row with who set its stars and when as `who` has it, its keys in the order dp writes them; keys dp does not know come last. */
export function ratingBy(row: Rating, who: Pick<Rating, "by" | "date">): Rating {
  const { name, rating, target, driving, note, by: _by, date: _date, ...more } = row;
  const starred = !blank(rating) || !blank(target);
  return {
    name,
    ...(blank(rating) ? {} : { rating }),
    ...(blank(target) ? {} : { target }),
    ...(driving ? { driving: true } : {}),
    ...(note ? { note } : {}),
    // Without stars there is nothing that somebody set.
    ...(starred && who.by !== undefined ? { by: who.by } : {}),
    ...(starred && who.date !== undefined ? { date: who.date } : {}),
    ...more,
  };
}

/** Stars as a request sends them, or undefined for none. A stored number that comes back as it is passes, so an odd one does not block a change of something else. */
function sentStars(v: unknown, stored: unknown, what: string): number | undefined {
  if (blank(v)) return undefined;
  const n = toRating(v);
  if (n !== null) return n;
  if (typeof v === "number" && v === stored) return v;
  throw new ModelError(`${what} must be from 1 to 5 in steps of 0.25.`);
}

/**
 * One row after a change, or null when nothing of it is left. Only the keys `change` has are read: one that is there and empty
 * clears. A row that says the same afterwards is the stored one itself, so its text in the file does not change. Who and when
 * follow the stars alone: from `stamp` when they changed (gone without one: a script, the importer), else as stored.
 */
function ratingRow(name: string, stored: Rating | undefined, change: RatingChange, stamp: RatingStamp | undefined): Rating | null {
  const next: Rating = { ...stored, name };
  if ("rating" in change) next.rating = sentStars(change.rating, stored?.rating, `Rating for ${name}`);
  if ("target" in change) next.target = sentStars(change.target, stored?.target, `Needed stars for ${name}`);
  if ("driving" in change && !change.driving !== !stored?.driving) next.driving = !!change.driving;
  if ("note" in change && s(change.note) !== s(stored?.note)) next.note = s(change.note);
  if (blank(next.rating) && blank(next.target) && !next.driving && !s(next.note)) return null;
  const same = (key: "rating" | "target"): boolean => next[key] === stored?.[key] || (blank(next[key]) && blank(stored?.[key]));
  if (stored && same("rating") && same("target") && next.driving === stored.driving && next.note === stored.note) return stored;
  return ratingBy(next, sameStars(next, stored) ? next : (stamp ?? {}));
}

/** The first row of each name: the one every reader of the rows takes. */
export function firstRows(rows: readonly Rating[]): Map<string, Rating> {
  const out = new Map<string, Rating>();
  for (const r of rows) if (!out.has(r.name)) out.set(r.name, r);
  return out;
}

const notListed = (name: string): ModelError => new ModelError(`"${name}" is not in the list of characteristics.`);

/**
 * The rating rows of an element from the whole list (`characteristics` of an element patch): current and needed stars from 1
 * (weak) to 5 (strong) in steps of 0.25, one row per characteristic. `stored`: the rows as they are now. Who set a row, when, and
 * the keys dp does not know are taken from there, never from the list sent; so is a row that did not change. Of two rows with
 * one name the first counts, as it does for every reader.
 */
export function cleanCharacteristics(items: unknown, allowed: ReadonlySet<string>, stored: readonly Rating[] = [], stamp?: RatingStamp): Rating[] {
  const was = firstRows(stored);
  const seen = new Set<string>();
  const out: Rating[] = [];
  for (const x of asRows(items)) {
    const name = s(x.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    if (!allowed.has(name)) throw notListed(name);
    const row = ratingRow(name, was.get(name), { rating: x.rating, target: x.target, driving: x.driving, note: x.note }, stamp);
    if (row) out.push(row);
  }
  return out;
}

/**
 * Change one rating row (`characteristic` of an element patch, a `RatingPatch`): a key left out stays and null clears it; a row
 * with nothing left goes. Every other entry stays as stored, also one that dp cannot read, so two people at two rows do not undo
 * each other's work. A name that is not in the list can only be cleared.
 */
function changeCharacteristic(el: Element, sent: unknown, allowed: ReadonlySet<string>, stamp?: RatingStamp): void {
  if (!isObj(sent)) throw new ModelError('"characteristic" must be an object: the name of a characteristic and what changes.');
  const name = typeof sent.name === "string" ? sent.name.trim() : "";
  if (!name) throw new ModelError('"characteristic" needs the name of a characteristic.');
  const change: RatingChange = {};
  for (const key of RATING_FIELDS) if (sent[key] !== undefined) change[key] = sent[key];
  const raw = getProps(el)[CHARS_KEY];
  const rows = getJson<unknown>(el, CHARS_KEY);
  if (raw && !rows.length && raw.replace(/\s/g, "") !== "[]")
    throw new ModelError(`The ratings of "${el.name}" (${CHARS_KEY}) cannot be read, so dp will not write over them. Fix them in the model file first.`);
  const at = rows.findIndex((r) => isRatingRow(r) && r.name === name);
  const found = rows[at];
  const stored = isRatingRow(found) ? found : undefined;
  if (!allowed.has(name) && !(stored && Object.values(change).every((v) => !v || !s(v)))) throw notListed(name);
  const row = ratingRow(name, stored, change, stamp);
  if (row === (stored ?? null)) return;
  if (!stored) rows.push(row);
  else rows.splice(at, 1, ...(row ? [row] : []));
  setJson(el, CHARS_KEY, rows);
}

/** Take who set the stars, and when, off the rating rows of an element that is a copy: nobody has rated the copy. */
function dropRaters(el: HasProps): void {
  const rows = getJson<unknown>(el, CHARS_KEY);
  if (!rows.some((r) => isRatingRow(r) && ("by" in r || "date" in r))) return;
  const next = rows.flatMap((r) => (isRatingRow(r) ? withoutPerson([r]) : [r]));
  setJson(el, CHARS_KEY, next);
}

/** `dropRaters` for every element of a model that is a copy (a project started from another one). */
export function withoutRaters(ws: Workspace): void {
  // Without an index: a model where two objects share an ID is copied as it is.
  const visit = (el: Element): void => {
    dropRaters(el);
    for (const inside of [...(el.containers ?? []), ...(el.components ?? [])]) visit(inside);
  };
  for (const el of [...ws.model.people, ...ws.model.softwareSystems]) visit(el);
}

function toFloat(v: unknown): number | null {
  if (blank(v)) return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Monthly cost line items. Amounts are in the workspace currency (sidecar `cost.currency`). */
export function cleanCost(items: unknown): CostItem[] {
  const out: CostItem[] = [];
  for (const x of asRows(items)) {
    const item = s(x.item);
    if (!item && blank(x.monthly)) continue;
    if (!item) throw new ModelError("Every cost line needs a name.");
    const monthly = toFloat(x.monthly);
    if (monthly === null) throw new ModelError(`Cost of "${item}" must be a number.`);
    if (monthly < 0) throw new ModelError(`Cost of "${item}" cannot be negative.`);
    const row: CostItem = { item, monthly: round2(monthly) };
    const note = s(x.note);
    if (note) row.note = note;
    out.push(row);
  }
  return out;
}

export function costTotal(el: HasProps): number {
  return round2(getJson<CostItem>(el, COST_KEY).reduce((a, x) => a + (Number(x.monthly) || 0), 0));
}

/** Own monthly cost plus the cost of everything inside the element. */
export function costRollup(idx: Index, elementId: string): number {
  const ids = [elementId, ...idx.descendants(elementId)];
  return round2(ids.reduce((a, i) => a + (idx.elements.has(i) ? costTotal(idx.elements.get(i)!) : 0), 0));
}

export function cleanSensitive(items: unknown): SensitiveItem[] {
  const out: SensitiveItem[] = [];
  for (const x of asRows(items)) {
    const item = s(x.item);
    if (!item) continue;
    const level = x.level ?? "confidential";
    if (!SENSITIVITY.includes(level as string)) throw new ModelError(`Unknown sensitivity level "${str(level)}".`);
    out.push({ item, level: level as string });
  }
  return out;
}

/** posixpath.normpath: collapse "." and "..", drop a trailing slash. */
export function normpath(p: string): string {
  if (p === "") return ".";
  let n = path.posix.normalize(p);
  if (n.length > 1 && n.endsWith("/")) n = n.slice(0, -1);
  return n;
}

/**
 * A clean list of code paths. A hidden path (a segment starting with ".") is refused unless dp's built-in
 * list covers it (`.github/workflows`, `.env.example`; dotPaths.ts, SEC-02): it would map nothing. What a
 * project adds on one computer does not count here, so a model means the same everywhere. `existing`: the
 * object's current paths; a hidden one already there (from an older model) may stay, so other edits still work.
 */
export function cleanPaths(paths: unknown, existing: readonly string[] = []): string[] {
  const out: string[] = [];
  if (paths !== null && paths !== undefined && !Array.isArray(paths)) throw new ModelError("Code paths must be a list.");
  for (const p0 of (paths as unknown[]) ?? []) {
    const p = str(p0).trim().replace(/\\/g, "/");
    if (!p) continue;
    const norm = normpath(p);
    if (norm.startsWith("/") || norm === ".." || norm.startsWith("../") || /^[A-Za-z]:/.test(norm)) {
      throw new ModelError(`Code paths must be inside the code folder: "${p}".`);
    }
    if (closedInModel(norm) && !existing.some((x) => normpath(String(x).replace(/\\/g, "/")) === norm)) throw new ModelError(hiddenInModel(p));
    if (!out.includes(norm)) out.push(norm);
  }
  return out;
}

const KEY_CODE_FIELDS = ["path", "name", "line", "note"];
const KEY_CODE_NAME_MAX = 120;
const KEY_CODE_NOTE_MAX = 200;
/** Identifier characters in parts joined by ".", "::" or "#" (Class.method, Class::method, file#name). */
const KEY_CODE_NAME_RE = /^[\p{L}\p{N}_$]+(?:(?:\.|::|#)[\p{L}\p{N}_$]+)*$/u;

/** Whether `name` is a key code name: identifier characters in parts joined by ".", "::" or "#", at most 120 characters (the rule `cleanKeyCode` applies; BMO's proposals use it too). */
export const isKeyCodeName = (name: string): boolean => name.length <= KEY_CODE_NAME_MAX && KEY_CODE_NAME_RE.test(name);

/**
 * An element's stored key code (`dp.code.key`), read so that a hand-edited file or a pushed branch cannot break a reader
 * or hold it up: an entry with no text path is left out, nothing past the first KEY_CODE_MAX entries is read, and from an
 * entry a name that is not a key code name (`isKeyCodeName`), a note that is not text and a line that is not a whole number
 * from 1 are dropped. These are the bounds `cleanKeyCode` keeps on a write, so a check reads each file at most KEY_CODE_MAX
 * times. Fields come in a fixed order (path, name, line, note). Every reader of the stored key code goes through it: the
 * element summary, the checks (`keyCodeEntriesOf`), BMO and the stored rows of `cleanKeyCode`.
 */
export function storedKeyCode(el: HasProps | undefined | null): KeyCodeEntry[] {
  const out: KeyCodeEntry[] = [];
  for (const x of getJson<unknown>(el, KEY_CODE_KEY)) {
    if (out.length >= KEY_CODE_MAX) break;
    if (!isObj(x) || typeof x.path !== "string") continue;
    const row: KeyCodeEntry = { path: x.path };
    if (typeof x.name === "string" && isKeyCodeName(x.name)) row.name = x.name;
    if (typeof x.line === "number" && Number.isInteger(x.line) && x.line >= 1) row.line = x.line;
    if (typeof x.note === "string" && x.note !== "") row.note = x.note;
    out.push(row);
  }
  return out;
}

/**
 * An element's key code (`dp.code.key`, COD-15), cleaned: a list of at most KEY_CODE_MAX entries, each a safe relative
 * path (hidden only where dp's built-in list covers it, as for `cleanPaths`; inside one of the element's `codePaths` when it
 * has any), an optional name, an optional line (a whole
 * number from 1) and an optional note. No file is read: code changes under the model, so existence is a check's job.
 * `existing`: the stored rows; one of them kept as it was (same path and name) passes even if the paths changed since
 * (the check reports it as outside the paths), as `cleanPaths` keeps a stored hidden path.
 */
export function cleanKeyCode(value: unknown, existing: readonly KeyCodeEntry[], codePaths: readonly string[]): KeyCodeEntry[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) throw new ModelError("Key code must be a list.");
  if (value.length > KEY_CODE_MAX) throw new ModelError(`An element holds at most ${KEY_CODE_MAX} key code entries.`);
  const out: KeyCodeEntry[] = [];
  const seen = new Set<string>();
  for (const x of value) {
    if (!isObj(x)) throw new ModelError("Every key code entry must be an object with a path.");
    const unknown = Object.keys(x).find((k) => !KEY_CODE_FIELDS.includes(k));
    if (unknown !== undefined) throw new ModelError(`A key code entry has no field "${unknown}". Use path, name, line and note.`);
    if (typeof x.path !== "string") throw new ModelError("Every key code entry needs a path.");
    const given = x.path.trim();
    const rel = normpath(given.replace(/\\/g, "/"));
    if (given === "" || rel === ".") throw new ModelError("Every key code entry needs a path to a file.");
    if (rel.startsWith("/") || rel === ".." || rel.startsWith("../") || /^[A-Za-z]:/.test(rel)) throw new ModelError(`Key code paths must be inside the code folder: "${given}".`);
    // A line break would make fake lines in dp check's output, and a terminal acts on other control characters.
    if (ONE_LINE_BAD.test(rel)) throw new ModelError("A key code path cannot hold a line break, another control character or a character that changes the direction of text.");
    let name: string | undefined;
    if (x.name !== undefined && x.name !== null && typeof x.name !== "string") throw new ModelError("A key code name must be text.");
    // A name of only spaces is no name, as an empty one is: the entry is the file.
    if (typeof x.name === "string" && x.name.trim() !== "") {
      name = x.name.trim();
      if (name.length > KEY_CODE_NAME_MAX) throw new ModelError(`A key code name is at most ${KEY_CODE_NAME_MAX} characters.`);
      if (!KEY_CODE_NAME_RE.test(name)) throw new ModelError(`"${name}" is not a name dp can find in code: use letters, digits, _ and $, joined by ".", "::" or "#".`);
    }
    const stored = existing.some((e) => e.path === rel && e.name === name);
    if (!stored) {
      if (!BUILT_IN_DOTS.file(rel)) throw new ModelError(hiddenInModel(given));
      if (codePaths.length && !pathsCover(codePaths, rel)) {
        throw new ModelError(`"${rel}" is not inside this element's code paths. Add its folder to the code paths first.`);
      }
    }
    const row: KeyCodeEntry = { path: rel };
    if (name) row.name = name;
    if (x.line !== undefined && x.line !== null) {
      if (typeof x.line !== "number" || !Number.isInteger(x.line) || x.line < 1) throw new ModelError("A key code line is a whole number from 1.");
      row.line = x.line;
    }
    const note = typeof x.note === "string" ? x.note.trim() : "";
    if (x.note !== undefined && x.note !== null && typeof x.note !== "string") throw new ModelError("A key code note must be text.");
    if (ONE_LINE_BAD.test(note)) throw new ModelError("A key code note is one line: it cannot hold a line break, another control character or a character that changes the direction of text.");
    if (note) {
      // Cut to the cap without leaving half of a character outside the BMP (a high surrogate at the end).
      const cut = note.length > KEY_CODE_NOTE_MAX && /[\uD800-\uDBFF]/.test(note[KEY_CODE_NOTE_MAX - 1]!) ? KEY_CODE_NOTE_MAX - 1 : KEY_CODE_NOTE_MAX;
      row.note = note.slice(0, cut);
    }
    const id = `${rel}\u0000${name ?? ""}`;
    if (seen.has(id)) throw new ModelError(`"${rel}${name ? ` ${name}` : ""}" is listed twice in the key code.`);
    seen.add(id);
    out.push(row);
  }
  return out;
}

export function maxSensitivity(items: SensitiveItem[]): string | null {
  let best: string | null = null;
  for (const x of items) {
    if (SENSITIVITY.includes(x.level) && (best === null || SENSITIVITY.indexOf(x.level) > SENSITIVITY.indexOf(best))) best = x.level;
  }
  return best;
}

/**
 * The stages of a relationship as sent, cleaned. `stored`: the samples of the stages the relationship stores
 * (`storedSamples`), so a stage list sent back with an older long sample keeps it (`cleanSample`); none for new stages.
 */
export function cleanStages(items: unknown, idx: Index, stored: StoredSamples = new Map()): Stage[] {
  const out: Stage[] = [];
  const taken = new Set<string>();
  const archIds = new Set(ARCH_TYPES.map(([a]) => a));
  for (const x of asRows(items)) {
    const name = s(x.name);
    if (!name) throw new ModelError("Every stage needs a name.");
    let sid = s(x.id) || slugify(name);
    sid = unique(sid, taken);
    taken.add(sid);
    const elem = str(x.elementId) || null;
    if (elem && !idx.elements.has(elem)) throw new ModelError(`Stage "${name}" links to an element that does not exist.`);
    const stage: Stage = { id: sid, name };
    const techs = splitTech("technologies" in x ? x.technologies : x.technology);
    if (techs.length) stage.technologies = techs;
    const desc = s(x.description);
    if (desc) stage.description = desc;
    if (elem) stage.elementId = elem;
    const arch = str(x.archType);
    if (arch) {
      if (!archIds.has(arch)) throw new ModelError(`Unknown type "${arch}".`);
      stage.archType = arch;
    }
    const example = cleanSample(x.example, `stage "${name}"`, stored);
    if (example) stage.example = example;
    const format = s(x.format);
    if (format) stage.format = format;
    out.push(stage);
  }
  return out;
}

// ---- attachments (Wave 16a)

/** Who attaches and when (set by the server, never taken from a request), and what the store holds. */
export interface AttachOptions {
  /** The signed-in person, else git's user name, else "Anonymous" (for a comment: its author). Written as util.ts
   *  `cleanAttacher` gives it, so every entry the server writes passes the read check (`refProblem`). */
  by: string;
  /** ISO 8601. */
  at: string;
  /** A stored file's type and size by its hash; null when the store does not hold it. */
  lookup: (hash: string) => { type: AttachmentType; size: number } | null;
}

/** The cap of one holder and how the refusal names it ("An object", "A decision", "A comment"). `decision`: the entries go
 *  into a decision's `## Attachments` section, whose lines cannot hold a local path with ") — " in it (decisions.ts). */
export interface AttachLimits {
  max: number;
  what: string;
  decision?: boolean;
}

/** The limits of an element, a relationship, a diagram or a flow. */
export const OBJECT_ATTACH_LIMITS: AttachLimits = { max: ATTACHMENTS_PER_OBJECT, what: "An object" };

const STORED_KEYS = ["hash", "name", "type", "size", "by", "at"];
const LOCAL_KEYS = ["local", "name", "by", "at"];
/** Times as dp writes them (toISOString), or a date, or a time with an offset: no space and no comma (decisions.ts). */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
/** Longest "by" an entry may hold when it is read (the server writes at most ATTACHER_MAX, util.ts `cleanAttacher`). */
const BY_MAX = 200;
/** The separator after a local path in a decision's Attachments line (decisions.ts). */
const DECISION_LOCAL_END = ") — ";

/** The key an entry is matched by: a stored file's hash, or "local:" and the path. */
export const refKey = (r: AttachmentRef): string => ("hash" in r ? r.hash : `local:${r.local}`);
/** What a request's `remove` names an entry by: a stored file's hash, or the path. */
const removeKey = (r: AttachmentRef): string => ("hash" in r ? r.hash : r.local);

/** Why `v` is not a usable attachment entry (a sentence about "Attachment `n`"), or null. */
function refProblem(v: unknown, n: number): string | null {
  const it = `Attachment ${n}`;
  if (!isObj(v)) return `${it} is not an object.`;
  const stored = "hash" in v;
  if (stored === "local" in v)
    return stored ? `${it} has both a stored file (hash) and a file on this computer (local).` : `${it} has neither a stored file (hash) nor a file on this computer (local).`;
  if (stored) {
    if (typeof v.hash !== "string" || !ATTACHMENT_HASH_RE.test(v.hash)) return `${it} has no usable hash (64 lower-case hex digits).`;
    if (!(ATTACHMENT_TYPES as readonly unknown[]).includes(v.type)) return `${it} has no usable type (one of ${ATTACHMENT_TYPES.join(", ")}).`;
    if (typeof v.size !== "number" || !Number.isSafeInteger(v.size) || v.size < 0) return `${it} has no usable size (a whole number of bytes).`;
  } else {
    if (typeof v.local !== "string") return `${it} has no usable path.`;
    const why = localPathProblem(v.local, `attachment ${n}`);
    if (why) return why;
  }
  if (typeof v.name !== "string") return `${it} has no name.`;
  const bad = attachmentNameProblem(v.name.trim());
  if (bad) return `${it}: ${bad}`;
  if (typeof v.by !== "string" || !v.by.trim() || v.by.length > BY_MAX || CONTROL.test(v.by)) return `${it} does not say who attached it ("by": a name of 1 to ${BY_MAX} characters on one line).`;
  if (typeof v.at !== "string" || !ISO_TIME.test(v.at) || Number.isNaN(Date.parse(v.at))) return `${it} does not say when it was attached ("at": an ISO 8601 time).`;
  return null;
}

/** One usable entry, or null. A copy with every field it has: a field dp does not know rides along (`storedRefData` writes
 *  it back after the known ones; `publicRef` leaves it out). */
export function attachmentEntry(v: unknown): AttachmentRef | null {
  return refProblem(v, 0) === null ? ({ ...(v as Obj) } as unknown as AttachmentRef) : null;
}

/**
 * The attachments of a stored value (the text of `dp.attachments`, or a list already parsed), in stored order. Tolerant,
 * like `readStickies`: unreadable JSON gives [], entries that are not usable and repeats of a file are left out.
 */
export function cleanAttachmentRefs(v: unknown): AttachmentRef[] {
  let data = v;
  if (typeof v === "string") {
    try {
      data = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(data)) return [];
  const out: AttachmentRef[] = [];
  const seen = new Set<string>();
  for (const x of data) {
    const e = attachmentEntry(x);
    if (!e || seen.has(refKey(e))) continue;
    seen.add(refKey(e));
    out.push(e);
  }
  return out;
}

/** What is wrong with a stored `dp.attachments` value, in plain sentences (none when it is fine). A value with problems is
 *  shown as far as it can be read, and never written over (`setAttachments` refuses to change it). */
export function attachmentProblems(raw: string | null | undefined): string[] {
  if (raw === undefined || raw === null) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [`Its attachments (${ATTACHMENTS_KEY}) cannot be read: the value is not JSON.`];
  }
  if (!Array.isArray(data)) return [`Its attachments (${ATTACHMENTS_KEY}) cannot be read: the value is not a list.`];
  const out: string[] = [];
  if (data.length > ATTACHMENTS_PER_OBJECT) out.push(`It has ${data.length} attachments; the limit is ${ATTACHMENTS_PER_OBJECT}.`);
  const seen = new Set<string>();
  data.forEach((v, i) => {
    const why = refProblem(v, i + 1);
    if (why) out.push(why);
    else {
      const k = refKey(v as AttachmentRef);
      if (seen.has(k)) out.push(`Attachment ${i + 1} is the same file as an earlier one.`);
      seen.add(k);
    }
  });
  return out;
}

/** An entry as the API sends it: the known fields only, in a fixed order. */
export function publicRef(e: AttachmentRef): AttachmentRef {
  return "hash" in e ? { hash: e.hash, name: e.name, type: e.type, size: e.size, by: e.by, at: e.at } : { local: e.local, name: e.name, by: e.by, at: e.at };
}

/** An entry as it is written: the known fields in a fixed order, then the fields dp does not know, as they were. */
export function storedRefData(e: AttachmentRef): Obj {
  const known = "hash" in e ? STORED_KEYS : LOCAL_KEYS;
  const o: Obj = { ...(publicRef(e) as unknown as Obj) };
  for (const [k, v] of Object.entries(e as unknown as Obj)) if (!known.includes(k) && v !== undefined) o[k] = v;
  return o;
}

/** The attachments of an element, a relationship or a view, as the API sends them. */
export function attachmentsOf(h: HasProps | null | undefined): AttachmentRef[] {
  return cleanAttachmentRefs(h?.properties?.[ATTACHMENTS_KEY]).map(publicRef);
}

/**
 * A request's `attachments` value: `{add?, remove?}` (AttachmentChange). `add` holds `{hash, name}` (a stored file) or
 * `{local, name?}` (a file on this computer); any other field (a `type`, `size`, `by` or `at` sent along) is ignored, as
 * the server sets those. `remove` holds hashes and local paths. A whole list of entries is refused.
 */
export function attachmentChange(v: unknown): AttachmentChange {
  const shape = '"attachments" must be {"add": [...], "remove": [...]}: the files to attach and the hashes or paths to take off.';
  if (!isObj(v)) throw new ModelError(shape);
  const extra = Object.keys(v).find((k) => k !== "add" && k !== "remove");
  if (extra !== undefined) throw new ModelError(`${shape} "${extra}" is not one of them.`);
  const listOf = (x: unknown, what: string): unknown[] => {
    if (x === undefined || x === null) return [];
    if (!Array.isArray(x)) throw new ModelError(`"attachments.${what}" must be a list.`);
    if (x.length > ATTACHMENTS_PER_OBJECT) throw new ModelError(`"attachments.${what}" can name at most ${ATTACHMENTS_PER_OBJECT} files at once.`);
    return x;
  };
  const out: AttachmentChange = {};
  const add = listOf(v.add, "add").map((x, i) => {
    const n = `File ${i + 1} to attach`;
    if (!isObj(x) || "hash" in x === "local" in x) throw new ModelError(`${n} must be {"hash", "name"} (a stored file) or {"local", "name"} (a file on this computer).`);
    if (x.name !== undefined && x.name !== null && typeof x.name !== "string") throw new ModelError(`The name of ${n.toLowerCase()} must be text.`);
    if ("hash" in x) {
      if (typeof x.hash !== "string" || !ATTACHMENT_HASH_RE.test(x.hash)) throw new ModelError(`${n} has no usable hash: send the 64 hex digits the upload answered with.`);
      if (typeof x.name !== "string") throw new ModelError(`${n} needs its file name ("name").`);
      return { hash: x.hash, name: x.name };
    }
    if (typeof x.local !== "string") throw new ModelError(`${n} needs the path of the file ("local").`);
    return typeof x.name === "string" ? { local: x.local, name: x.name } : { local: x.local };
  });
  const remove = listOf(v.remove, "remove").map((x, i) => {
    if (typeof x !== "string" || !x.trim()) throw new ModelError(`File ${i + 1} to take off must be a stored file's hash or a local path.`);
    return x.trim();
  });
  if (add.length) out.add = add;
  if (remove.length) out.remove = remove;
  return out;
}

/** True when the change attaches a stored file: that needs `attach` on top of the right to change the thing. */
export const addsStoredFile = (c: AttachmentChange): boolean => (c.add ?? []).some((a) => "hash" in a);

/** The last part of a path (the default name of a local reference). */
const lastPart = (p: string): string => p.split("/").filter(Boolean).pop() ?? p;

/**
 * A list of entries with `change` applied: first the entries `remove` names (by hash or local path) are taken off, then
 * the files of `add` are attached, each with the server's `by` (cleaned by util.ts `cleanAttacher`, whoever the caller is)
 * and `at`, and a stored file with the type and size the store gives (one the store does not hold is refused) under a name
 * that ends in one of that type's extensions, as at the upload (shared/attachmentNames.ts: a text file is never named as a
 * script or a shortcut). A file already attached is not attached twice: the entry there is kept. Refused when the list
 * would grow past `limits.max`.
 */
export function applyAttachmentChange(list: readonly AttachmentRef[], change: AttachmentChange, opts: AttachOptions, limits: AttachLimits = OBJECT_ATTACH_LIMITS): AttachmentRef[] {
  const by = cleanAttacher(opts.by);
  const gone = new Set((change.remove ?? []).map((x) => x.trim()));
  const next = list.filter((e) => !gone.has(removeKey(e)));
  const have = new Set(next.map(refKey));
  for (const a of change.add ?? []) {
    let e: AttachmentRef;
    if ("hash" in a) {
      const name = a.name.trim();
      const why = attachmentNameProblem(name);
      if (why) throw new ModelError(why);
      if (!ATTACHMENT_HASH_RE.test(a.hash)) throw new ModelError("A stored file is named by its hash: the 64 hex digits the upload answered with.");
      if (have.has(a.hash)) continue;
      const found = opts.lookup(a.hash);
      if (!found) throw new ModelError("That file is not stored in this project: upload it first.");
      const misfit = nameTypeProblem(name, found.type);
      if (misfit) throw new ModelError(misfit);
      e = { hash: a.hash, name, type: found.type, size: found.size, by, at: opts.at };
    } else {
      const local = a.local.trim();
      const why = localPathProblem(local, "a file on this computer");
      if (why) throw new ModelError(why);
      if (limits.decision && local.includes(DECISION_LOCAL_END))
        throw new ModelError(`A decision cannot attach a path that holds "${DECISION_LOCAL_END}": its line in the decision file would not read back.`);
      const name = (a.name ?? "").trim() || lastPart(local);
      const bad = attachmentNameProblem(name);
      if (bad) throw new ModelError(bad);
      if (have.has(`local:${local}`)) continue;
      e = { local, name, by, at: opts.at };
    }
    have.add(refKey(e));
    next.push(e);
  }
  if (next.length > limits.max && next.length > list.length) throw new ModelError(`${limits.what} can hold at most ${limits.max} attachments. Take one off first.`);
  return next;
}

/**
 * Change the files attached to an element, a relationship or a view (`dp.attachments`) as one edit, and return the list
 * after it (as the API sends it). An empty list removes the property. A stored value with problems (`attachmentProblems`)
 * is refused and never written over. The caller finds the holder (a diagram's view: targets.ts `holderOf`).
 */
export function setAttachments(holder: HasProps, change: AttachmentChange, opts: AttachOptions, limits: AttachLimits = OBJECT_ATTACH_LIMITS): AttachmentRef[] {
  const raw = holder.properties?.[ATTACHMENTS_KEY];
  const problems = attachmentProblems(raw);
  if (problems.length) throw new ModelError(`The attachments stored here cannot be used: ${problems[0]} Fix ${ATTACHMENTS_KEY} in workspace.json first.`);
  const next = applyAttachmentChange(cleanAttachmentRefs(raw), change, opts, limits);
  setProp(holder, ATTACHMENTS_KEY, next.length ? inlineJson(next.map(storedRefData)) : null);
  return next.map(publicRef);
}

// ---- summaries

/** Flat description of one element, as the UI uses it. */
export function elementSummary(idx: Index, elementId: string): ElementSummary {
  const el = idx.el(elementId);
  const props = getProps(el);
  const techs = splitTech(el.technology);
  const sensitive = getJson<SensitiveItem>(el, SENSITIVE_KEY);
  return {
    id: el.id,
    kind: idx.kindOf(el.id),
    name: el.name,
    description: str(el.description), // a file edited by hand can have a number there
    technology: techs.join(", "),
    technologies: techs,
    url: el.url || "",
    owner: props[OWNER_KEY] ?? "",
    links: elementLinks(el),
    tags: elementTags(el),
    archType: props[ARCH_KEY] ?? "",
    notes: props[NOTES_KEY] ?? "",
    details: getJson<DetailTable>(el, DETAILS_KEY),
    tradeoffs: getJson<Tradeoff>(el, TRADEOFFS_KEY),
    usage: getJson<Usage>(el, USAGE_KEY),
    sensitive,
    sensitivityLevel: maxSensitivity(sensitive),
    codePaths: storedCodePaths(el),
    keyCode: storedKeyCode(el),
    characteristics: storedRatings(el),
    cost: getJson<CostItem>(el, COST_KEY),
    costTotal: costTotal(el),
    costRollup: costRollup(idx, el.id),
    parentId: idx.parentOf(el.id),
    external: idx.isExternal(el.id),
    location: el.location ?? null,
    childCount: idx.childrenOf(el.id).length,
    runUrl: props[RUN_URL_KEY] ?? props[UI_URL_KEY] ?? "",
    otelService: props[OTEL_SERVICE_KEY] ?? "",
    catalogId: props[CATALOG_KEY] ?? "",
    data: getJson<DataAsset>(el, DATA_KEY),
    attachments: attachmentsOf(el),
  };
}

export function relationshipSummary(r: Relationship): RelationshipSummary {
  const techs = splitTech(r.technology);
  const sensitive = getJson<SensitiveItem>(r, SENSITIVE_KEY);
  const props = getProps(r);
  return {
    id: r.id,
    sourceId: r.sourceId,
    destinationId: r.destinationId,
    description: str(r.description),
    technology: techs.join(", "),
    technologies: techs,
    kind: props[KIND_KEY] ?? "",
    notes: props[NOTES_KEY] ?? "",
    sensitive,
    sensitivityLevel: maxSensitivity(sensitive),
    stages: getJson<Stage>(r, STAGES_KEY),
    ...(isUnreadList(r, STAGES_KEY) ? { stagesUnread: true as const } : {}),
    codePaths: storedCodePaths(r),
    codeFrom: props[CODE_FROM_KEY] ?? "",
    codeTo: props[CODE_TO_KEY] ?? "",
    example: props[EXAMPLE_KEY] ?? "",
    format: props[FORMAT_KEY] ?? "",
    endpoints: getJson<Endpoint>(r, ENDPOINTS_KEY),
    dataAccess: accessOf(r),
    condition: conditionOf(r),
    contracts: storedContracts(r),
    attachments: attachmentsOf(r),
  };
}

export function technologyCatalog(idx: Index): string[] {
  const seen = new Set<string>();
  for (const el of idx.elements.values()) for (const t of splitTech(el.technology)) seen.add(t);
  for (const r of idx.relationships.values()) {
    for (const t of splitTech(r.technology)) seen.add(t);
    for (const st of getJson<Stage | null>(r, STAGES_KEY)) for (const t of st?.technologies ?? []) seen.add(t); // a file edited by hand can have nothing in one place
  }
  for (const t of SUGGESTED_TECH) seen.add(t);
  return [...seen];
}

// --------------------------------------------------------------------------- elements

/** The kind of element that sits directly inside each kind (the level rules). */
export const CHILD_KIND: Partial<Record<Kind, Kind>> = { softwareSystem: "container", container: "component" };
const DEFAULT_NAMES: Record<Kind, string> = {
  person: "New person",
  softwareSystem: "New system",
  container: "New container",
  component: "New component",
};
const KINDS: Kind[] = ["person", "softwareSystem", "container", "component"];

export interface NewElement {
  kind: string;
  name?: string | null;
  parentId?: string | null;
  description?: string | null;
  technology?: unknown;
  external?: boolean;
  archType?: string | null;
  /** A taken name gets a number ("Database 2") instead of an error. */
  uniqueName?: boolean;
  /** Use this ID instead of the name's slug (see `isCleanId`); refused when taken. */
  id?: string | null;
}

export function createElement(ws: Workspace, spec: NewElement, idx = buildIndex(ws)): string {
  const kind = spec.kind as Kind;
  const parentId = spec.parentId || null;
  if (!KINDS.includes(kind)) throw new ModelError(`Unknown element type: ${spec.kind}`);
  if (kind === "person" || kind === "softwareSystem") {
    if (parentId) throw new ModelError("People and software systems have no parent.");
  } else {
    if (!parentId || !idx.elements.has(parentId)) throw new ModelError(`A ${kind} needs a parent.`);
    if (CHILD_KIND[idx.kindOf(parentId)] !== kind) {
      throw new ModelError(`A ${kind} must sit inside a ${kind === "container" ? "software system" : "container"}.`);
    }
  }
  const takenNames = siblingNames(idx, kind, parentId);
  let name = str(spec.name).trim();
  if (!name) name = unique(DEFAULT_NAMES[kind], takenNames, " ");
  else if (takenNames.has(name)) {
    if (!spec.uniqueName) throw new ModelError(`The name "${name}" is already used here.`);
    name = unique(name, takenNames, " ");
  }
  const newId = spec.id ? checkExplicitId(idx, spec.id) : unique(slugify(name), idx);
  const el: Element = {
    id: newId,
    name,
    description: spec.description || null,
    tags: tagsFor(kind),
    relationships: [],
  };
  if (kind === "person") {
    el.location = spec.external ? "External" : null;
    ws.model.people.push(el);
  } else if (kind === "softwareSystem") {
    el.location = spec.external ? "External" : null;
    el.containers = [];
    ws.model.softwareSystems.push(el);
  } else if (kind === "container") {
    el.technology = joinTech(spec.technology);
    el.components = [];
    const parent = idx.el(parentId!);
    (parent.containers ??= []).push(el);
  } else {
    el.technology = joinTech(spec.technology);
    const parent = idx.el(parentId!);
    (parent.components ??= []).push(el);
  }
  idx.add(el, kind, parentId);
  if (spec.archType) setArch(el, spec.archType);
  return newId;
}

/** Who a new element is connected to as it is created: `to` = a relationship from the new element
 *  to that one, `from` = a relationship from that one to the new element. */
export interface Connect {
  to?: string | null;
  from?: string | null;
  description?: string | null;
}

/** Create an element and, with `connect`, a relationship to or from an existing one, in one edit. */
export function createConnectedElement(ws: Workspace, spec: NewElement, connect: Connect = {}): { id: string; relationshipId: string | null } {
  if (connect.to && connect.from) throw new ModelError("Connect the new element to one element only (either to or from).");
  const other = connect.to || connect.from;
  if (other) buildIndex(ws).el(other);
  const id = createElement(ws, spec);
  if (!other) return { id, relationshipId: null };
  const [sourceId, destinationId] = connect.to ? [id, other] : [other, id];
  return { id, relationshipId: createRelationship(ws, { sourceId, destinationId, description: connect.description }) };
}

function setArch(el: Element, arch: unknown): void {
  const a = blank(arch) ? null : str(arch);
  if (a && !ARCH_TYPES.some(([id]) => id === a)) throw new ModelError(`Unknown type "${a}".`);
  setProp(el, ARCH_KEY, a === null || a === "box" ? null : a);
}

export interface UpdateOptions {
  /** Give the element a new ID from its new name if it still has the ID made from its old name
   *  (see `reslugElement`). Meant for the first rename right after creation. */
  reslug?: boolean;
  /** Who makes the change and on which day, for the rating rows whose stars it changes; without it they say neither. */
  stamp?: RatingStamp;
}

function codeOwner(ws: Workspace, ownerId: string): Element | Relationship {
  const idx = buildIndex(ws);
  const owner = idx.elements.get(ownerId) ?? idx.relationships.get(ownerId);
  if (!owner) throw new ModelError(`No element or relationship with ID "${ownerId}".`);
  return owner;
}

/** Is `rel` already one of the object's code paths, or inside one of its mapped folders? */
export function codePathCovered(ws: Workspace, ownerId: string, rel: string): boolean {
  return pathsCover(getJson<string>(codeOwner(ws, ownerId), CODE_KEY), rel);
}

/** Whether a code-folder path lies in one of `paths`: a file, a folder, or "." (the whole code folder, as `expandPaths` reads it). */
export function pathsCover(paths: readonly string[], rel: string): boolean {
  return paths.some((x) => x === "." || rel === x || rel.startsWith(x.replace(/\/$/, "") + "/"));
}

/** Add a code path to an element or relationship. */
export function addCodePath(ws: Workspace, ownerId: string, rel: string): void {
  const owner = codeOwner(ws, ownerId);
  const current = getJson<string>(owner, CODE_KEY);
  setJson(owner, CODE_KEY, cleanPaths([...current, rel], current));
}

/** Change an element's fields. Returns the element's ID: a new one if `opts.reslug` re-slugged it. */
export function updateElement(ws: Workspace, sidecar: Sidecar, elementId: string, patch: Obj, opts: UpdateOptions = {}, idx = buildIndex(ws)): string {
  const el = idx.el(elementId);
  const kind = idx.kindOf(elementId);
  const oldName = el.name;
  const linked = getProps(el)[CATALOG_KEY];
  if (linked) {
    // A linked copy's name, description and technology come from the shared catalog (HUB-06).
    const same = (k: string, now: string) => !(k in patch) || str(patch[k]).trim() === now;
    if (!same("name", el.name) || !same("description", el.description || "") || ("technology" in patch && joinTech(patch.technology) !== (el.technology ?? null))) {
      throw new ModelError(`"${el.name}" is a copy of the shared catalog element "${linked}": change its name, description and technology in the catalog, then update this copy from the catalog.`);
    }
  }

  if ("name" in patch) {
    const name = str(patch.name).trim();
    if (!name) throw new ModelError("Name cannot be empty.");
    if (siblingNames(idx, kind, idx.parentOf(elementId), elementId).has(name)) {
      throw new ModelError(`The name "${name}" is already used here.`);
    }
    el.name = name;
  }
  if ("description" in patch) el.description = str(patch.description) || null;
  if ("technology" in patch) {
    if (kind !== "container" && kind !== "component") throw new ModelError("Only containers and components have a technology.");
    el.technology = joinTech(patch.technology);
  }
  if ("url" in patch) el.url = str(patch.url) || null;
  if ("runUrl" in patch) {
    setProp(el, RUN_URL_KEY, cleanRunUrl(patch.runUrl) || null);
    setProp(el, UI_URL_KEY, null);
  }
  if ("otelService" in patch) setProp(el, OTEL_SERVICE_KEY, str(patch.otelService).trim().slice(0, 200) || null);
  if ("owner" in patch) setProp(el, OWNER_KEY, str(patch.owner).trim() || null);
  if ("links" in patch) {
    const links = asRows(patch.links)
      .filter((x) => s(x.url))
      .map((x) => ({ label: s(x.label), url: s(x.url) }));
    setJson(el, LINKS_KEY, links);
  }
  if ("external" in patch) {
    if (kind !== "person" && kind !== "softwareSystem") throw new ModelError("Only people and software systems can be marked external.");
    el.location = patch.external ? "External" : null;
  }
  if ("archType" in patch) setArch(el, patch.archType);
  if ("notes" in patch) setProp(el, NOTES_KEY, trimNewlines(str(patch.notes)) || null);
  if ("details" in patch) setJson(el, DETAILS_KEY, cleanDetails(patch.details));
  if ("tradeoffs" in patch) setJson(el, TRADEOFFS_KEY, cleanTradeoffs(patch.tradeoffs));
  if ("usage" in patch) setJson(el, USAGE_KEY, cleanUsage(patch.usage));
  if ("sensitive" in patch) setJson(el, SENSITIVE_KEY, cleanSensitive(patch.sensitive));
  if ("codePaths" in patch) setJson(el, CODE_KEY, cleanPaths(patch.codePaths, getJson<string>(el, CODE_KEY)));
  // after codePaths, so the new paths count
  if ("keyCode" in patch) setJson(el, KEY_CODE_KEY, cleanKeyCode(patch.keyCode, storedKeyCode(el), getJson<string>(el, CODE_KEY)));
  if ("characteristic" in patch || "characteristics" in patch) {
    if ("characteristic" in patch && "characteristics" in patch) throw new ModelError('Send "characteristic" (one row) or "characteristics" (the whole list), not both.');
    const allowed = new Set(sidecar.characteristics.map((c) => c.name));
    if ("characteristic" in patch) changeCharacteristic(el, patch.characteristic, allowed, opts.stamp);
    else setJson(el, CHARS_KEY, cleanCharacteristics(patch.characteristics, allowed, storedRatings(el), opts.stamp));
  }
  if ("cost" in patch) setJson(el, COST_KEY, cleanCost(patch.cost));
  if ("data" in patch) setJson(el, DATA_KEY, cleanData(patch.data));
  if ("tags" in patch) {
    const tags = isObj(patch.tags) ? patch.tags : {};
    for (const [group, value] of Object.entries(tags)) {
      const g = sidecar.tagGroups.find((x) => x.name === group);
      if (!g) throw new ModelError(`No tag group named "${group}".`);
      if (value !== null && value !== undefined && !g.values.some((v) => v.name === value)) {
        throw new ModelError(`"${str(value)}" is not a value of tag group "${group}".`);
      }
      setProp(el, TAG_PREFIX + group, value === null || value === undefined ? null : str(value));
    }
  }
  if (opts.reslug && el.name !== oldName && isAutoId(elementId, oldName)) return reslugElement(ws, sidecar, elementId, el.name);
  return elementId;
}

// --------------------------------------------------------------------------- re-slugging a new element

/** Whether `id` is the ID `createElement` makes from `name` (its slug, possibly numbered: "database-2"). */
export function isAutoId(id: string, name: string): boolean {
  return numberedFrom(id, slugify(name));
}

/** `id` is `base`, or `base` with a number added by `unique` ("base-2"). */
export function numberedFrom(id: string, base: string): boolean {
  return id === base || (id.startsWith(`${base}-`) && /^\d+$/.test(id.slice(base.length + 1)));
}

/** The keys of the diagrams about one element or one relationship: a prefix, then its ID. */
const KEY_PREFIXES: readonly string[] = ["context-", "containers-", "components-", "code-", "connector-"];

/** The key of a diagram once the element or relationship it is about has the new ID that `ids` gives it. */
export function diagramKeyNow(key: string, ids: ReadonlyMap<string, string>): string {
  for (const p of KEY_PREFIXES) {
    const now = key.startsWith(p) ? ids.get(key.slice(p.length)) : undefined;
    if (now !== undefined) return p + now;
  }
  return key;
}

/** Everything that a comment, an acknowledgement or a review can be about and that has a new name through `ids`, old and new: the objects and their diagrams. */
export const newTargets = (ids: ReadonlyMap<string, string>): [CommentTarget, CommentTarget][] =>
  [...ids].flatMap(([was, now]) => [
    ...(["element", "relationship"] as const).map((type): [CommentTarget, CommentTarget] => [
      { type, id: was },
      { type, id: now },
    ]),
    ...KEY_PREFIXES.map((p): [CommentTarget, CommentTarget] => [
      { type: "diagram", id: p + was },
      { type: "diagram", id: p + now },
    ]),
  ]);

/**
 * Give an element the ID made from `name` and rewrite every reference to the old one, so a box
 * created as "New system" and renamed right away does not keep the ID "new-system" for good
 * (`rewriteIds`). The IDs of relationships made from the old ID follow. When an old ID is still found
 * afterwards nothing is changed. Returns the element's ID.
 */
export function reslugElement(ws: Workspace, sidecar: Sidecar, oldId: string, name: string): string {
  const idx = buildIndex(ws);
  idx.el(oldId);
  const taken = new Set([...idx.elements.keys(), ...idx.relationships.keys()]);
  taken.delete(oldId);
  const newId = unique(slugify(name), taken);
  if (newId === oldId) return oldId;
  taken.add(newId);
  const ids = new Map([[oldId, newId]]);
  const following = [...idx.relationships.values()].filter((r) => (r.sourceId === oldId || r.destinationId === oldId) && hasAutoId(r));
  for (const r of following) taken.delete(r.id);
  followEnds(following, ids, taken);
  return rewriteIds(ws, sidecar, ids) ? newId : oldId;
}

/** Whether a relationship's ID is made from its ends (`<source>--<destination>`, possibly numbered). */
export const hasAutoId = (r: Pick<Relationship, "id" | "sourceId" | "destinationId">): boolean => numberedFrom(r.id, `${r.sourceId}--${r.destinationId}`);

/** Add to `ids` (elements, old to new) the IDs that `rels`, whose IDs are made from their ends, get from the new ones. None takes an ID of `taken`, where each new one is added. */
export function followEnds(rels: readonly Pick<Relationship, "id" | "sourceId" | "destinationId">[], ids: Map<string, string>, taken: Set<string>): void {
  const now = (id: string) => ids.get(id) ?? id;
  for (const r of rels) {
    const next = unique(`${now(r.sourceId)}--${now(r.destinationId)}`, taken);
    taken.add(next);
    if (next !== r.id) ids.set(r.id, next);
  }
}

/**
 * Rewrite the IDs of elements and relationships, old to new, wherever dp keeps them: relationship ends, connector stage links
 * (`dp.stages`), the relationship that a "checked" mark of a sample names (`dp.contract.seen`), every diagram and flow view (key, scope, element and relationship lists, what a sticky note is stuck to), sidecar
 * styles and layouts (diagram keys and the IDs inside: elements, relationships, `derived:a->b`, `stage:`/`conn:` boxes), the pinned
 * diagrams, and the IDs of the acknowledged findings on each object that gets a new ID or key (`dp.acks`). Decisions are records of their own: the
 * caller changes what they name.
 * If an old ID is still found anywhere afterwards (e.g. a deployment instance or another tool's view refers to it), nothing is
 * changed. Returns whether the IDs were rewritten.
 */
export function rewriteIds(ws: Workspace, sidecar: Sidecar, ids: ReadonlyMap<string, string>): boolean {
  const { w, sc } = withIds(ws, sidecar, ids);
  if (stillNamed(w, sc, ids.keys()).size) return false;
  replaceContents(ws, w);
  replaceContents(sidecar, sc);
  return true;
}

/** The IDs of elements and relationships that something `rewriteIds` does not know refers to: they cannot be changed. */
export function fixedIds(ws: Workspace, sidecar: Sidecar): Set<string> {
  const idx = buildIndex(ws);
  // A line feed is in no ID that dp or another tool gives, so nothing in the model reads like one of these.
  const ids = new Map([...idx.elements.keys(), ...idx.relationships.keys()].map((id, n) => [id, `\n${n}`]));
  const { w, sc } = withIds(ws, sidecar, ids);
  return stillNamed(w, sc, ids.keys());
}

/**
 * Which of `old` are still found in the model, beside its words, since an element named "cache" may well have the ID "cache":
 * names, descriptions, and the values of dp's own properties, where `withIds` rewrites all that refers to an object. A value there
 * that it cannot read is searched as text.
 */
function stillNamed(w: Workspace, sc: Sidecar, old: Iterable<string>): Set<string> {
  const strings = new Set<string>();
  const visit = (v: unknown): void => {
    if (typeof v === "string") strings.add(v);
    else if (Array.isArray(v)) for (const x of v) visit(x);
    else if (isObj(v))
      for (const [k, x] of Object.entries(v)) {
        strings.add(k);
        if (!WORDS.has(k) && !(DP_KEY.test(k) && typeof x === "string")) visit(x);
      }
  };
  /** Every run of characters that could be an ID: what stands between quotes, each half of a line's key, and each word. */
  const search = (raw: string): void => {
    for (const quoted of raw.split('"')) {
      strings.add(quoted);
      for (const part of quoted.split(/->|:/)) strings.add(part);
      for (const word of quoted.split(/[^\p{L}\p{N}._-]/u)) strings.add(word);
    }
    try {
      visit(JSON.parse(raw)); // an ID written with escapes
    } catch {
      // not JSON: its text is all there is to search
    }
  };
  for (const list of VIEW_LISTS) {
    for (const v of w.views[list]) {
      const raw = v.properties?.[STICKIES_KEY];
      if (raw !== undefined && stickyProblems(raw).length) search(raw);
    }
  }
  for (const el of buildIndex(w).elements.values()) {
    for (const r of el.relationships) {
      const raw = r.properties?.[STAGES_KEY];
      if (raw && !stagesRead(raw)) search(raw);
      const marks = r.properties?.[CONTRACT_SEEN_KEY];
      if (marks !== undefined && !marksReadable(marks)) search(marks);
    }
  }
  visit(w);
  visit(sc);
  return new Set([...old].filter((id) => strings.has(id)));
}

/** Whether dp can read the stages of a connector: a list of objects. */
function stagesRead(raw: string): boolean {
  try {
    const data: unknown = JSON.parse(raw);
    return Array.isArray(data) && data.every(isObj);
  } catch {
    return false;
  }
}

/** Copies of the workspace and the sidecar with the IDs of `ids` rewritten. */
function withIds(ws: Workspace, sidecar: Sidecar, ids: ReadonlyMap<string, string>): { w: Workspace; sc: Sidecar } {
  const w = structuredClone(ws);
  const sc = structuredClone(sidecar);
  const mapId = (x: string) => ids.get(x) ?? x;
  const mapKey = (key: string) => diagramKeyNow(key, ids);
  const mapNode = (n: string) => {
    if (ids.has(n)) return mapId(n);
    if (n.startsWith("derived:") && n.includes("->")) {
      const rest = n.slice("derived:".length);
      const i = rest.indexOf("->");
      return `derived:${mapId(rest.slice(0, i))}->${mapId(rest.slice(i + 2))}`;
    }
    if (n.startsWith("stage:") || n.startsWith("conn:")) {
      const parts = n.split(":");
      parts[1] = mapId(parts[1] ?? "");
      return parts.join(":");
    }
    return n;
  };
  const mapRecord = <T>(rec: Record<string, T>, f: (k: string) => string) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [f(k), v]));

  /** The object's new ID or key; the findings acknowledged on it follow. */
  const renamed = (o: { properties?: Record<string, string> | null }, type: CommentTarget["type"], was: string, now: string): string => {
    if (now !== was) retargetAcks(o, { type, id: was }, { type, id: now });
    return now;
  };
  for (const el of buildIndex(w).elements.values()) {
    el.id = renamed(el, "element", el.id, mapId(el.id));
    for (const r of el.relationships) {
      r.id = renamed(r, "relationship", r.id, mapId(r.id));
      r.sourceId = mapId(r.sourceId);
      r.destinationId = mapId(r.destinationId);
      const stages = getJson<Stage>(r, STAGES_KEY);
      if (stages.some((st) => st.elementId && ids.has(st.elementId))) {
        for (const st of stages) if (st.elementId) st.elementId = mapId(st.elementId);
        setJson(r, STAGES_KEY, stages);
      }
      renameMarkLines(r, ids);
    }
  }
  for (const list of VIEW_LISTS) {
    for (const v of w.views[list]) {
      v.key = renamed(v, "diagram", v.key, mapKey(v.key));
      for (const f of ["softwareSystemId", "containerId", "elementId"] as const) if (typeof v[f] === "string") v[f] = mapId(v[f]);
      for (const e of v.elements) e.id = mapId(e.id);
      for (const r of v.relationships) r.id = mapId(r.id);
      const raw = v.properties?.[STICKIES_KEY];
      if (raw === undefined || stickyProblems(raw).length) continue; // a value dp cannot read is never written over
      const stickies = readStickies(v);
      if (stickies.some((s) => s.on !== undefined && mapNode(s.on) !== s.on)) {
        for (const s of stickies) if (s.on !== undefined) s.on = mapNode(s.on);
        writeStickies(v, stickies);
      }
    }
  }
  sc.styles = mapRecord(sc.styles, mapNode);
  sc.layouts = mapRecord(sc.layouts, mapKey);
  for (const lay of Object.values(sc.layouts)) {
    lay.sizes = mapRecord(lay.sizes, mapNode);
    lay.positions = mapRecord(lay.positions, mapNode);
    lay.edges = mapRecord(lay.edges, mapNode);
  }
  if (sc.pinned !== undefined) setPins(sc, readPins(sc).keys.map(mapKey));

  return { w, sc };
}

/** The fields that hold words for people, in the workspace and the sidecar. */
const WORDS: ReadonlySet<string> = new Set(["name", "description", "title", "technology", "tags"]);

function replaceContents<T extends object>(target: T, source: T): void {
  for (const k of Object.keys(target)) delete (target as Record<string, unknown>)[k];
  Object.assign(target, source);
}

// --------------------------------------------------------------------------- moving an element

/**
 * Move a container to another software system, or a component to another container. The element
 * keeps its ID, children, properties and relationships. Refused when the new parent is of the wrong
 * kind, is the current parent, already has a child with the same name, or when a relationship of the
 * element (or of anything inside it) would then join an element and its own parent.
 *
 * Views are brought up to date by `syncViews` afterwards (as after every edit); stored positions and
 * sizes that no longer fit are dropped by `diagrams.moveWithLayout`, which the server uses.
 */
export function moveElement(ws: Workspace, elementId: string, parentId: string): void {
  const idx = buildIndex(ws);
  const el = idx.el(elementId);
  const kind = idx.kindOf(elementId);
  if (kind !== "container" && kind !== "component") throw new ModelError("Only containers and components can be moved to another parent.");
  const target = idx.elements.get(parentId);
  if (!target) throw new ModelError(`No element with ID "${parentId}".`);
  if (CHILD_KIND[idx.kindOf(parentId)] !== kind) {
    throw new ModelError(`A ${kind} must sit inside a ${kind === "container" ? "software system" : "container"}.`);
  }
  const oldParent = idx.parentOf(elementId)!;
  if (oldParent === parentId) throw new ModelError(`"${el.name}" is already inside "${target.name}".`);
  if (siblingNames(idx, kind, parentId).has(el.name)) throw new ModelError(`"${target.name}" already has a ${kind} named "${el.name}".`);
  const moving = new Set([elementId, ...idx.descendants(elementId)]);
  const above = new Set(idx.ancestors(parentId));
  for (const r of idx.relationships.values()) {
    const [a, b] = [r.sourceId, r.destinationId];
    if ((moving.has(a) && above.has(b)) || (moving.has(b) && above.has(a))) {
      const name = (id: string) => idx.elements.get(id)?.name ?? id;
      throw new ModelError(
        `"${el.name}" cannot move into "${target.name}": the relationship "${r.description || "(no description)"}" from "${name(a)}" to "${name(b)}" would then join an element and its own parent. Remove that relationship first.`,
      );
    }
  }
  const list = kind === "container" ? "containers" : "components";
  const from = idx.el(oldParent);
  from[list] = (from[list] ?? []).filter((x) => x.id !== elementId);
  (target[list] ??= []).push(el);
}

/** Copy one element (not its children or connections) next to the original. The copy keeps cost, tags, attachments
 *  and the rest, but not the code paths (it would map to the same files), not the acknowledged findings (nobody has looked
 *  at the copy) and not who set its stars, and when (nobody has rated the copy; the stars stay). */
export function duplicateElement(ws: Workspace, sidecar: Sidecar, elementId: string): string {
  const idx = buildIndex(ws);
  const src = idx.el(elementId);
  const kind = idx.kindOf(elementId);
  const parent = idx.parentOf(elementId);
  const name = unique(`${src.name} copy`, siblingNames(idx, kind, parent), " ");
  const newId = createElement(ws, {
    kind,
    name,
    parentId: parent,
    description: src.description,
    technology: src.technology,
    external: src.location === "External",
  });
  const copy = buildIndex(ws).el(newId);
  copy.url = src.url ?? null;
  copy.properties = src.properties ? { ...src.properties } : null;
  setProp(copy, "dp.work", null); // linked work was removed; an old model's hidden dp.work is not copied
  setProp(copy, ACKS_KEY, null);
  dropRaters(copy);
  setProp(copy, CATALOG_KEY, null); // a copy named "X copy" is not the catalog's "X"
  setJson(copy, CODE_KEY, []);
  setJson(copy, KEY_CODE_KEY, []); // the copy maps no code, so it pins none (key code must lie inside the code paths)
  if (sidecar.styles[elementId]) sidecar.styles[newId] = structuredClone(sidecar.styles[elementId]!);
  return newId;
}

/** Delete an element, its children, and every relationship touching any of them. */
export function deleteElement(ws: Workspace, elementId: string): Set<string> {
  const idx = buildIndex(ws);
  idx.el(elementId);
  const gone = new Set([elementId, ...idx.descendants(elementId)]);

  ws.model.people = ws.model.people.filter((p) => !gone.has(p.id));
  ws.model.softwareSystems = ws.model.softwareSystems.filter((x) => !gone.has(x.id));
  for (const sys of ws.model.softwareSystems) {
    sys.containers = (sys.containers ?? []).filter((c) => !gone.has(c.id));
    for (const c of sys.containers) c.components = (c.components ?? []).filter((k) => !gone.has(k.id));
  }
  const goneRels = new Set([...idx.relationships.values()].filter((r) => gone.has(r.sourceId) || gone.has(r.destinationId)).map((r) => r.id));
  letGo(ws, gone, goneRels, endsIn(idx));
  return gone;
}

/**
 * What a delete of these elements and relationships changes beside the elements themselves: the relationships go, no diagram or flow
 * shows them or keeps a note on them, and a connector stage that linked to one of the elements keeps its name but loses the link.
 * `ends`: relationship ends from before the delete.
 */
export function letGo(ws: Workspace, elementIds: Set<string>, relIds: Set<string>, ends: (id: string) => [string, string] | null): void {
  dropRelationships(ws, relIds);
  dropFromViews(ws, elementIds, relIds, ends);
  if (!elementIds.size) return;
  for (const el of buildIndex(ws).elements.values()) {
    for (const r of el.relationships) {
      const stages = getJson<Stage>(r, STAGES_KEY);
      if (stages.some((st) => st.elementId && elementIds.has(st.elementId))) {
        for (const st of stages) if (st.elementId && elementIds.has(st.elementId)) delete st.elementId;
        setJson(r, STAGES_KEY, stages);
      }
    }
  }
}

// --------------------------------------------------------------------------- relationships

export interface NewRelationship {
  sourceId: string;
  destinationId: string;
  description?: string | null;
  technology?: unknown;
  kind?: string | null;
  /** Use this ID instead of `<source>--<destination>` (see `isCleanId`, pair form); refused when taken. */
  id?: string | null;
  /** IDs that relationships made after this one ask for: one made from the ends does not take them. */
  reserved?: ReadonlySet<string>;
}

export function createRelationship(ws: Workspace, spec: NewRelationship, idx = buildIndex(ws)): string {
  const { sourceId, destinationId } = spec;
  for (const e of [sourceId, destinationId]) idx.el(e);
  if (sourceId === destinationId) throw new ModelError("An element cannot have a relationship with itself.");
  if (idx.ancestors(sourceId).includes(destinationId) || idx.ancestors(destinationId).includes(sourceId)) {
    throw new ModelError("Relationships between a parent and its own child are not allowed.");
  }
  const existing = new Set([...idx.relationships.values()].filter((r) => r.sourceId === sourceId && r.destinationId === destinationId).map((r) => r.description || ""));
  let description = str(spec.description).trim();
  if (!description) description = unique("Uses", existing, " ");
  else if (existing.has(description)) throw new ModelError(`A relationship "${description}" already exists between these two elements.`);

  const taken = { has: (id: string) => idx.has(id) || !!spec.reserved?.has(id) };
  const relId = spec.id ? checkExplicitId(idx, spec.id, true) : unique(`${sourceId}--${destinationId}`, taken);
  const rel: Relationship = {
    id: relId,
    sourceId,
    destinationId,
    description,
    technology: joinTech(spec.technology),
    tags: tagsFor("relationship"),
  };
  if (spec.kind) setKind(rel, spec.kind);
  idx.el(sourceId).relationships.push(rel);
  idx.addRel(rel, sourceId);
  return relId;
}

function setKind(r: Relationship, kind: unknown): void {
  const k = blank(kind) ? null : str(kind);
  if (k && !CONNECTOR_KINDS.some(([id]) => id === k)) throw new ModelError(`Unknown connector kind "${k}".`);
  setProp(r, KIND_KEY, k);
}

/**
 * The file where a relationship leaves its source element or arrives at its destination (`dp.code.from` /
 * `dp.code.to`): a clean path inside the code folder that is, or lies under, one of that element's code paths.
 * Checked on the model alone (the code folder is not needed). An empty value clears it.
 */
export function cleanCodeEnd(value: unknown, end: Element, verb: "leaves" | "arrives", role: "source" | "destination"): string {
  const raw = str(value).trim().replace(/\\/g, "/");
  if (!raw) return "";
  const p = normpath(raw);
  if (p === "." || p.startsWith("/") || p === ".." || p.startsWith("../") || /^[A-Za-z]:/.test(p) || p.split("/").some((seg) => seg.startsWith("."))) {
    throw new ModelError(`"${raw}" is not a file inside the code folder.`);
  }
  const paths = getJson<string>(end, CODE_KEY).map((x) => normpath(String(x).replace(/\\/g, "/")));
  if (paths.length === 0) throw new ModelError(`"${end.name}" has no code paths yet. Map its code first, then choose the file where the call ${verb}.`);
  if (!paths.some((x) => x === "." || p === x || p.startsWith(trimEndSlashes(x) + "/"))) {
    throw new ModelError(`"${raw}" is not in the code of "${end.name}" (the ${role} of this relationship). Choose a file under: ${paths.join(", ")}.`);
  }
  return p;
}

/** What `appendNote` says when the note holds the text already: for a caller to whom that is no mistake (batch.ts). */
export const NOTE_THERE = "This is in the note already.";

/**
 * Add `text` after the notes of an element or a relationship, with one blank line between (Wave 20). The old note stays as it
 * is (but for line feeds at its end), so nothing a person wrote is written over. `text` is kept with "\n" line breaks.
 */
export function appendNote(ws: Workspace, target: NoteTarget, text: string, idx = buildIndex(ws)): void {
  const holder = target.type === "element" ? idx.el(target.id) : idx.rel(target.id);
  const added = trimSample(text.replace(/\r\n?/g, "\n"));
  if (!added) throw new ModelError("Write something first: the note is empty.");
  if (added.length > NOTE_ADD_MAX)
    throw new ModelError(`At most ${NOTE_ADD_MAX.toLocaleString("en-US")} characters can be added to a note at once (this text has ${added.length.toLocaleString("en-US")}).`);
  const old = getProps(holder)[NOTES_KEY] ?? "";
  // As a paragraph (or several) of its own: a short text that a sentence happens to hold is not there yet.
  const paragraphs = (t: string): string =>
    `\n\n${t
      .split(/\r\n?|\n/)
      .map((l) => l.trimEnd())
      .join("\n")
      .trim()}\n\n`;
  if (paragraphs(old).includes(paragraphs(added))) throw new ModelError(NOTE_THERE);
  setProp(holder, NOTES_KEY, old.trim() ? `${trimTrailingNewlines(old)}\n\n${added}` : added);
}

export function updateRelationship(ws: Workspace, relId: string, patch: Obj, idx = buildIndex(ws)): void {
  const r = idx.rel(relId);
  if ("description" in patch) {
    const description = str(patch.description).trim();
    const clash = [...idx.relationships.values()].some((o) => o.id !== relId && o.sourceId === r.sourceId && o.destinationId === r.destinationId && (o.description || "") === description);
    if (clash) throw new ModelError(`A relationship "${description}" already exists between these two elements.`);
    r.description = description || null;
  }
  if ("technology" in patch) r.technology = joinTech(patch.technology);
  if ("kind" in patch) setKind(r, patch.kind);
  if ("notes" in patch) setProp(r, NOTES_KEY, trimNewlines(str(patch.notes)) || null);
  if ("sensitive" in patch) setJson(r, SENSITIVE_KEY, cleanSensitive(patch.sensitive));
  if ("codePaths" in patch) setJson(r, CODE_KEY, cleanPaths(patch.codePaths, getJson<string>(r, CODE_KEY)));
  if ("codeFrom" in patch) setProp(r, CODE_FROM_KEY, cleanCodeEnd(patch.codeFrom, idx.el(r.sourceId), "leaves", "source") || null);
  if ("codeTo" in patch) setProp(r, CODE_TO_KEY, cleanCodeEnd(patch.codeTo, idx.el(r.destinationId), "arrives", "destination") || null);
  // The cap refuses only a new or changed sample: each holder (the stages, the relationship's own) is matched with what it stores.
  if ("stages" in patch) setJson(r, STAGES_KEY, cleanStages(patch.stages, idx, storedSamples(getJson(r, STAGES_KEY).map((st) => (isObj(st) ? st.example : undefined)))));
  if ("example" in patch) setProp(r, EXAMPLE_KEY, cleanSample(patch.example, "this relationship", storedSamples([r.properties?.[EXAMPLE_KEY]])) || null);
  if ("format" in patch) setProp(r, FORMAT_KEY, str(patch.format).trim() || null);
  if ("endpoints" in patch) setJson(r, ENDPOINTS_KEY, cleanEndpoints(patch.endpoints));
  if ("dataAccess" in patch) {
    const stored = storedAccess(r.properties?.[ACCESS_KEY]);
    if ("problem" in stored) throw new ModelError(`The data access stored on this relationship cannot be read: ${stored.problem}. Fix ${ACCESS_KEY} in workspace.json first.`);
    const next = cleanAccess(patch.dataAccess, stored.rows);
    if (next) setJson(r, ACCESS_KEY, next); // null: nothing changed, so the stored value keeps its bytes
  }
  if ("condition" in patch) setCondition(r, cleanCondition(patch.condition));
  if ("contract" in patch) {
    const stored = contractRows(r);
    if ("problem" in stored) throw new ModelError(`The contracts stored on this relationship cannot be read: ${stored.problem}. Fix ${CONTRACT_KEY} in workspace.json first.`);
    const next = cleanContracts(patch.contract, stored.rows);
    if (next) writeContracts(r, next); // null: nothing changed, so the stored value keeps its bytes
  }
}

// --------------------------------------------------------------------------- contracts of relationships (dp.contract, Wave 13)

const CONTRACT_FIELDS = ["kind", "file", "pointer", "direction"];

/**
 * The `dp.contract` rows to write for a request, or null when it changes nothing: the property is then not written, so its bytes
 * stay as they are. `items` is the whole list as the page shows it, each `{kind, file?, pointer?, direction?}`; `stored` the rows
 * as stored. The path of a file is cleaned as a code path is, and refused when it leads out of the code folder or has a name that
 * starts with a dot. No file is read: that is the checks' job.
 * - A contract that is stored already keeps its row as it was, the fields dp does not know included.
 * - A stored row that this dp cannot read, or of a kind it does not know, is never written over: it is kept after the others,
 *   whether the request names it or not. A request cannot add one.
 * - The limit is CONTRACTS_MAX rows. An edit is refused only when it adds some, so a list over the limit can still be made shorter.
 */
export function cleanContracts(items: unknown, stored: readonly unknown[] = []): unknown[] | null {
  if (items !== null && items !== undefined && !Array.isArray(items)) throw new ModelError("Contracts must be a list.");
  // What the page shows (`storedContracts`): the first CONTRACTS_MAX rows that can be read, each once. Those of a kind dp knows can be changed.
  const known = new Map<string, unknown>();
  const kept: unknown[] = [];
  const keptKeys = new Set<string>();
  for (const v of stored) {
    const ref = readContract(v);
    const key = ref ? contractKey(ref) : "";
    if (known.has(key)) continue; // listed twice reads as one, so the second goes with the next change
    if (ref && isContractKind(ref.kind) && known.size + keptKeys.size < CONTRACTS_MAX) known.set(key, v);
    else {
      kept.push(v);
      if (ref) keptKeys.add(key);
    }
  }
  const out: unknown[] = [];
  const keys: string[] = [];
  for (const x of (items as unknown[] | null | undefined) ?? []) {
    const it = `Contract ${keys.length + 1}`;
    if (!isObj(x)) throw new ModelError("Every contract must be an object with a kind.");
    const extra = Object.keys(x).find((k) => !CONTRACT_FIELDS.includes(k));
    if (extra !== undefined) throw new ModelError(`A contract has no field "${extra}". Use kind, file, pointer and direction.`);
    const row: Obj = {};
    // "" clears a part, as it does everywhere in a patch.
    for (const k of CONTRACT_FIELDS) if (!blank(x[k])) row[k] = x[k];
    if (typeof row.file === "string") {
      const given = row.file.trim();
      const rel = normpath(given.replace(/\\/g, "/"));
      if (given === "" || rel === ".") delete row.file;
      else if (rel.startsWith("/") || rel === ".." || rel.startsWith("../") || /^[A-Za-z]:/.test(rel)) throw new ModelError(`A contract must be inside the code folder: "${given}".`);
      else row.file = rel;
    }
    if (typeof row.kind === "string" && !isContractKind(row.kind)) {
      const ref = readContract(row);
      if (ref && keptKeys.has(contractKey(ref))) continue; // kept below, with all it holds
      throw new ModelError(`dp does not know a contract of the kind "${row.kind.slice(0, 60)}".`);
    }
    const bad = contractProblem(row, it);
    if (bad) throw new ModelError(bad);
    const key = contractKey(readContract(row)!);
    if (keys.includes(key)) throw new ModelError(`${it} is listed twice.`);
    keys.push(key);
    out.push(known.get(key) ?? row);
  }
  const total = out.length + kept.length;
  if (total > CONTRACTS_MAX && total > stored.length) throw new ModelError(`A relationship holds at most ${CONTRACTS_MAX} contracts; this change would give it ${total}.`);
  if (keys.length === known.size && [...known.keys()].every((k, i) => k === keys[i])) return null;
  return [...out, ...kept];
}

// --------------------------------------------------------------------------- conditions on relationships (dp.condition, Wave 4)

/** The parts of a condition, in the order written, and the longest each may be. */
const CONDITION_PARTS = ["flag", "value", "text"] as const;
const CONDITION_MAX: Record<(typeof CONDITION_PARTS)[number], number> = { flag: CONDITION_FLAG_MAX, value: CONDITION_VALUE_MAX, text: CONDITION_TEXT_MAX };
const LINE_BREAK = /[\r\n]/;

/** A stored `dp.condition` value as it is (null when there is none), or why it cannot be read. */
function storedCondition(raw: string | null | undefined): { value: Obj | null } | { problem: string } {
  if (raw === undefined || raw === null || raw === "") return { value: null };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { problem: "the value is not JSON" };
  }
  return isObj(data) ? { value: data } : { problem: "the value is not a JSON object" };
}

/**
 * A condition from a request (`updateRelationship`'s `condition`): `{flag?, value?, text?}`, cleaned. Null, "" or every part
 * empty gives null, which removes it. Each part is text, trimmed, on one line: flag and value at most CONDITION_FLAG_MAX and
 * CONDITION_VALUE_MAX characters, text at most CONDITION_TEXT_MAX; a value needs a flag. Other keys of the request are ignored.
 */
export function cleanCondition(value: unknown): Condition | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isObj(value)) throw new ModelError("A condition is a flag, a flag and a value, or words: {flag, value, text}.");
  const out: Condition = {};
  for (const part of CONDITION_PARTS) {
    const v = value[part];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") throw new ModelError(`A condition ${part} must be text.`);
    const t = v.trim();
    if (!t) continue;
    if (LINE_BREAK.test(t)) throw new ModelError("A condition is one line.");
    if (t.length > CONDITION_MAX[part]) throw new ModelError(`A condition ${part} is at most ${CONDITION_MAX[part]} characters.`);
    out[part] = t;
  }
  if (out.value && !out.flag) throw new ModelError("A condition value needs a flag.");
  return out.flag || out.text ? out : null;
}

/**
 * Write a cleaned condition on a relationship (null removes it), as `{"flag", "value", "text"}` with only the parts set, then
 * the keys of the stored object dp does not know (a newer dp's), as they were. Nothing is written when the stored object
 * already says the same, so its bytes stay as they are.
 */
function setCondition(r: Relationship, next: Condition | null): void {
  if (!next) {
    setProp(r, CONDITION_KEY, null);
    return;
  }
  const stored = storedCondition(r.properties?.[CONDITION_KEY]);
  const was = "value" in stored ? stored.value : null;
  const row: Obj = { ...next };
  if (was) for (const [k, v] of Object.entries(was)) if (!(CONDITION_PARTS as readonly string[]).includes(k)) row[k] = v;
  if (was && sameJson(was, row)) return;
  setProp(r, CONDITION_KEY, inlineJson(row));
}

/** Whether two JSON objects hold the same keys and values, whatever their key order. */
function sameJson(a: Obj, b: Obj): boolean {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

/**
 * The condition on a relationship as the API sends it, or null: none stored, or a value that is not a JSON object. Read
 * leniently (validate.ts reports what is wrong): each part that is text is trimmed and its line breaks become spaces (in
 * time linear in its length), a part over its limit is kept whole, a value with no flag is left out, and nothing left gives null.
 */
export function conditionOf(r: HasProps | null | undefined): Condition | null {
  const stored = storedCondition(r?.properties?.[CONDITION_KEY]);
  const c = "value" in stored ? stored.value : null;
  if (!c) return null;
  const out: Condition = {};
  for (const part of CONDITION_PARTS) {
    const v = c[part];
    if (typeof v !== "string") continue;
    const t = lineBreaksAsSpaces(v);
    if (t) out[part] = t;
  }
  if (out.value && !out.flag) delete out.value;
  return out.flag || out.text ? out : null;
}

/**
 * A tag group's description as it is stored: line breaks become spaces, at most TAG_DESCRIPTION_MAX characters; null gives "".
 * Only a new or changed description is refused: the group's `stored` description sent back as it is stays, however long
 * (a hand edit), so it never blocks another change to the group.
 */
export function cleanTagGroupDescription(raw: unknown, stored?: unknown): string {
  if (raw === null) return "";
  if (typeof raw !== "string") throw new ModelError("A tag group's description must be text.");
  if (typeof stored === "string" && raw === stored) return stored;
  const t = lineBreaksAsSpaces(raw);
  if (t.length > TAG_DESCRIPTION_MAX) throw new ModelError(`A tag group's description is at most ${TAG_DESCRIPTION_MAX} characters (yours is ${t.length.toLocaleString("en-US")}).`);
  return t;
}

/**
 * What is wrong with a stored `dp.condition` value, each in words that follow the relationship's name (validate.ts): a value
 * that is not a JSON object, a part that is not text, a line break, a part over its limit, a value with no flag. An edit never
 * writes these; a hand-edited file may hold them.
 */
export function conditionProblems(raw: string | null | undefined): string[] {
  const stored = storedCondition(raw);
  if ("problem" in stored) return [`its condition (${CONDITION_KEY}) cannot be read: ${stored.problem}.`];
  const c = stored.value;
  if (!c) return [];
  const out: string[] = [];
  for (const part of CONDITION_PARTS) {
    const v = c[part];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") {
      out.push(`its condition's ${part} is not text.`);
      continue;
    }
    const t = v.trim();
    if (LINE_BREAK.test(t)) out.push(`its condition's ${part} has a line break; a condition is one line.`);
    if (t.length > CONDITION_MAX[part]) out.push(`its condition's ${part} is ${t.length} characters; the limit is ${CONDITION_MAX[part]}.`);
  }
  const has = (part: string) => typeof c[part] === "string" && (c[part] as string).trim() !== "";
  if (has("value") && !has("flag")) out.push(`its condition has a value but no flag; add the flag, or put the words in "text".`);
  return out;
}

// --------------------------------------------------------------------------- data assets and the shared catalog (HUB-06)

/** Data an element holds: names unique and non-empty; kind from DATA_KINDS (default "table"). */
export function cleanData(items: unknown): DataAsset[] {
  const out: DataAsset[] = [];
  const seen = new Set<string>();
  for (const x of asRows(items)) {
    const name = s(x.name);
    if (!name) continue;
    if (seen.has(name.toLowerCase())) throw new ModelError(`The data "${name}" is listed twice.`);
    seen.add(name.toLowerCase());
    const kind = (str(x.kind) || "table") as DataKind;
    if (!(DATA_KINDS as readonly string[]).includes(kind)) throw new ModelError(`Unknown kind of data "${kind}".`);
    const row: DataAsset = { name: name.slice(0, DATA_NAME_MAX), kind };
    const description = s(x.description);
    if (description) row.description = description;
    const owner = s(x.owner);
    if (owner) row.owner = owner.slice(0, 200);
    if (x.sensitive === true) row.sensitive = true;
    out.push(row);
  }
  return out;
}

// ---- data access letters (dp.data.access): C, R, U, D, with the old read / write kept as it is

/** The keys of a stored data access row that dp writes; any other key is kept as it was. */
const ACCESS_FIELDS = ["asset", "mode", "ops"];

/** The mode an older dp reads for these letters: "write" when any of C, U, D is there. */
const modeFor = (ops: string): "read" | "write" => (/[CUD]/.test(ops) ? "write" : "read");
const joinLetters = (a: string, b: string): string => [...DATA_ACCESS_LETTERS].filter((l) => a.includes(l) || b.includes(l)).join("");
const noMode = (mode: unknown): boolean => mode === undefined || mode === null || mode === "";

/** The letters of `text` in the order C R U D (case ignored, repeats dropped), or the first character that is not one of them. */
function readLetters(text: string): { letters: string; bad: string | null } {
  const have = new Set<string>();
  for (const ch of text) {
    const up = ch.toUpperCase();
    if (up.length !== 1 || !DATA_ACCESS_LETTERS.includes(up)) return { letters: "", bad: ch };
    have.add(up);
  }
  return { letters: [...DATA_ACCESS_LETTERS].filter((l) => have.has(l)).join(""), bad: null };
}

/** The rows of a stored `dp.data.access` value as they are ([] when there is none), or why the value cannot be read. */
function storedAccess(raw: string | null | undefined): { rows: unknown[] } | { problem: string } {
  if (raw === undefined || raw === null || raw === "") return { rows: [] };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { problem: "the value is not JSON" };
  }
  return Array.isArray(data) ? { rows: data } : { problem: "the value is not a list" };
}

/** How `accessOf` reads one stored row, or null when it cannot: no asset, or no letters and a mode other than read or write. */
function readAccessRow(x: unknown): DataAccess | null {
  if (!isObj(x) || typeof x.asset !== "string" || !x.asset.trim()) return null;
  const asset = x.asset.trim();
  const ops = typeof x.ops === "string" ? readLetters(x.ops) : null;
  if (ops && ops.bad === null && ops.letters) return { asset, mode: modeFor(ops.letters), ops: ops.letters };
  // No letters, or letters outside C, R, U, D (never read as "no letters"): the mode an older dp wrote.
  if (noMode(x.mode) || x.mode === "read") return { asset, mode: "read", ops: "R" };
  if (x.mode === "write") return { asset, mode: "write", ops: "CUD", legacy: true };
  return null;
}

/**
 * The data access of a relationship as the API sends it: one entry per asset, in the order stored, `mode` always derived
 * from the letters. A row reads as its "ops" when every letter is C, R, U or D (case ignored; a stored "mode" that
 * disagrees is ignored here, and validate.ts reports it); otherwise as its "mode": "read" or none is R, "write" is C, U and
 * D marked `legacy` (an old write whose letters were never chosen). A row with no asset, or with no letters and another
 * mode, is left out (validate.ts says how to fix it). Two rows for one asset read as one: letters joined, `legacy` if either is.
 * The one read of `dp.data.access`: the relationship summary, the shared catalog usage and BMO use it.
 */
export function accessOf(r: HasProps | null | undefined): DataAccess[] {
  const stored = storedAccess(r?.properties?.[ACCESS_KEY]);
  return [...accessByAsset(("rows" in stored ? stored.rows : []).map(readAccessRow)).values()].map((x) => x.view);
}

/** One asset of a stored value: how `accessOf` reads it (its rows joined) and the indexes of its stored rows, in order. */
interface StoredAsset {
  view: DataAccess;
  at: number[];
}

/**
 * The readable rows of a stored value (`read`: each row as `readAccessRow` reads it) per asset, in the order first stored.
 * Two rows for one asset read as one: letters joined, `legacy` if either is. `accessOf` and `cleanAccess` share it, so an
 * edit compares a request with exactly what the view showed.
 */
function accessByAsset(read: readonly (DataAccess | null)[]): Map<string, StoredAsset> {
  const out = new Map<string, StoredAsset>();
  read.forEach((a, i) => {
    if (!a) return;
    const had = out.get(a.asset);
    if (!had) {
      out.set(a.asset, { view: a, at: [i] });
      return;
    }
    const ops = joinLetters(had.view.ops, a.ops);
    had.view = had.view.legacy || a.legacy ? { asset: a.asset, mode: modeFor(ops), ops, legacy: true } : { asset: a.asset, mode: modeFor(ops), ops };
    had.at.push(i);
  });
  return out;
}

/** A data name in a message: whole within DATA_NAME_MAX, else its first 60 characters and "…". */
const shownName = (asset: string): string => (asset.length > DATA_NAME_MAX ? `${asset.slice(0, 60)}…` : asset);

/**
 * What is wrong with a stored `dp.data.access` value, each in words that follow the relationship's name (validate.ts): a
 * value that is not a JSON list, more than DATA_ACCESS_MAX entries (as `accessOf` reads them), a row with no asset, a data
 * name over DATA_NAME_MAX characters, a letter other than C, R, U, D, letters and a mode that disagree (an older dp reads
 * only the mode), a mode other than read or write. An edit never writes these; a hand-edited file may hold them, and they
 * are read all the same.
 */
export function accessProblems(raw: string | null | undefined): string[] {
  const stored = storedAccess(raw);
  if ("problem" in stored) return [`its data access (${ACCESS_KEY}) cannot be read: ${stored.problem}.`];
  const out: string[] = [];
  // The count ends the message as validate.ts counts problems (" There are N of them."): an edit that removes entries one
  // by one adds no error, and one that adds an entry is refused.
  const entries = accessByAsset(stored.rows.map(readAccessRow)).size;
  if (entries > DATA_ACCESS_MAX) out.push(`its data access has more entries than the limit of ${DATA_ACCESS_MAX}. There are ${entries} of them.`);
  for (const x of stored.rows) {
    if (!isObj(x) || typeof x.asset !== "string" || !x.asset.trim()) {
      out.push(`a data access entry has no "asset".`);
      continue;
    }
    const asset = x.asset.trim();
    const to = `data access to "${shownName(asset)}"`;
    if (asset.length > DATA_NAME_MAX) out.push(`${to} names data of ${asset.length} characters; the limit is ${DATA_NAME_MAX}.`);
    let letters = "";
    if (typeof x.ops === "string") {
      const r = readLetters(x.ops);
      if (r.bad !== null) out.push(`${to} uses ${JSON.stringify(r.bad)}; the letters are C, R, U and D.`);
      else letters = r.letters;
    } else if (x.ops !== undefined && x.ops !== null) {
      out.push(`${to} has "ops" ${JSON.stringify(x.ops)}, which is not text; the letters are C, R, U and D, written together, such as "CU".`);
    }
    if (letters) {
      const want = modeFor(letters);
      if (x.mode !== want && !(want === "read" && noMode(x.mode))) {
        const has = noMode(x.mode) ? `no "mode"` : `the mode ${JSON.stringify(x.mode)}`;
        const reads = x.mode === "write" ? "reads as a write" : x.mode === "read" || noMode(x.mode) ? "reads as read-only" : "cannot read";
        out.push(`${to} has the letters ${letters} but ${has}, which an older dp ${reads}. Set "mode" to "${want}".`);
      }
    } else if (!noMode(x.mode) && x.mode !== "read" && x.mode !== "write") {
      out.push(`${to} has the mode ${JSON.stringify(x.mode)}; use "read" or "write", or letters in "ops".`);
    }
  }
  return out;
}

/** A request row's choice: the letters chosen, or (the old form) a mode. */
type AccessChoice = { ops: string } | { mode: "read" | "write" };

/**
 * The `dp.data.access` rows to write for a request, or null when it changes nothing: the property is then not written, so
 * its bytes stay as they are. `items` is the whole list; `stored` the relationship's rows as stored (unreadable rows included).
 * - A request row is `{asset, ops}` (letters chosen; a `mode` sent with it is ignored) or `{asset, mode}` (the old form,
 *   sent by older clients and for an untouched old write). Letters are upper-cased, repeats dropped, put in the order
 *   C R U D; any other letter is a ModelError; no letters remove the entry. An asset named twice joins its letters (two
 *   old-form rows: "write" if either is).
 * - An asset whose meaning did not change keeps its stored rows as they were, unknown keys included. The request row is
 *   compared with what the view showed, the asset's stored rows joined as `accessOf` reads them: `{asset, ops}` is unchanged
 *   for the same letters when that is not an old write (so "CUD" confirms an old write), `{asset, mode}` for the same mode
 *   (its letters, if any, kept). So an asset stored in two rows (a hand edit, a merge) keeps both rows while it means the same.
 * - A changed or new asset is written as one row: `{"asset", "mode", "ops"}` (mode derived) for an `{asset, ops}` request and
 *   `{"asset", "mode"}` for an `{asset, mode}` one, then the keys dp does not know from its stored rows (the first row's
 *   value when two rows hold one key).
 * - Where rows go: when the request keeps the view's order (the stored assets it names in the order first stored, then new
 *   ones, as dp's page sends it), each row stays where it is stored, a changed asset's one row at its first; new assets
 *   follow. Any other order is a change, written in the request's order with the kept rows of an asset together.
 * - Stored rows that `accessOf` cannot read are never written over: they are kept, in their order, after the others.
 * - Limits: a data name is at most DATA_NAME_MAX characters, and a relationship holds at most DATA_ACCESS_MAX entries. An
 *   edit is refused only for what it adds (a new name over the limit, more entries than the limit and than were stored),
 *   so a stored value over a limit (a hand edit) can still be edited, and validate.ts reports it.
 * - Nothing changed (every asset the same, none left out or added, the order kept): null.
 */
export function cleanAccess(items: unknown, stored: unknown[] = []): unknown[] | null {
  const read = stored.map(readAccessRow);
  const asStored = accessByAsset(read);
  const want = new Map<string, AccessChoice>();
  for (const x of asRows(items)) {
    const asset = s(x.asset);
    if (!asset) continue;
    if (asset.length > DATA_NAME_MAX && !asStored.has(asset)) throw new ModelError(`Data access to "${shownName(asset)}": a data name is at most ${DATA_NAME_MAX} characters.`);
    const had = want.get(asset);
    if (x.ops !== undefined && x.ops !== null) {
      if (typeof x.ops !== "string") throw new ModelError(`Data access to "${shownName(asset)}": the letters must be text, such as "CU".`);
      const { letters, bad } = readLetters(x.ops);
      if (bad !== null) throw new ModelError(`Data access to "${shownName(asset)}": ${JSON.stringify(bad)} is not one of C, R, U, D.`);
      const before = !had ? "" : "ops" in had ? had.ops : had.mode === "write" ? "CUD" : "R";
      want.set(asset, { ops: joinLetters(before, letters) });
    } else {
      const mode = str(x.mode) || "read";
      if (mode !== "read" && mode !== "write") throw new ModelError(`Data access to "${shownName(asset)}" must be "read" or "write".`);
      if (!had || ("mode" in had && mode === "write")) want.set(asset, { mode });
      else if ("ops" in had) want.set(asset, { ops: joinLetters(had.ops, mode === "write" ? "CUD" : "R") });
    }
  }

  const chosen = new Map([...want].filter(([, w]) => !("ops" in w) || w.ops)); // no letters: the entry goes
  if (chosen.size > DATA_ACCESS_MAX && chosen.size > asStored.size)
    throw new ModelError(`A relationship can hold at most ${DATA_ACCESS_MAX} data access entries; this change would give it ${chosen.size}.`);
  /** Whether the request says what the asset's stored rows, joined, read as (the view the person saw). */
  const same = (asset: string, w: AccessChoice): boolean => {
    const v = asStored.get(asset)?.view;
    return !!v && ("ops" in w ? w.ops === v.ops && !v.legacy : w.mode === v.mode);
  };
  /** A changed or new asset as one row: the chosen form, then the keys dp does not know from its stored rows, each once. */
  const rowFor = (asset: string, w: AccessChoice): Obj => {
    const extra = new Map<string, unknown>();
    for (const i of asStored.get(asset)?.at ?? []) {
      const was = stored[i];
      if (isObj(was)) for (const [k, v] of Object.entries(was)) if (!ACCESS_FIELDS.includes(k) && !extra.has(k)) extra.set(k, v);
    }
    // fromEntries and a spread define each key (a "__proto__" key stays a key, never the prototype).
    return { ...("ops" in w ? { asset, mode: modeFor(w.ops), ops: w.ops } : { asset, mode: w.mode }), ...Object.fromEntries(extra) };
  };

  const order = [...chosen.keys()];
  const stays = [...asStored.keys()].filter((asset) => chosen.has(asset)); // in the order first stored
  const fresh = order.filter((asset) => !asStored.has(asset));
  // The request keeps the order the view shows: the stored assets it names in the order first stored, new ones after them.
  const inPlace = [...stays, ...fresh].every((asset, j) => asset === order[j]);
  const out: unknown[] = [];
  if (inPlace) {
    // Each stored row where it is: kept while its asset means the same; a changed asset's first row becomes its new row and
    // its other rows go; the rows of an asset the request leaves out go. New assets after them.
    read.forEach((a, i) => {
      const w = a ? chosen.get(a.asset) : undefined;
      if (!a || !w) return;
      if (same(a.asset, w)) out.push(stored[i]);
      else if (asStored.get(a.asset)?.at[0] === i) out.push(rowFor(a.asset, w));
    });
    for (const asset of fresh) out.push(rowFor(asset, chosen.get(asset)!));
  } else {
    for (const [asset, w] of chosen) {
      const h = asStored.get(asset);
      if (h && same(asset, w)) out.push(...h.at.map((i) => stored[i]));
      else out.push(rowFor(asset, w));
    }
  }
  // A new asset is never `same`; an asset left out, or another order, is a change too.
  const changed = !inPlace || stays.length < asStored.size || [...chosen].some(([asset, w]) => !same(asset, w));
  if (!changed) return null;
  return [...out, ...stored.filter((_, i) => !read[i])];
}

/** The fields a linked copy takes from its catalog element. */
export interface CatalogSource {
  id: string;
  kind: Kind;
  name: string;
  description: string;
  technology: string | null;
  /** The catalog parent's ID (containers and components). */
  parentId: string | null;
}

/** The catalog element `catalogId` as a source for copies; a ModelError if there is none. */
export function catalogSource(catalog: Workspace, catalogId: string): CatalogSource {
  const idx = buildIndex(catalog);
  const el = idx.elements.get(catalogId);
  if (!el) throw new ModelError(`The shared catalog has no element "${catalogId}".`);
  return { id: el.id, kind: idx.kindOf(el.id), name: el.name, description: el.description || "", technology: el.technology ?? null, parentId: idx.parentOf(el.id) };
}

/** Make an element a linked copy of a catalog element and take its name, description and technology. */
export function linkCatalog(ws: Workspace, elementId: string, src: CatalogSource): void {
  const idx = buildIndex(ws);
  const el = idx.el(elementId);
  if (idx.kindOf(elementId) !== src.kind) throw new ModelError(`"${el.name}" is a ${idx.kindOf(elementId)}; the catalog element "${src.name}" is a ${src.kind}.`);
  const other = [...idx.elements.values()].find((e) => e.id !== elementId && getProps(e)[CATALOG_KEY] === src.id);
  if (other) throw new ModelError(`"${other.name}" is already the copy of "${src.name}" in this project.`);
  setProp(el, CATALOG_KEY, src.id);
  syncFromCatalog(ws, elementId, src);
}

/** Take the catalog element's name, description and technology again. */
export function syncFromCatalog(ws: Workspace, elementId: string, src: CatalogSource): void {
  const idx = buildIndex(ws);
  const el = idx.el(elementId);
  if (el.name !== src.name && siblingNames(idx, idx.kindOf(elementId), idx.parentOf(elementId), elementId).has(src.name)) {
    throw new ModelError(`Another element here is already named "${src.name}"; rename it first.`);
  }
  el.name = src.name;
  el.description = src.description || null;
  if (src.kind === "container" || src.kind === "component") el.technology = src.technology;
}

export function unlinkCatalog(ws: Workspace, elementId: string): void {
  setProp(buildIndex(ws).el(elementId), CATALOG_KEY, null);
}

/** Add a linked copy of a catalog element. A container or component goes inside `parentId`, or else
 *  inside the copy of its catalog parent (made too, as a linked copy, when the project has none). */
export function addFromCatalog(ws: Workspace, catalog: Workspace, catalogId: string, parentId: string | null = null): string {
  const src = catalogSource(catalog, catalogId);
  const idx = buildIndex(ws);
  const existing = [...idx.elements.values()].find((e) => getProps(e)[CATALOG_KEY] === catalogId);
  if (existing) throw new ModelError(`"${existing.name}" is already the copy of "${src.name}" in this project.`);
  let parent = parentId;
  if (src.kind === "container" || src.kind === "component") {
    if (!parent) {
      const copyOfParent = [...idx.elements.values()].find((e) => getProps(e)[CATALOG_KEY] === src.parentId);
      parent = copyOfParent ? copyOfParent.id : addFromCatalog(ws, catalog, src.parentId!);
    }
  } else parent = null;
  const id = createElement(ws, { kind: src.kind, name: src.name, parentId: parent, description: src.description, technology: src.technology });
  setProp(buildIndex(ws).el(id), CATALOG_KEY, src.id);
  return id;
}

export function deleteRelationship(ws: Workspace, relId: string): void {
  const idx = buildIndex(ws);
  idx.rel(relId);
  letGo(ws, new Set(), new Set([relId]), endsIn(idx));
}

/** A relationship's source and destination in an index (taken before the relationship is dropped). */
export function endsIn(idx: Index): (id: string) => [string, string] | null {
  return (id) => {
    const r = idx.relationships.get(id);
    return r ? [r.sourceId, r.destinationId] : null;
  };
}

function dropRelationships(ws: Workspace, relIds: Set<string>): void {
  if (!relIds.size) return;
  for (const el of buildIndex(ws).elements.values()) el.relationships = el.relationships.filter((r) => !relIds.has(r.id));
}

/** Remove references to deleted things from every view; drop views whose scope is gone (with their sticky notes).
 *  A sticky note stuck to a deleted thing becomes a free note where it was drawn (`ends`: relationship ends from
 *  before the delete). */
function dropFromViews(ws: Workspace, elementIds: Set<string>, relIds: Set<string>, ends: (id: string) => [string, string] | null): void {
  for (const listName of VIEW_LISTS) {
    const kept = [];
    for (const v of ws.views[listName]) {
      const scope = v.softwareSystemId || v.containerId || v.elementId;
      if (scope && elementIds.has(scope)) {
        if (v.properties?.["dp.flow"] === "true")
          v.elementId = null; // our flows: scope is re-inferred from the remaining steps
        else continue;
      }
      // On a flow a line-anchored note (hand-edited: flows anchor to boxes only) was drawn at its offset alone.
      freeStickies(v, (id) => !elementIds.has(id) && !relIds.has(id), anchorOn(v, listName === "dynamicViews" ? () => null : ends));
      v.elements = v.elements.filter((e) => !elementIds.has(e.id));
      v.relationships = v.relationships.filter((r) => !relIds.has(r.id));
      kept.push(v);
    }
    ws.views[listName] = kept;
  }
}

// --------------------------------------------------------------------------- styles

const COLOR = /^#[0-9a-fA-F]{6}$/;
const LINE_STYLES = ["solid", "dashed", "dotted", "dash-dot", "long-dash"];
const ARROW_HEADS = ["filled", "open", "diamond", "diamond-open", "circle", "bar"];

export function cleanStyle(patch: Obj): Style {
  const out: Style = {};
  for (const key of ["fill", "text", "stroke"] as const) {
    const v = patch[key];
    if (v) {
      if (typeof v !== "string" || !COLOR.test(v)) throw new ModelError(`"${str(v)}" is not a colour like #1168bd.`);
      out[key] = v.toLowerCase();
    }
  }
  if (patch.strokeStyle) {
    if (!LINE_STYLES.includes(patch.strokeStyle as string)) throw new ModelError(`Line style must be one of: ${LINE_STYLES.join(", ")}.`);
    out.strokeStyle = patch.strokeStyle as Style["strokeStyle"];
  }
  if (!blank(patch.strokeWidth)) {
    const w = toFloat(patch.strokeWidth);
    if (w === null || w < 0.5 || w > 10) throw new ModelError("Line width must be between 0.5 and 10.");
    out.strokeWidth = w;
  }
  if (!blank(patch.fontSize)) {
    const f = toInt(patch.fontSize);
    if (f === null || f < 8 || f > 40) throw new ModelError("Font size must be between 8 and 40.");
    out.fontSize = f;
  }
  if (patch.arrow) {
    if (!["end", "start", "both", "none"].includes(patch.arrow as string)) throw new ModelError("Arrow must be end, start, both or none.");
    out.arrow = patch.arrow as Style["arrow"];
  }
  if (patch.arrowHead) {
    if (!ARROW_HEADS.includes(patch.arrowHead as string)) throw new ModelError(`Arrowhead must be one of: ${ARROW_HEADS.join(", ")}.`);
    out.arrowHead = patch.arrowHead as Style["arrowHead"];
  }
  // Fixed key order, so the file reads the same whichever order the fields arrived in.
  return Object.fromEntries(STYLE_KEYS.filter((k) => k in out).map((k) => [k, out[k]])) as Style;
}

const mappedPathsOf = new WeakMap<Index, string[]>();

/** Every code path mapped to an element or relationship in the model (no disk access). */
function mappedPaths(idx: Index): string[] {
  let out = mappedPathsOf.get(idx);
  if (!out) {
    out = [...idx.elements.values(), ...idx.relationships.values()].flatMap((o) => getJson<string>(o, CODE_KEY)).map((p) => normpath(String(p).replace(/\\/g, "/")));
    mappedPathsOf.set(idx, out);
  }
  return out;
}

/** Whether a file path is one of the mapped paths or lies inside a mapped folder ("." maps everything). */
function underMappedPath(idx: Index, file: string): boolean {
  return mappedPaths(idx).some((p) => p === "." || p === file || file.startsWith(`${trimEndSlashes(p)}/`));
}

/** Whether an ID (element, relationship, or a synthetic diagram ID) still refers to something. */
export function idStillValid(idx: Index, key: string): boolean {
  if (idx.elements.has(key) || idx.relationships.has(key)) return true;
  if (key.startsWith("file:")) {
    // A file ("file:<path>") or an import between two files ("file:<a>-><b>") that is still under a mapped path.
    const rest = key.slice("file:".length);
    const i = rest.indexOf("->");
    return i < 0 ? underMappedPath(idx, rest) : underMappedPath(idx, rest.slice(0, i)) && underMappedPath(idx, rest.slice(i + 2));
  }
  if (key.startsWith("stage:") || key.startsWith("conn:")) return idx.relationships.has(key.split(":")[1] ?? "");
  if (key.startsWith("derived:") && key.includes("->")) {
    const rest = key.slice("derived:".length);
    const i = rest.indexOf("->");
    return idx.elements.has(rest.slice(0, i)) && idx.elements.has(rest.slice(i + 2));
  }
  return false;
}

export function setStyle(ws: Workspace, sidecar: Sidecar, target: string, patch: Obj | null): void {
  const idx = buildIndex(ws);
  if (!idStillValid(idx, target)) throw new ModelError(`Nothing to style with ID "${target}".`);
  const style = cleanStyle(patch ?? {});
  if (Object.keys(style).length) sidecar.styles[target] = style;
  else delete sidecar.styles[target];
}

/** Pin a diagram for everybody, or take the pin out (HUB-03). The caller knows that there is such a diagram. */
export function setPinned(sidecar: Sidecar, diagram: string, pinned: boolean): void {
  const pins = new Set(readPins(sidecar).keys);
  if (pinned) pins.add(diagram);
  else pins.delete(diagram);
  setPins(sidecar, pins);
}

/**
 * Change the style of several objects as one edit. Each patch is merged into the stored style: a key with a value sets it, a key with
 * null removes it, a key not named stays as stored; a null patch clears the whole style. Every update is checked before anything changes.
 */
export function setStyles(ws: Workspace, sidecar: Sidecar, updates: { target: string; patch: Obj | null }[]): void {
  const idx = buildIndex(ws);
  const next = new Map<string, Style>();
  for (const { target, patch } of updates) {
    if (!idStillValid(idx, target)) throw new ModelError(`Nothing to style with ID "${target}".`);
    const merged: Obj = patch === null ? {} : { ...(sidecar.styles[target] ?? {}) };
    for (const [k, v] of Object.entries(patch ?? {})) {
      if (v === null) delete merged[k];
      else merged[k] = v;
    }
    next.set(target, cleanStyle(merged));
  }
  for (const [target, style] of next) {
    if (Object.keys(style).length) sidecar.styles[target] = style;
    else delete sidecar.styles[target];
  }
}

// --------------------------------------------------------------------------- tag groups

export function renameTagGroupEverywhere(ws: Workspace, sidecar: Sidecar, oldName: string, newName: string): void {
  for (const el of buildIndex(ws).elements.values()) {
    const props = getProps(el);
    if (TAG_PREFIX + oldName in props) {
      const value = props[TAG_PREFIX + oldName]!;
      delete props[TAG_PREFIX + oldName];
      props[TAG_PREFIX + newName] = value;
      el.properties = props;
    }
  }
  for (const lens of sidecar.lenses) {
    if (lens.defaultOverlay === oldName) lens.defaultOverlay = newName;
    lens.hiddenTagGroups = lens.hiddenTagGroups.map((g) => (g === oldName ? newName : g));
  }
  followTagGroup(sidecar, oldName, newName);
}

/** Apply value renames, then clear values that are no longer allowed. */
export function rewriteTagValues(ws: Workspace, group: string, renames: Map<string, string>, allowed: Set<string>): void {
  const key = TAG_PREFIX + group;
  for (const el of buildIndex(ws).elements.values()) {
    const value = getProps(el)[key];
    if (value === undefined) continue;
    const next = renames.get(value) ?? value;
    setProp(el, key, allowed.has(next) ? next : null);
  }
}

// --------------------------------------------------------------------------- the list of characteristics

/** An entry of the list as an edit sends it. `previousName`: what it was called. The other fields: left out stays as stored, "" clears. */
export interface CharacteristicEntry {
  name: string;
  previousName?: string | null;
  description?: string;
  category?: string;
  measure?: string;
}

/** The new names of the characteristics that were renamed, by their old ones: all at once, so two can swap names. */
type Renames = ReadonlyMap<string, string>;

/** What `name` is called after a change of the list, or null when it is no longer in it. A name that was given to another one and not renamed itself is gone. */
function followName(name: string, renames: Renames, allowed: ReadonlySet<string>, given: ReadonlySet<string>): string | null {
  const next = renames.get(name);
  if (next !== undefined) return allowed.has(next) ? next : null;
  return allowed.has(name) && !given.has(name) ? name : null;
}

/** Apply renames of characteristics to every element's ratings and drop removed ones. */
export function rewriteCharacteristics(ws: Workspace, renames: Renames, allowed: ReadonlySet<string>): void {
  const given = new Set(renames.values());
  for (const el of buildIndex(ws).elements.values()) {
    const rows = getJson<unknown>(el, CHARS_KEY);
    if (!rows.length) continue;
    const next = rows.flatMap((r) => {
      if (!isRatingRow(r)) return [r]; // not a row dp can read: left as it is
      const name = followName(r.name, renames, allowed, given);
      return name === null ? [] : name === r.name ? [r] : [{ ...r, name }];
    });
    if (JSON.stringify(next) !== JSON.stringify(rows)) setJson(el, CHARS_KEY, next);
  }
}

/**
 * What else names a characteristic follows a change of the list: a lens that starts on its overlay (`@char:`, `@gap:`) goes with a
 * rename and starts on none when it was removed; the expected impact of a decision goes with a rename and keeps the name of a
 * removed one, since it says what was expected then. `names`: the list as it was, which the decisions' names are read with. A
 * decision dp cannot read is left alone.
 */
export function followCharacteristics(sidecar: Sidecar, decisions: readonly Decision[], names: readonly string[], renames: Renames, allowed: ReadonlySet<string>): void {
  const given = new Set(renames.values());
  for (const lens of sidecar.lenses) {
    const on = overlayCharacteristic(lens.defaultOverlay);
    if (!on) continue;
    const name = followName(on.name, renames, allowed, given);
    lens.defaultOverlay = name === null ? null : on.prefix + name;
  }
  if (renames.size) for (const d of decisions) if (d.error === undefined) d.impacts = renamedImpacts(d.impacts, renames, names);
}

/**
 * Refuse a rename that would make a decision say something of another characteristic: its `impacts` name the one that has the new
 * name now and is removed, or name both the renamed one and one of that name which was removed before. Nobody could tell the two apart afterwards.
 */
function refuseMixedImpacts(decisions: readonly Decision[], names: readonly string[], renames: Renames): void {
  if (!renames.size) return;
  const listed = nameFinder(names);
  for (const d of decisions) {
    if (d.error !== undefined) continue;
    const about = new Set<string>();
    const gone = new Set<string>();
    for (const item of d.impacts) {
      const name = impactHalves(item)?.name;
      if (name === undefined) continue;
      const known = listed(name);
      if (known === null) gone.add(name.toLowerCase());
      else about.add(known);
    }
    // Names are read without case where only one fits, so a new name in other capitals takes over what is said of the old one too.
    for (const [old, next] of renames) {
      const taken = (name: string) => name !== old && !renames.has(name) && name.toLowerCase() === next.toLowerCase();
      if ([...about].some(taken) || (about.has(old) && gone.has(next.toLowerCase())))
        throw new ModelError(`"${old}" cannot be renamed to "${next}": decision ${d.id} expects a change of another characteristic of that name. Choose another name, or change the decision first.`);
    }
  }
}

/** A name that is new in the list: one line, since it is written into the decisions that name it. */
function newName(name: string): void {
  if (ONE_LINE_BAD.test(name)) throw new ModelError("The name of a characteristic must be one line of plain text.");
  if (name.length > NAME_MAX) throw new ModelError(`The name of a characteristic is at most ${NAME_MAX} characters (yours is ${name.length.toLocaleString("en-US")}).`);
}

/** A one-line text of a list entry; the stored one sent back as it is stays, however long (a hand edit), as with a tag group's description. */
function entryText(raw: string, stored: unknown, max: number, what: string): string {
  if (raw === stored) return raw;
  const text = lineBreaksAsSpaces(raw);
  if (text.length > max) throw new ModelError(`${what} is at most ${max} characters (yours is ${text.length.toLocaleString("en-US")}).`);
  return text;
}

/**
 * Replace the list of characteristics. Each entry starts from the stored one it was (by `previousName`, else by its name), so what
 * the edit does not send stays, keys dp does not know included. Ratings, lenses and decisions follow the renames and removals.
 */
export function replaceCharacteristics(ws: Workspace, sidecar: Sidecar, decisions: readonly Decision[], entries: readonly CharacteristicEntry[]): void {
  const names = sidecar.characteristics.map((c) => c.name);
  const stored = new Map(sidecar.characteristics.map((c) => [c.name, c]));
  const rows = entries.map((e) => ({ ...e, name: e.name.trim() })).filter((e) => e.name);
  if (rows.length > Math.max(LIST_MAX, stored.size)) throw new ModelError(`The list can hold at most ${LIST_MAX} characteristics (yours has ${rows.length.toLocaleString("en-US")}).`);
  // What each stored one is called now, also one that keeps its name: two entries that were the same one cannot share its ratings.
  const called = new Map<string, string>();
  for (const { name, previousName: old } of rows) {
    if (!stored.has(name)) newName(name);
    if (!old || !stored.has(old)) continue;
    if (called.has(old)) throw new ModelError(`"${old}" cannot have two names: "${called.get(old)!}" and "${name}".`);
    called.set(old, name);
  }
  const renames: Renames = new Map([...called].filter(([old, name]) => old !== name));
  refuseMixedImpacts(decisions, names, renames);
  const out = new Map<string, CharacteristicDef>();
  for (const e of rows) {
    const { name, previousName: old } = e;
    if (out.has(name)) throw new ModelError(`The characteristic "${name}" is listed twice.`);
    // A name that another entry gave up is free for a new one, which does not start from the entry that left.
    const was = (old ? stored.get(old) : undefined) ?? (renames.has(name) ? undefined : stored.get(name));
    const def: CharacteristicDef = { ...was, name, description: (e.description ?? was?.description ?? "").trim() };
    for (const [key, max] of [
      ["category", CATEGORY_MAX],
      ["measure", MEASURE_MAX],
    ] as const) {
      const sent = e[key];
      if (sent === undefined) continue;
      const text = entryText(sent, was?.[key], max, `The ${key} of "${name}"`);
      if (text) def[key] = text;
      else delete def[key];
    }
    out.set(name, def);
  }
  // Two names that differ only by case cannot be told apart in a decision's `impacts`; a list that has such a pair keeps it.
  const spelled = new Map<string, string[]>();
  for (const name of out.keys()) {
    const same = spelled.get(name.toLowerCase());
    if (same) same.push(name);
    else spelled.set(name.toLowerCase(), [name]);
  }
  for (const name of out.keys()) {
    const other = stored.has(name) ? undefined : spelled.get(name.toLowerCase())?.find((n) => n !== name);
    if (other !== undefined) throw new ModelError(`"${name}" differs from "${other}" only by capital letters. Choose another name.`);
  }
  const allowed = new Set(out.keys());
  rewriteCharacteristics(ws, renames, allowed);
  followCharacteristics(sidecar, decisions, names, renames, allowed);
  sidecar.characteristics = [...out.values()];
}

export function removeTagGroupEverywhere(ws: Workspace, sidecar: Sidecar, group: string): void {
  for (const el of buildIndex(ws).elements.values()) setProp(el, TAG_PREFIX + group, null);
  for (const lens of sidecar.lenses) {
    if (lens.defaultOverlay === group) lens.defaultOverlay = null;
    lens.hiddenTagGroups = lens.hiddenTagGroups.filter((g) => g !== group);
  }
  followTagGroup(sidecar, group, null);
}

/**
 * Remove property keys from every element, relationship and view and from the workspace's own properties (the `--without` choices of a static export,
 * PRO-18: run on the export's own copy of the model, never on a project's model). A properties map left empty is
 * dropped, as `setProp` does. View lists dp does not model (deployment, filtered, image views) are cleaned too.
 */
export function withoutProperties(ws: Workspace, keys: readonly string[], opts: { urls?: boolean } = {}): void {
  if (!keys.length && !opts.urls) return;
  const clean = (o: { properties?: Record<string, string> | null }) => {
    if (!o.properties || !keys.some((k) => k in o.properties!)) return;
    const props = { ...o.properties };
    for (const k of keys) delete props[k];
    o.properties = Object.keys(props).length ? props : null;
  };
  clean(ws);
  // Without an index: a model where two objects share an ID is copied and exported as it is.
  const visit = (el: Element): void => {
    for (const o of [el, ...el.relationships]) {
      clean(o);
      if (opts.urls) o.url = null;
    }
    for (const inside of [...(el.containers ?? []), ...(el.components ?? [])]) visit(inside);
  };
  for (const el of [...ws.model.people, ...ws.model.softwareSystems]) visit(el);
  for (const [name, list] of Object.entries(ws.views)) {
    if (!name.endsWith("Views") || !Array.isArray(list)) continue;
    for (const v of list) if (isObj(v) && (v.properties === undefined || v.properties === null || isObj(v.properties))) clean(v as { properties?: Record<string, string> | null });
  }
}
