// API contract shared by the server (src/) and the browser UI (ui/). Pure types and constants only:
// no Node or DOM imports, so both sides can import it.

import type { HubPermission, Permission, PermissionInfo, ProjectPermission, RoleDef, RoleDiff } from "./permissions.js";
import type { RulesSettings } from "./rules.js";

export * from "./permissions.js";

export type Kind = "person" | "softwareSystem" | "container" | "component";
export type NodeKind = Kind | "stage" | "file";
export type Level = "landscape" | "context" | "container" | "component" | "code";
export const LEVELS: Level[] = ["landscape", "context", "container", "component", "code"];
export type DiagramLevel = Level | "connector" | "flow";

export const SECTIONS = ["technology", "characteristics", "cost", "details", "notes", "tradeoffs", "usage", "sensitive", "code", "contracts"] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABEL: Record<Section, string> = {
  technology: "Technology",
  characteristics: "Characteristics",
  cost: "Cost",
  details: "Details",
  notes: "Notes",
  tradeoffs: "Tradeoffs",
  usage: "Usage",
  sensitive: "Sensitive information",
  code: "Code",
  contracts: "Contract",
};

export interface Link {
  label: string;
  url: string;
}
export interface DetailTable {
  title: string;
  columns: string[];
  rows: string[][];
}
export interface Tradeoff {
  kind: "benefit" | "cost" | "risk";
  text: string;
}
export interface Usage {
  users: string;
  frequency: string;
  volume?: string;
}
export interface SensitiveItem {
  item: string;
  level: string;
}
/** One row of `dp.characteristics`: how well a part does on one characteristic, and how well it has to (Waves 2 and 9, MOD-14). */
export interface Rating {
  name: string;
  /** Current stars, 1 to 5 in steps of 0.25. */
  rating?: number;
  /** Needed stars, 1 to 5 in steps of 0.25. */
  target?: number;
  driving?: boolean;
  note?: string;
  /** Who last changed the current or the needed stars, and the day (YYYY-MM-DD). Set by the server only; not there for older rows. */
  by?: string;
  date?: string;
}
/** A change of one row, as an edit sends it (`characteristic` of an element patch): a key left out stays, null clears it. */
export interface RatingPatch {
  name: string;
  rating?: number | null;
  target?: number | null;
  driving?: boolean | null;
  note?: string | null;
}
/** Names any object that can hold per-object data: the targets of comments and checklist items (an element,
 *  a relationship or a diagram; a flow is a diagram, `flow-<name>`), plus the project itself. A diagram needs a
 *  stored view: landscape, context, container, component diagrams and flows (not connector or code diagrams). */
export type ObjectTarget = CommentTarget | { type: "project" };

/** Whose notes `POST /api/notes` `{target, text}` adds a text to. */
export interface NoteTarget {
  type: "element" | "relationship";
  id: string;
}

/** What a person with a rule is told of a target that is not in what they can see: hidden, deleted and draft-only read alike (SEC-04, REC-01). */
export interface HiddenTarget {
  type: "hidden";
}
export type ShownTarget = CommentTarget | HiddenTarget;

export interface CostItem {
  item: string;
  monthly: number;
  note?: string;
}
export interface CharacteristicDef {
  name: string;
  description: string;
  /** "quality": shown in the group Qualities, for what no diagram shows. Another value is kept and changes nothing. */
  category?: string;
  /** How the project measures it, in its own words. It shows in the details of a row; dp computes nothing from it. */
  measure?: string;
}
export interface CostBand {
  name: string;
  max: number | null;
  color: string;
}
export interface CostSettings {
  currency: string;
  bands: CostBand[];
}

export interface Stage {
  id: string;
  name: string;
  technologies?: string[];
  description?: string;
  elementId?: string;
  archType?: string;
  /** Sample of the data that leaves this stage. */
  example?: string;
  /** What that data is, e.g. "JSON", "Parquet row", "SQL". */
  format?: string;
}

export interface Style {
  fill?: string;
  text?: string;
  stroke?: string;
  strokeStyle?: "solid" | "dashed" | "dotted" | "dash-dot" | "long-dash";
  strokeWidth?: number;
  fontSize?: number;
  arrow?: "end" | "start" | "both" | "none";
  arrowHead?: "filled" | "open" | "diamond" | "diamond-open" | "circle" | "bar";
}

export interface Pt {
  x: number;
  y: number;
}
export interface EdgeLayout {
  sourceAnchor?: Pt;
  targetAnchor?: Pt;
  control?: Pt;
  /** Corners set by hand (canvas units, the inner points of the route, at most 50). When set they win over `control` and the planned route. */
  points?: Pt[];
  labelT?: number;
  labelOffset?: number;
  routing?: "straight" | "curved" | "smooth" | "orthogonal" | "rounded";
}

/** Kinds of data held by an element (a database's tables, a broker's topics, ...); HUB-06. */
export const DATA_KINDS = ["table", "view", "topic", "queue", "bucket", "collection", "file", "index", "other"] as const;
export type DataKind = (typeof DATA_KINDS)[number];

/** A piece of data an element holds (`dp.data`). In a hub, a catalog element's assets are shared. */
export interface DataAsset {
  name: string;
  kind: DataKind;
  description?: string;
  /** The team or project that owns it. */
  owner?: string;
  sensitive?: boolean;
}

/** The longest data name, in characters: `cleanData` keeps this much of a name, and a data access entry may name no longer one. */
export const DATA_NAME_MAX = 200;

/** The letters of data access, in their fixed order: create, read, update, delete. */
export const DATA_ACCESS_LETTERS = "CRUD";
/** The most data access entries (data items with letters) one relationship holds (`cleanAccess`; `accessProblems` reports a stored value with more). */
export const DATA_ACCESS_MAX = 200;

/**
 * What a relationship does with an asset of the element at its other end (`dp.data.access`), as the API sends it
 * (modelEdits.ts `accessOf`). One entry per asset.
 */
export interface DataAccess {
  asset: string;
  /** Always derived from `ops`: "write" when any of C, U, D is there, else "read" (what an older dp reads). */
  mode: "read" | "write";
  /** The letters, in the order C R U D; never empty. */
  ops: string;
  /** An old "write" whose letters were never chosen: it reads as C, U and D. */
  legacy?: true;
}

/**
 * When a relationship is used (`dp.condition`, Wave 4): a feature flag and its value (`checkout-v2` = `on`), a flag alone,
 * words (`10% of users`), or a flag with words. Only the parts that are set are present, each trimmed and on one line; a
 * value comes with a flag. The limits and the words dp shows for one are in src/shared/conditions.ts.
 */
export interface Condition {
  flag?: string;
  value?: string;
  text?: string;
}

/** The conditions of the relationships one diagram line stands for (`DiagramEdge.conditions`). */
export interface EdgeConditions {
  /** Each condition's chip (`conditionChip`), each once, in the order of the line's sorted `relationshipIds`. */
  chips: string[];
  /** The flags they name, each once, in the same order. */
  flags: string[];
  /** Some relationship behind the line has no condition (always true for a line that stands for none). */
  plain: boolean;
}

export interface ElementSummary {
  id: string;
  kind: NodeKind;
  name: string;
  description: string;
  technology: string;
  technologies: string[];
  url: string;
  owner: string;
  links: Link[];
  tags: Record<string, string>;
  archType: string;
  notes: string;
  details: DetailTable[];
  tradeoffs: Tradeoff[];
  usage: Usage[];
  sensitive: SensitiveItem[];
  sensitivityLevel: string | null;
  codePaths: string[];
  /** Key code (Wave 5a, COD-15, `dp.code.key`): main files and named things in them, at most `KEY_CODE_MAX`. */
  keyCode: KeyCodeEntry[];
  characteristics: Rating[];
  cost: CostItem[];
  costTotal: number;
  costRollup: number;
  parentId: string | null;
  external: boolean;
  location?: string | null;
  childCount: number;
  /** The address this runs at (http/https, host and port; `dp.run.url`), where an intercept point of the testing mode forwards to; "" when not set. */
  runUrl: string;
  /** The service.name this element has in trace files, when it differs from its ID and name; "" when not set. */
  otelService: string;
  /** The shared catalog element this is a linked copy of (`dp.catalog`), or "". */
  catalogId: string;
  /** Data the element holds, its own (`dp.data`). A linked copy also has the catalog element's. */
  data: DataAsset[];
  /** Files attached to it (`dp.attachments`): stored files and files on the reader's computer, in the order attached. */
  attachments: AttachmentRef[];
}

export interface DiagramNode extends ElementSummary {
  inScope: boolean;
  position: Pt | null;
  drillKey: string | null;
  style: Style;
  size: { w: number; h: number } | null;
  stageId?: string;
  linkedElementId?: string | null;
  linkedElementName?: string | null;
  filePath?: string;
  lineCount?: number | null;
  /** Code files: hash of the content, to tell changed files apart when comparing versions. The server's own: never in an answer (a short masked value could be guessed from it). */
  contentHash?: string;
  /** Code diagram: an element outside the code shown (a neighbour at the other end of a relationship), drawn faded. */
  outside?: boolean;
  /** Set when the diagram is compared with another version of the model. */
  change?: ChangeKind;
  /** Not in the shown model: drawn from the compared version (read-only). */
  ghost?: boolean;
}

export interface DrillTarget {
  relationshipId: string;
  key: string;
  title: string;
  label: string;
  description: string;
}

export interface DiagramEdge {
  id: string;
  source: string;
  target: string;
  description: string;
  technology: string;
  technologies: string[];
  kind: string;
  sensitivityLevel: string | null;
  hasNotes: boolean;
  stageCount: number;
  derived: boolean;
  relationshipIds: string[];
  detailKey: string | null;
  drillTargets: DrillTarget[];
  steps?: number[];
  /** Code diagram, a relationship to a neighbour: whether the file at the code end was set on the relationship, guessed from imports, or is not known (the line ends at the element's own box). */
  codeEnd?: "set" | "guessed" | "unknown";
  /** The conditions of the relationships behind the line (`dp.condition`): a derived line has the union of them. */
  conditions: EdgeConditions;
  style: Style;
  layout: EdgeLayout;
  change?: ChangeKind;
  ghost?: boolean;
}

export interface Crumb {
  key: string;
  label: string;
  level: string;
  c4?: string;
}

export interface FlowStep {
  relationshipId: string;
  description: string;
  response: boolean;
  order?: string | null;
  example?: string;
  format?: string;
}

/** The longest variant label of a flow (`dp.variant`) and variant group name (`dp.variantOf`), in characters. */
export const VARIANT_LABEL_MAX = 40;
export const VARIANT_GROUP_MAX = 80;

export interface Flow {
  key: string;
  title: string;
  description: string;
  scope: string | null;
  warnings: string[];
  steps: FlowStep[];
  /**
   * A flow that is one variant of a group (Wave 4): its label (`dp.variant`: "A", "B", "control") and the group's name
   * (`dp.variantOf`, shown as the heading; a name, not a flow key). Both are present or neither; a label is used once in a
   * group, case ignored. Groups match by the exact name.
   */
  variant?: string;
  variantOf?: string;
}

/**
 * A sticky note on a diagram (`dp.stickies` on the diagram's view; src/core/stickyData.ts). Model data: it goes
 * through drafts, undo, diffs and merges. Positions are canvas units (what the UI draws in), not Structurizr units.
 * Without `on` it is stuck to the diagram and `x, y` is its place there. With `on` (an element shown on the diagram
 * or an explicit relationship on it) `x, y` is the offset from that box's top-left corner, or for a line from the
 * midpoint between the centres of its two end boxes, so the note moves with the object.
 */
export interface Sticky {
  id: string;
  /** 1 to STICKY_TEXT_MAX (= COMMENT_MAX) characters, Markdown; line breaks are kept. */
  text: string;
  x: number;
  y: number;
  on?: string;
}

export interface Diagram {
  key: string;
  level: DiagramLevel;
  c4: string;
  scope: string | null;
  title: string;
  breadcrumb: Crumb[];
  boundary: { id: string; name: string; kind: Kind } | null;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  addable: string[];
  /** The default line shape of this diagram (lines without their own shape use it); null means rounded right angles. */
  lineShape: NonNullable<EdgeLayout["routing"]> | null;
  /** Whether this diagram's lines show their technology (the sidecar's `lineTechnology`; shown unless it is false). */
  lineTechnology: boolean;
  /** Kinds in `addable` that only show on this diagram when created connected to an element drawn
   *  in scope here (POST /api/elements with `connectTo` or `connectFrom`). Missing means none. */
  connectRequired?: string[];
  flow?: Flow;
  connector?: {
    relationshipId: string;
    name: string;
    description: string;
    kind: string;
    technologies: string[];
    hasCode: boolean;
    codeKey: string | null;
    archType?: string;
  };
  code?: {
    ownerName: string;
    paths: string[];
    /** Code paths that nothing is at. Empty when there is no code to read (`hasRoot` false). */
    missing: string[];
    hasRoot: boolean;
    /** Why there is no code to read for the version shown, as a sentence; only when `hasRoot` is false. Not in a static export. */
    off?: string;
    truncated: boolean;
    /** Imports of the files shown that match several files, so dp draws no line for them (at most AMBIGUOUS_MAX, in file and line order); missing when there is none. */
    ambiguous?: AmbiguousImport[];
    /** How many such imports there are beyond the ones listed; missing when all are. */
    ambiguousMore?: number;
  };
  /** Set when compared with another version; `removed`: this diagram exists only in that version. */
  compare?: { against: string; removed: boolean };
  /** The sticky notes stored on this diagram, in stored order; missing when it has none. */
  stickies?: Sticky[];
  /** Files attached to the diagram itself (`dp.attachments` on its view), in the order attached; missing when it has none
   *  (and always for connector and code diagrams, which have no view to hold them). */
  attachments?: AttachmentRef[];
}

export interface Relationship {
  id: string;
  sourceId: string;
  destinationId: string;
  description: string;
  technology: string;
  technologies: string[];
  kind: string;
  notes: string;
  sensitive: SensitiveItem[];
  sensitivityLevel: string | null;
  stages: Stage[];
  /** Set when the stored stages (`dp.stages`) cannot be read, so that `stages` is empty and says nothing. */
  stagesUnread?: true;
  codePaths: string[];
  /** A file in the source element's code where this relationship leaves it (`dp.code.from`), or "". Normally under one of the source's code paths. */
  codeFrom: string;
  /** A file in the destination element's code where this relationship arrives (`dp.code.to`), or "". Normally under one of the destination's code paths. */
  codeTo: string;
  /** Sample of the data that travels along this relationship (for a connector with stages: the data entering the first stage). */
  example: string;
  format: string;
  /** HTTP calls that travel along this relationship, so a call seen in a running system can be matched to it. */
  endpoints: Endpoint[];
  /** Data of the element at either end that this relationship reads or writes. */
  dataAccess: DataAccess[];
  /** When the relationship is used (`dp.condition`), or null when it always is (or the stored value cannot be read). */
  condition: Condition | null;
  /** The files that say what travels along it (`dp.contract`, Wave 13). */
  contracts: ContractRef[];
  /** Files attached to it (`dp.attachments`), in the order attached. */
  attachments: AttachmentRef[];
}

/** An HTTP call pattern: method ("*" for any) and a path ("/api/accounts/:id", "*" matches the rest) or a full URL. */
export interface Endpoint {
  method: string;
  path: string;
}

export interface DiagramInfo {
  key: string;
  level: DiagramLevel;
  scope: string | null;
  title: string;
  label: string;
  parentKey: string | null;
  c4: string;
  depth: number;
}

export interface TagValue {
  name: string;
  color: string;
}
/** The longest tag group description, in characters (`.length`). */
export const TAG_DESCRIPTION_MAX = 200;
export interface TagGroup {
  name: string;
  /** What the group is for, in one line; absent when there is none. */
  description?: string;
  values: TagValue[];
}

export interface Lens {
  id: string;
  name: string;
  visibleLevels: Level[];
  defaultOverlay: string | null;
  hiddenTagGroups: string[];
  visibleSections: Section[];
  /** Server only, never sent: the section list as read from the file when it holds names dp does not know (kept when written). */
  rawSections?: string[];
  showTechnology: boolean;
  showDescriptions: boolean;
  builtin: boolean;
}

export interface Enums {
  archTypes: { id: string; label: string }[];
  sensitivity: string[];
  frequencies: string[];
  tradeoffKinds: string[];
  connectorKinds: { id: string; label: string }[];
}

// ------------------------------------------------------------------ sign-in and roles (Stage P4)

/** A role's id in one project (a slug, `RoleDef.id` in ./permissions.ts): the presets are "architect", "engineer" and
 *  "viewer", and each project may define its own (SEC-04). What the role allows is its permissions there. */
export type Role = string;

export interface SessionUser {
  name: string;
  role: Role;
  /** The role's name in the project the request is about (the state response; absent in /api/me and the sign-in answer). */
  roleName?: string;
}

// ------------------------------------------------------------------ people and roles (Wave 26, SEC-04, SEC-05)

/** One project column of GET /api/people: a project the caller may manage (a hub.admin holder sees every project). */
export interface PeopleProject {
  /** The hub project ID; null in a single project. */
  id: string | null;
  name: string;
  /** The roles the project defines (what is used: the accepted copy, or the presets), for the role dropdowns. `withheld`: the permissions in
   *  the definition that a "Cannot see" list keeps from the role (absent when none). */
  roles: { id: string; name: string; withheld?: ProjectPermission[] }[];
  /** The caller holds `people.manage` there (else they see the column as a hub.admin holder only). */
  canManage: boolean;
  /** The project was made with "Only people I add": a person without a role of their own there has no access (their
   *  "Default" is no access, not their role everywhere). False in a single project. */
  onlyPeopleIAdd: boolean;
}

/** A person's role in one project column. */
export interface PersonAccess {
  project: string | null;
  /** The role id the person acts with there ("none": no access). */
  role: string;
  /** The role's name there; null: no access ("none", or a role the project does not define: the page marks it). */
  roleName: string | null;
  /** True when the users file gives this project its own role for the person (not their role everywhere). */
  own: boolean;
}

/** One person as GET /api/people shows them. Never a password or a hash. */
export interface Person {
  name: string;
  /** Their role everywhere (the default in every hub project); shown to hub.admin holders only (else null). */
  role: string | null;
  /** The hub permissions they hold; shown to hub.admin holders only (else null). */
  hub: HubPermission[] | null;
  /** One entry per column of `PeopleList.projects`, in that order. */
  access: PersonAccess[];
}

/** GET /api/people. */
export interface PeopleList {
  /** False: sign-in is off (no users file): there are no accounts; `people` and `projects` are empty. */
  signIn: boolean;
  /** The caller holds `hub.admin`: may add and remove accounts, reset passwords, change hub permissions and roles everywhere. */
  hubAdmin: boolean;
  projects: PeopleProject[];
  people: Person[];
}

/** POST /api/people and POST /api/people/:name/password: the generated one-time password, shown once (sent with
 *  Cache-Control: no-store, never logged, stored only as its hash). */
export interface OneTimePasswordAnswer {
  person: Person;
  password: string;
}

/** GET /api/roles: what the project uses and the permissions in plain-word groups (no secrets). */
export interface RolesInfo {
  roles: RoleDef[];
  /** "accepted": `.dp/roles-accepted.json`; "presets": there is no accepted copy. */
  source: "accepted" | "presets";
  /** The accepted copy cannot be used (nobody holds a role here until the roles are accepted again), or null. */
  problem: string | null;
  presets: RoleDef[];
  groups: { group: string; permissions: PermissionInfo[] }[];
  /** The caller holds `people.manage` here. */
  canManage: boolean;
  /** Whether a change waits to be accepted (null: the caller does not hold `people.manage`). */
  pending: boolean | null;
  /** The lenses a role may start in (the built-in ones, then the project's own on main), for the default-lens choice. A
   *  role naming a lens not listed falls back to Architect. */
  lenses: { id: string; name: string }[];
  /**
   * By role ID: what is in the role's definition and its "Cannot see" list keeps from it (`withheld` in shared/permissions.ts); absent when
   * no role in `roles` has a list. A person whose own role has one gets the other roles without theirs, and with the permissions they really give.
   */
  withheld?: Record<string, ProjectPermission[]>;
  /** The caller's own role has a list, so whether another one has is left out. There whenever theirs has: it says nothing of the others. */
  partial?: true;
  /** For a holder of `people.manage` only: what an entry of a "Cannot see" list can be about, from main as it is now. */
  tags?: {
    /** What to offer: each `Group: Value` of the tag groups, then the plain tags in use, each once, without the tags every element of a kind has. */
    offered: string[];
    /** What the elements carry now, as entries are compared (`asTag` in shared/text.ts): an entry whose `asTag` is not in it matches nothing now. */
    carried: string[];
  };
}

/** GET /api/roles/pending (`people.manage`). */
export interface RolesPending {
  /** Null: nothing to accept. `problem`: architecture/roles.json is not valid (it grants nothing either way). `hash`
   *  names what would be accepted: POST /api/roles/accept takes it back, so only what was shown is accepted. */
  pending: { roles: RoleDef[] | null; diff: RoleDiff | null; problem: string | null; hash: string | null } | null;
  source: "accepted" | "presets";
  problem: string | null;
}

/** PUT /api/roles and POST /api/roles/accept: who gained and lost what (null: there was nothing to accept). */
export interface RolesAnswer {
  diff: RoleDiff | null;
}

/** GET /api/me (always reachable); POST /api/login returns { user }. */
export interface MeResponse {
  /** True when the server has a users file: every other API call needs a session. */
  loginRequired: boolean;
  user: SessionUser | null;
}

/** What the request's user may do, for the version the request selected. */
export interface Permissions {
  /** Change the selected version (main or a draft): model edits, positions, undo/redo, planned code edits. */
  editThis: boolean;
  createDraft: boolean;
  applyDraft: boolean;
  /** Discard the open draft (false when no draft is open). */
  discardDraft: boolean;
  /** Add comments, ideas and questions, reply, and resolve them (`comment`; not on a --read-only server). */
  comment: boolean;
  /** Upload images and files to the project's attachment store and attach them (`attach`; not on a --read-only server; Wave 16).
   *  It is the same on every version: attaching to a comment needs `comment` too, and attaching to an object, a diagram, a
   *  note or a decision also needs the right to change it (`editThis`). */
  attach: boolean;
  /** Scan the code and bring an import file in as a new draft (`import`; COD-02). */
  import: boolean;
  /** Open intercept points and pause, change or answer live calls in the testing mode (`testing`; not on a --read-only server). */
  test: boolean;
  /** Add, change, tick and delete checklist items (`checklist`; not on a --read-only server; REC-05). */
  checklist: boolean;
  /** Add, change and delete the project's reference notes (`reference`; not on a --read-only server). */
  reference: boolean;
  /** File a proposed decision here without a draft, and change or withdraw one's own (`decision.propose`; main only, not on a
   *  --read-only server). A person with `editThis` may do all of that and more. */
  propose: boolean;
  /**
   * Open a file on this computer in its default app, and an original code file in the text editor (Wave 16b, SEC-03): dp
   * runs on the reader's own machine (a single project served on a loopback address, never a hub) and this request came
   * from it. When false the page offers Copy path only. Also on a --read-only server: opening changes nothing here.
   */
  openLocal: boolean;
  /**
   * Make the export of this project as one file and download it (`POST /api/export`, PRO-18): dp serves this one project to the reader's own
   * computer alone, this request came from it, and the person sees the whole project. Also on a --read-only server: nothing here changes.
   */
  exportHere: boolean;
}

// ------------------------------------------------------------------ decision records (REC-04)

export const DECISION_STATUSES = ["proposed", "accepted", "rejected", "deprecated", "superseded"] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];
export const DECISION_STATUS_LABEL: Record<DecisionStatus, string> = {
  proposed: "Proposed",
  accepted: "Accepted",
  rejected: "Rejected",
  deprecated: "Deprecated",
  superseded: "Superseded",
};

/**
 * The shape of a decision. Each kind has a template (`DECISION_KIND_INFO`) and its own optional fields:
 * - choice: chose one option over others.
 * - conditional: "we would choose Q if X held; it does not, so A". The conditions become revisit triggers.
 * - deferred: not decided yet, to be decided by a date (`decideBy`).
 * - time-boxed: a known compromise accepted until a date (`expires`).
 * - policy: a rule that applies to many parts (`appliesTo`).
 * - reversal: replaces an earlier decision (`supersedes`).
 */
export const DECISION_KINDS = ["choice", "conditional", "deferred", "time-boxed", "policy", "reversal"] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];
export const DECISION_KIND_INFO: Record<DecisionKind, { label: string; hint: string }> = {
  choice: { label: "Choice", hint: "We chose one option over the others." },
  conditional: { label: "Conditional", hint: "We would choose another option if some conditions held. They do not, so we chose this. The conditions are watched." },
  deferred: { label: "Deferred", hint: "Not decided yet. Say what is missing and when it must be decided." },
  "time-boxed": { label: "Time-boxed", hint: "A known compromise, accepted until a date." },
  policy: { label: "Policy", hint: "A rule that applies to many parts of the system." },
  reversal: { label: "Reversal", hint: "Replaces an earlier decision." },
};

/** An option that was considered and not chosen. */
export interface DecisionAlternative {
  name: string;
  /** Why it is not chosen now. */
  whyNot: string;
  /** Conditions under which it would be chosen ("if we had a platform team"). */
  wouldChooseIf: string[];
  /** Any other text written under the option. */
  notes: string;
}

/** Something that, when it happens, means the decision should be looked at again. */
export interface DecisionTrigger {
  text: string;
  /** Marked as having happened. */
  met: boolean;
  /** The alternative it would favour (its name), or "". */
  alternative: string;
}

export interface DecisionSection {
  heading: string;
  body: string;
}

export const DECISION_LINK_KINDS = ["web", "code", "local"] as const;
/** web: an http or https page; code: a file in the repository (inside the code root, never hidden);
 *  local: a file on the reader's own computer (an absolute or `~/` path, kept as text; dp opens it in its default app only
 *  when a person asks and dp runs on that computer, POST /api/open-local, Wave 16b). */
export type DecisionLinkKind = (typeof DECISION_LINK_KINDS)[number];

/** One line of a decision's `## Links` section: `- [title](target) — note`. In the file the target is the
 *  URL (web), `code:path#L10-L20` (code) or `local:~/path` (local); here `target` has no `code:` or `local:`
 *  prefix and no line part. */
export interface DecisionLink {
  title: string;
  kind: DecisionLinkKind;
  target: string;
  /** Code links only: the lines (`#L10` is from 10 to 10). */
  lines?: { from: number; to: number };
  /** The text after " — ", or "". */
  note: string;
  /** Set only in a static export made with `--without local-paths`: a `local:` link whose `target` is the file name
   *  alone, the folders left out. Never stored, never sent by the server. */
  pathRemoved?: true;
}

/** A `#` line or blank line in a decision's front matter, kept so a rewrite writes it back (`frontMatter.ts`). Never shown. */
export interface DecisionMetaNote {
  after: string | null;
  text: string;
  earlier?: string[];
}

/** A decision record: one Markdown file `architecture/decisions/NNNN-slug.md`. */
export interface Decision {
  /** The four-digit number from the file name, e.g. "0007". */
  id: string;
  /** File name inside the decisions folder; kept when the title changes. */
  file: string;
  title: string;
  status: DecisionStatus;
  kind: DecisionKind;
  /** YYYY-MM-DD */
  date: string;
  deciders: string[];
  /** IDs of elements and relationships the decision is about. */
  affects: string[];
  /** IDs of decisions this one replaces / that replaced this one. */
  supersedes: string[];
  supersededBy: string[];
  tags: string[];
  /** YYYY-MM-DD or "": look at the decision again by then. */
  reviewBy: string;
  /** Deferred decisions: decide by then. */
  decideBy: string;
  /** Time-boxed decisions: the compromise ends then. */
  expires: string;
  /** Policies: what the rule applies to. */
  appliesTo: string;
  context: string;
  decision: string;
  alternatives: DecisionAlternative[];
  consequences: string;
  triggers: DecisionTrigger[];
  /** Sections with other headings, kept as written. */
  extra: DecisionSection[];
  /** Front matter keys this tool does not know, kept as written. */
  extraMeta: [string, string][];
  /** `## Links`: web pages, repository files and files on the reader's computer. */
  links: DecisionLink[];
  /** `## Attachments`: stored files and files on the reader's computer, in the order attached (src/core/decisions.ts has the
   *  line format). Absent when there are none. Changed only through `attachments` (an AttachmentChange) in a request. */
  attachments?: AttachmentRef[];
  /** `## Compliance`: how the decision is checked (free Markdown), or "". */
  compliance: string;
  /** `assumptions:`: IDs of the checklist items the decision rests on (`k-<10 hex>`). */
  assumptions: string[];
  /** `impacts:`: how many stars the decision should move a characteristic, each item as written (`Scalability:+1`; `readImpact`
   *  in src/shared/characteristics.ts reads one). */
  impacts: string[];
  /** The value of `impacts:` as written, when it is no list. Written back as it is until an edit sets `impacts`. */
  impactsRaw?: string;
  /** `proposed-by:`: who filed the proposed decision, or "". Set by the server only, never from a client's input. */
  proposedBy: string;
  /** `#` lines and blank lines of the front matter, written back on every rewrite. Not shown. */
  metaNotes: DecisionMetaNote[];
  /** Set when the file cannot be read; the file is then never rewritten. */
  error?: string;
  /** The file's text, kept only when it cannot be read (so a draft can still carry it). */
  raw?: string;
  /** Set by the server in API answers only (never stored, never in the file): the cited `assumptions` the checklist marks wrong. */
  assumptionsWrong?: string[];
}

/** What lists and the element panel show. */
export interface DecisionSummary {
  id: string;
  file: string;
  title: string;
  status: DecisionStatus;
  kind: DecisionKind;
  date: string;
  affects: string[];
  tags: string[];
  supersedes: string[];
  supersededBy: string[];
  reviewBy: string;
  decideBy: string;
  expires: string;
  triggers: { open: number; met: number };
  /** The cited assumptions the checklist marks `wrong` (computed for the answer, never stored). */
  assumptionsWrong: string[];
  error?: string;
}

/** Fields a client may send when creating or replacing a decision. `proposedBy` is not one of them: the
 *  server sets it (`createDecision`'s `proposedBy` option), and routes never take it from a request. Nor is the list of
 *  `attachments`: POST /api/decisions and PUT /api/decisions/:id take `attachments` as an AttachmentChange (what to attach
 *  and take off: `DecisionInput & { attachments?: AttachmentChange }`), so a client never sets who attached a file, when,
 *  or its type and size. */
export type DecisionInput = Partial<Omit<Decision, "id" | "file" | "error" | "raw" | "supersededBy" | "proposedBy" | "metaNotes" | "assumptionsWrong" | "attachments" | "impactsRaw">>;

// ------------------------------------------------------------------ comments (REC-01)

/** Longest text of a comment or reply (REC-01); the composer shows a hint when fewer than `COMMENT_HINT_LEFT` remain. */
export const COMMENT_MAX = 6000;
export const COMMENT_HINT_LEFT = 100;
/** Longest author name on a comment, reply or resolution (REC-01). */
export const AUTHOR_MAX = 80;
/** Longest answer to a checklist item (REC-05). */
export const ANSWER_MAX = 4000;
export const COMMENT_KINDS = ["comment", "idea", "question"] as const;
/** A note on the model: a remark, a suggestion for a change, or something to be answered. */
export type CommentKind = (typeof COMMENT_KINDS)[number];
export const COMMENT_KIND_LABEL: Record<CommentKind, string> = { comment: "Comment", idea: "Idea", question: "Question" };
/** What a thread is about: an element or relationship (by ID), or a whole diagram (by diagram key). */
export interface CommentTarget {
  type: "element" | "relationship" | "diagram";
  id: string;
}
export interface CommentReply {
  id: string;
  author: string;
  /** ISO 8601 time. */
  at: string;
  text: string;
  /** Files attached to the reply (at most ATTACHMENTS_PER_COMMENT), in the order attached; absent when none. */
  attachments?: AttachmentRef[];
}
/** A placed note anchored to a box or line on its diagram (REC-02): the object's ID and the note's offset from it, in canvas units. */
export interface CommentAnchor {
  id: string;
  dx: number;
  dy: number;
}
export interface CommentThread {
  id: string;
  kind: CommentKind;
  target: CommentTarget;
  /** The diagram the author was looking at (a hint for where to open it). */
  diagram: string | null;
  /** Only for a thread about a diagram: where its note sits on that diagram, in canvas units (not Structurizr units).
   *  The last point it was placed or moved to; with an `anchor`, the place to fall back to when that object is not on the diagram shown. */
  position?: { x: number; y: number };
  /** Only with a `position`: the box or line the note follows (REC-02). */
  anchor?: CommentAnchor;
  author: string;
  at: string;
  text: string;
  /** Files attached to the comment itself (at most ATTACHMENTS_PER_COMMENT), in the order attached; absent when none.
   *  Changed by its author or a holder of `comment.moderate`. */
  attachments?: AttachmentRef[];
  status: "open" | "resolved";
  resolvedBy?: string;
  resolvedAt?: string;
  replies: CommentReply[];
  /** Set by the server for the version shown: the target is not in it (deleted, or only in main or another draft). */
  missing?: boolean;
  /** Set with `missing`: "draft" when the target is still in the main model or an open draft (the UI's "Still in main or a draft"; a
   *  draft that deletes an object main still has files its threads here too), "deleted" when it is in none (REC-01). */
  missingIn?: "deleted" | "draft";
}
/** A file in `architecture/comments/` or `architecture/checklist/` (or the single file of an earlier dp) that dp
 *  could not read: nothing in it is shown, and dp will not write over it until a person fixes or removes it. */
export interface UnreadableFile {
  /** The path from the project folder, e.g. `architecture/comments/c-0123456789.json`. */
  file: string;
  /** Why it could not be read, in words. */
  reason: string;
}
/** A thread as an answer holds it. With a hidden target it has no `diagram`, `position`, `anchor` or `missing` either. */
export interface ShownThread extends Omit<CommentThread, "target"> {
  target: ShownTarget;
}
export interface CommentList {
  threads: ShownThread[];
  /** Present only when some comment file could not be read. */
  unreadable?: UnreadableFile[];
}

/** Comment counts that `dp check` prints (REC-01, Wave 34): information only, never a problem. */
export interface CommentCounts {
  open: number;
  resolved: number;
  /** Threads, open or resolved, about an object the main model does not have. */
  notInMain: number;
  /** Of `notInMain`, the threads whose object an open draft still has. */
  inDraftOnly: number;
  /**
   * The thread store's problems (the files the UI lists as "could not be read"): a file dp cannot read or use, a name dp
   * does not give, an old `comments.json` ignored beside the folder. Not counted above.
   */
  unreadable: number;
}

/** What `dp diff` counts between the thread files of two versions (REC-01, Wave 34). */
export interface CommentDiffCounts {
  /** Threads the newer version has and the older one does not. */
  newThreads: number;
  /** Replies the newer version has and the older one does not, those of new threads included. */
  newReplies: number;
}

// ------------------------------------------------------------------ notices (Wave 34, REC-01)

/** What a notice is about. Later waves add kinds through the source list in src/core/notices.ts. */
export type NoticeKind = "comment" | "draft-changed" | "draft-behind" | "decision" | "bmo" | "contract";

/** How a notice's `sig` shows that there is something new: a higher count, a later ISO time, or a different text. */
export type NoticeChange = "count" | "time" | "text";

/** What a notice opens. Never an element ID: a thread is named by its own ID. `finding`: the Findings page, at the finding with that ID. */
export type NoticeTarget = { type: "thread"; id: string } | { type: "draft"; id: string } | { type: "decision"; id: string } | { type: "checklist" } | { type: "finding"; id: string };

/** The newest news about one subject, for one person. Computed per request: the server stores nothing about who read what. */
export interface Notice {
  /** One notice per subject: `comment:<threadId>`, `draft-changed:<id>`, `draft-behind:<id>@<base>` (`<base>`: a hash of the draft's base copy, so a new subject after each rebase), `decision:<id>`, `bmo` or `contract:<findingId>`. */
  subject: string;
  kind: NoticeKind;
  /** An event: when the newest thing it reports happened or reached this server (ISO 8601, UTC). A state (something that holds now): null. */
  at: string | null;
  /** Changes, in the way `change` says, when there is something new to see. The browser keeps the `sig` it last saw. */
  sig: string;
  change: NoticeChange;
  /** One plain line. */
  text: string;
  target: NoticeTarget;
}

/** GET /api/notices: the person's notices in one project. Events newest first (at most 100), then the state notices. */
export interface NoticeList {
  /** The server's time (ISO 8601). The browser stores this, never its own clock. */
  now: string;
  /** The key the browser keeps "seen" under for this project: a hash of its folder. */
  scope: string;
  notices: Notice[];
  /** Event notices before the cap of 100. State notices are never capped. */
  total: number;
}

/** A notice as the home page needs it: enough to tell what is new. */
export type NoticeKey = Pick<Notice, "subject" | "kind" | "at" | "sig" | "change">;

/** GET /api/home/notices: one entry per project the person may open. A project that cannot be read is left out. */
export interface HomeNotices {
  now: string;
  projects: { id: string; scope: string; notices: NoticeKey[]; total: number }[];
}

// ------------------------------------------------------------------ attachments (Wave 16)

/**
 * What a stored file is. The server works it out from the file's bytes (src/core/attachments.ts); the type a client
 * claims is never used, and the file name's extension must agree with it.
 * - `png`, `jpeg`, `gif`, `webp`: an image, shown in the page.
 * - `pdf`: opened in a browser tab.
 * - `docx`, `xlsx`, `pptx`: an Office file without macros, downloaded.
 * - `text`: UTF-8 text uploaded as .txt, .md, .csv or .json, shown as plain text. One type for the four, because the same
 *   bytes are stored once (content-addressed): a file uploaded as notes.md and again as notes.txt is one stored file.
 * The id is what a reference stores as `type`; the store keeps the file as `<hash>.<ext>` (ATTACHMENT_TYPE_INFO).
 */
export const ATTACHMENT_TYPES = ["png", "jpeg", "gif", "webp", "pdf", "docx", "xlsx", "pptx", "text"] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];

/** How a type is stored, uploaded, served and opened. */
export interface AttachmentTypeInfo {
  /** The extension of its file in the store: `<hash>.<ext>`. */
  ext: string;
  /** The extensions a file name may end in for this type (lower case; compared without case). */
  names: readonly string[];
  /** The Content-Type it is served with. */
  mime: string;
  /** How the page opens it: shown in the page, a browser tab, a plain-text dialog, or a download. */
  opens: "image" | "pdf" | "text" | "download";
  /** In a sentence: "a PNG image". */
  label: string;
}

export const ATTACHMENT_TYPE_INFO: Readonly<Record<AttachmentType, AttachmentTypeInfo>> = {
  png: { ext: "png", names: ["png"], mime: "image/png", opens: "image", label: "a PNG image" },
  jpeg: { ext: "jpg", names: ["jpg", "jpeg"], mime: "image/jpeg", opens: "image", label: "a JPEG image" },
  gif: { ext: "gif", names: ["gif"], mime: "image/gif", opens: "image", label: "a GIF image" },
  webp: { ext: "webp", names: ["webp"], mime: "image/webp", opens: "image", label: "a WebP image" },
  pdf: { ext: "pdf", names: ["pdf"], mime: "application/pdf", opens: "pdf", label: "a PDF file" },
  docx: { ext: "docx", names: ["docx"], mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", opens: "download", label: "a Word document (.docx)" },
  xlsx: { ext: "xlsx", names: ["xlsx"], mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", opens: "download", label: "an Excel workbook (.xlsx)" },
  pptx: { ext: "pptx", names: ["pptx"], mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", opens: "download", label: "a PowerPoint presentation (.pptx)" },
  text: { ext: "txt", names: ["txt", "md", "csv", "json"], mime: "text/plain; charset=utf-8", opens: "text", label: "text" },
};

/** Largest file that can be attached: 10 MB (exactly 10 MB is accepted). */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
/** Largest total of a project's stored files: 500 MB. */
export const ATTACHMENT_PROJECT_MAX_BYTES = 500 * 1024 * 1024;
/** From this share of ATTACHMENT_PROJECT_MAX_BYTES on, the usage says the project is near its cap. */
export const ATTACHMENT_WARN_FRACTION = 0.8;
/** Longest file name of an attachment, in characters. */
export const ATTACHMENT_NAME_MAX = 200;

/** A reference to a file in the project's attachment store. The server sets `type`, `size`, `by` and `at`; `name` is the file
 *  name the person uploaded (what the page shows; the stored file is named by its hash). */
export interface StoredAttachment {
  /** The sha256 of the file's bytes, 64 lower-case hex digits. */
  hash: string;
  name: string;
  type: AttachmentType;
  /** Bytes. */
  size: number;
  /** Who attached it. */
  by: string;
  /** When (ISO 8601). */
  at: string;
}

/** A reference to a file on the reader's own computer (Wave 16b): its path only; dp never copies or uploads it. Where dp runs
 *  on that computer, a person may open it in its default app (POST /api/open-local) or have BMO read a text file once for
 *  one question (the `localFile` selector); nothing else reads it. */
export interface LocalAttachment {
  /** An absolute path, or one starting with `~/`. In a static export made with `--without local-paths`: the file name alone. */
  local: string;
  name: string;
  by: string;
  at: string;
  /** Set only in a static export made with `--without local-paths`: `local` is the file name alone, the folders left out.
   *  Never stored, never sent by the server. */
  pathRemoved?: true;
}

export type AttachmentRef = StoredAttachment | LocalAttachment;

/** A stored file's hash: its sha256, 64 lower-case hex digits. */
export const ATTACHMENT_HASH_RE = /^[0-9a-f]{64}$/;
/** Most attachments an element, a relationship, a diagram, a flow or a decision holds. */
export const ATTACHMENTS_PER_OBJECT = 50;
/** Most attachments a comment, or one reply, holds. */
export const ATTACHMENTS_PER_COMMENT = 10;

/**
 * One file to attach: a stored file by its hash, with the name to show (the file name it was uploaded under), or a file on
 * the reader's computer by its path (an absolute path or one starting with `~/`; `name` defaults to the path's last part).
 * The server adds `type` and `size` (from the store) and `by` and `at`: a client never sends them.
 */
export type AttachmentAdd = { hash: string; name: string } | { local: string; name?: string };

/**
 * A change to the attachments of one thing (`attachments` in a request body): what to attach and what to take off, never a
 * whole list. `remove` names entries by a stored file's hash or a local path; one that is not there is ignored, and so is an
 * `add` of a file already attached (the entry already there is kept). Removing comes first, then adding.
 * Sent to POST /api/elements/:id/attachments, /api/relationships/:id/attachments and /api/diagrams/:key/attachments, as
 * `attachments` in POST /api/decisions and PUT /api/decisions/:id, and as `attachments` in POST /api/comments,
 * POST /api/comments/:id/replies and PATCH /api/comments/:id. Attaching a stored file also needs `attach`.
 */
export interface AttachmentChange {
  add?: AttachmentAdd[];
  remove?: string[];
}

/** POST /api/elements/:id/attachments, /api/relationships/:id/attachments, /api/diagrams/:key/attachments: the list after the change. */
export interface AttachmentsAnswer {
  ok: true;
  attachments: AttachmentRef[];
}

/** One file in the store, as GET /api/attachments lists it. */
export interface AttachmentFile {
  hash: string;
  type: AttachmentType;
  size: number;
}

/** POST /api/attachments: the file as stored. `existed`: the same bytes were stored already (nothing new was written). */
export interface UploadAnswer {
  hash: string;
  /** The name sent, trimmed. */
  name: string;
  type: AttachmentType;
  size: number;
  existed: boolean;
  /** The project's stored files together after this upload, and the cap they may not pass. */
  projectBytes: number;
  capBytes: number;
  /** True from ATTACHMENT_WARN_FRACTION of the cap on. */
  nearCap: boolean;
}

/** GET /api/attachments: what the project's store holds, and which of its files nothing refers to. */
export interface AttachmentUsage {
  /** Every stored file, by hash. */
  files: AttachmentFile[];
  /** Bytes of the stored files together. */
  totalBytes: number;
  capBytes: number;
  /** True from ATTACHMENT_WARN_FRACTION of the cap on. */
  nearCap: boolean;
  /** Hashes of the stored files nothing refers to, in main, any open draft (or its base), a comment, a reference note or
   *  an undo or redo step of this server, and that were uploaded more than a day ago (a file uploaded since may be waiting
   *  for the comment, note or decision it is for to be saved): what POST /api/attachments/remove-unused removes. */
  unused: string[];
  /** Hashes the version shown (with the comments and the reference notes) refers to that the store does not hold: not
   *  pulled yet, or removed by hand. */
  missing: string[];
  /** For a person with a rule: the files, the bytes and the lists are of what they see. */
  partial?: true;
}

/** POST /api/attachments/remove-unused: the hashes of the files removed. */
export interface RemoveUnusedAnswer {
  removed: string[];
}

/**
 * GET and PUT /api/attachments/open-types (Wave 16b, SEC-03): which types a file on this computer opens as here. Lower-case
 * extensions without the dot. A type on `never` is never opened, whatever a list says, and cannot be added.
 */
export interface OpenTypes {
  /** Built in: documents and images. */
  builtIn: string[];
  /** Never opened (programs, scripts, shortcuts, web pages and markup, macro-enabled Office files, archives, certificates). */
  never: string[];
  /** The types the project's `.dp/open-types.json` adds (sorted), whether or not they count here. */
  added: string[];
  /** True when the added types count on this computer: there are none, or dp saved this list here itself. */
  accepted: boolean;
  /** Why the added types do not count, or why their file cannot be used; null when all is well. */
  problem: string | null;
  /** True when this request may open files on this computer (dp runs here, from this browser: one project, not a hub). */
  canOpen: boolean;
  /** True when this request may also change the added types (`canOpen` and the right to manage people). */
  canSave: boolean;
}

/** PUT /api/attachments/open-types (`people.manage`): the whole list of added types. Each is trimmed, a leading "." dropped
 *  and lower case; a built-in type or a repeat is dropped; a type on the never list is refused. At most 50. */
export interface OpenTypesInput {
  added: string[];
}

/**
 * GET and PUT /api/code/dot-paths (Wave 5b, SEC-02): the files and folders whose name starts with a dot that dp may read as
 * code. They are read only: their text is always shown masked, and dp never writes, plans or opens one. An entry that ends in
 * "/" is a folder, any other is a file.
 */
export interface DotPaths {
  /** Built in, the same on every computer: `.github/` at the top of the code folder, and file names that count in any folder. */
  builtIn: string[];
  /** Never readable, whatever a list says (`.git`, `.dp`, `.env`, credentials and shell histories). */
  never: string[];
  /** The entries the project's `.dp/dot-paths.json` adds (sorted), whether or not they count here. */
  added: string[];
  /** True when the added entries count on this computer: there are none, or dp saved this list here itself. */
  accepted: boolean;
  /** Why the added entries do not count, or why their file cannot be used; null when all is well. Never a path outside the project. */
  problem: string | null;
  /** True when this request may change the added entries (the right to manage people, on a server that is not read-only). */
  canSave: boolean;
}

/** PUT /api/code/dot-paths (`people.manage`): the whole list of added entries, each relative to the code folder. A repeat or a
 *  built-in entry is dropped; an entry on the never list, with a wildcard, or whose first name has no dot is refused. At most 50. */
export interface DotPathsInput {
  added: string[];
}

/**
 * POST /api/open-local (`open`, header `X-DP-Open: 1`): open a file a local reference names in its default app. `path` is
 * the path exactly as a reference stores it (a `{local}` attachment of an object, a view, a comment, a reply or a decision,
 * or a decision's `local:` link) in the version the request shows. POST /api/code/open-local takes the same body with
 * `path` relative to the code root, and opens the code folder's file in the text editor. Both answer `{ok: true}`.
 */
export interface OpenLocalInput {
  path: string;
}

/**
 * GET /api/code/file: a code file as the version shown has it. On main the code folder's file, never saved from here (Wave
 * 16b, item 13: code edits are planned in a draft and written when the draft is applied); in a draft the planned edit when
 * there is one, else the code folder's file; at a git ref the file in that commit.
 */
export interface CodeFile {
  path: string;
  content: string;
  /** The version a save sends back: the file's modification time in seconds (0 at a git ref, and for a `masked` file: neither can be saved). */
  mtime: number;
  /** In a draft: the planned edit of this file, if any. */
  planned: "added" | "changed" | "deleted" | null;
  /** True when the file cannot be saved from here: always on main and at a git ref; in a draft for someone who cannot change it. */
  readOnly: boolean;
  /**
   * In a draft, for a file with a planned edit (Wave 16b): the code folder's file as it is now, to compare with the plan;
   * null when it is not there (a planned new file), cannot be read as text, or there is no code folder to read it from. Absent for a file with no planned edit, on main
   * and at a git ref.
   */
  original?: { content: string; mtime: number } | null;
  /** True for a file under a path that starts with a dot (Wave 5b, SEC-02): `content` has its secret values masked, and the file is read only in every version. Absent otherwise. */
  masked?: true;
}

// ------------------------------------------------------------------ what dp finds in code by pattern (Wave 5b, COD-03, COD-06)

/** Said wherever dp shows what its patterns found: the code diagram, a highlighted file, the Import page and the coding plan. */
export const CODE_COVERAGE = "Found by pattern. Imports built at run time, injected dependencies and generated code are not seen.";

/** The most imports with several matches a diagram or the scan's evidence lists. */
export const AMBIGUOUS_MAX = 20;
/** The most matching files listed for one such import. */
export const AMBIGUOUS_CANDIDATES_MAX = 20;

/** An import that matches more than one file of the code folder: dp does not guess, so it draws no line for it. */
export interface AmbiguousImport {
  /** The file the import is in, relative to the code root. */
  file: string;
  line: number;
  /** What is imported, as the file has it, without quotes (at most 200 characters). */
  spec: string;
  /** The files it matches, sorted (at most AMBIGUOUS_CANDIDATES_MAX). */
  candidates: string[];
  /** How many files it matches in all. */
  matches: number;
}

/** Files of one language, for the element's code (a file dp has no language for is not counted). */
export interface LanguageCount {
  /** The language's name as shown ("TypeScript"). */
  language: string;
  files: number;
}

// ------------------------------------------------------------------ the checklist (REC-05)

/** A thing to do, a question to answer, or an assumption to confirm or correct. */
export const CHECKLIST_KINDS = ["task", "question", "assumption"] as const;
export type ChecklistKind = (typeof CHECKLIST_KINDS)[number];
export const CHECKLIST_KIND_LABEL: Record<ChecklistKind, string> = { task: "Task", question: "Question", assumption: "Assumption" };
/** `skipped`: does not apply, or nobody knows; it no longer counts as open. */
/** `wrong` is for assumptions only: the assumption did not hold (REC-05). It is not done; the decisions that cite it need a look. */
export const CHECKLIST_STATUSES = ["open", "done", "skipped", "wrong"] as const;
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];
/** Where an item came from: typed by a person, a starter list, or the questions and assumptions of an import file. */
export type ChecklistSource = "person" | "starter" | "bmo";

/** What dp can check itself; an item with a rule ticks itself while the rule passes (src/core/rules/checklist.ts). */
export const CHECKLIST_RULES = [
  "people",
  "containers",
  "descriptions",
  "technology",
  "labels",
  "code-paths",
  "decisions",
  "flows",
  "model-errors",
  "intake",
  "scan",
  "level-c1",
  "level-c2",
  "level-c3",
  "review",
  "unmapped",
] as const;
export type ChecklistRule = (typeof CHECKLIST_RULES)[number];

/** The result of a rule for the version shown. `ids`: the elements and relationships that fail it (at most 50). */
export interface ChecklistCheck {
  passing: boolean;
  count: number;
  detail: string;
  ids: string[];
}

export interface ChecklistItem {
  id: string;
  kind: ChecklistKind;
  /** The heading it is listed under. */
  section: string;
  text: string;
  /** For an item with a rule, the status shown: done while the rule passes (unless skipped), open while it fails. */
  status: ChecklistStatus;
  /** What a person wrote: the answer to a question, a correction of an assumption, a note on a task. */
  answer?: string;
  answeredBy?: string;
  answeredAt?: string;
  /** What it is about, when it is about one object or diagram. */
  target?: CommentTarget;
  rule?: ChecklistRule;
  source: ChecklistSource;
  /** Starter items: the key in the starter lists (adding a list again skips the keys already there). */
  starter?: string;
  /** BMO items: the import draft whose file asked it. */
  draft?: string;
  /** Set on a row of a design review (Wave 31), and only there: which review it belongs to and where its text comes from. */
  review?: DesignReviewOfRow;
  /** Review rows: the person's answer, one of REVIEW_VERDICTS, or a word of a newer dp (kept, shown as it is). A row is done exactly while it has one; its note is `answer`. */
  verdict?: string;
  verdictBy?: string;
  verdictAt?: string;
  /** Review rows: the ID of the comment thread the row was turned into. */
  comment?: string;
  /** An open task made with "Follow up" on a review row: the ID of that row. */
  followUpOf?: string;
  author: string;
  at: string;
  doneBy?: string;
  doneAt?: string;
  /** Set by the server for the version shown: the rule's result. */
  check?: ChecklistCheck;
  /** Set by the server for the version shown: the target is not in it. */
  missing?: boolean;
  /** Assumptions only, set by the server for the version shown: the IDs of the decisions that cite it (`assumptions:`). */
  citedBy?: string[];
}

// ---- a design review by hand (REC-05, Wave 31): rows on the checklist, each answered by a person

/** What a person answers on a row. Each row names a problem to look for, so `present` always means something to act on. */
export const REVIEW_VERDICTS = ["present", "possible", "not-found", "cannot-tell"] as const;
export type DesignReviewVerdict = (typeof REVIEW_VERDICTS)[number];
export const REVIEW_VERDICT_LABEL: Record<DesignReviewVerdict, string> = { present: "Present", possible: "Possible", "not-found": "Not found", "cannot-tell": "Can't tell" };
export const isDesignReviewVerdict = (v: unknown): v is DesignReviewVerdict => REVIEW_VERDICTS.includes(v as DesignReviewVerdict);
/** The word for a stored verdict; a verdict of a newer dp stands as it is. */
export const verdictLabel = (v: string): string => (isDesignReviewVerdict(v) ? REVIEW_VERDICT_LABEL[v] : v);
/** Whether a row with this verdict can be turned into a comment or followed up: not before it is answered, and not when nothing was found. */
export const canActOn = (verdict: string | undefined): boolean => verdict !== undefined && verdict !== "not-found";

/** Where the rows of a review come from: dp's own "Design review" list, a reference note, an open finding, a rule, an accepted decision (Wave 11). */
export const REVIEW_SOURCES = ["list", "note", "finding", "rule", "decision"] as const;
export type DesignReviewSource = (typeof REVIEW_SOURCES)[number];

/** Most rows of one review. */
export const REVIEW_ROWS_MAX = 200;

/** The `review` of a row: the same `id`, `scope` and `draft` on every row of one review. */
export interface DesignReviewOfRow {
  /** `r-` and 10 hex digits. */
  id: string;
  /** What is reviewed: the project, a software system or a container. */
  scope: ObjectTarget;
  /** The draft that is reviewed; absent: the main model. */
  draft?: { id: string; title: string };
  /** `type`: one of REVIEW_SOURCES, or a word of a newer dp. `id`: the key in the list, the slug of the note, the ID of the finding or of the rule, the number of the decision. */
  from: { type: string; id: string };
  /** The elements the row's text names (a finding's title), so that hiding by role can hide the row (Wave 19). */
  elements?: string[];
}

/**
 * Whether the version shown is the one a review is about. `here`: yes, it can be answered. `main` / `draft`: it is about the main
 * model / a draft that is still open: open that version to answer it. `gone`: its draft was applied or discarded, so it is a record.
 */
export type DesignReviewWhere = "here" | "main" | "draft" | "gone";

/** One review as the checklist lists it. */
export interface DesignReviewSummary {
  id: string;
  scope: ObjectTarget;
  /** The scope in words, in the version shown: "The whole model" or the element's name; its ID when `missing`. */
  name: string;
  /** The scope is not in the version shown. */
  missing?: boolean;
  draft?: { id: string; title: string };
  where: DesignReviewWhere;
  /** Who started it, and when. */
  author: string;
  at: string;
  /** Rows; `answered` have a verdict, `skipped` do not apply. The rest is open. */
  total: number;
  answered: number;
  skipped: number;
  /** How many rows have each verdict; a verdict of a newer dp counts in `answered` only. */
  verdicts: Record<DesignReviewVerdict, number>;
}

/**
 * What dp says about a row, beside the person's verdict; neither changes the other.
 * `found`: something open; `acknowledged`: all it found is acknowledged; `clear`: looked at everything and found nothing;
 * `gone`: the finding the row is about is no longer there; `not-checked`: found nothing, but could not look at everything (`reasons`);
 * `switched-off`: the project switched the rule off; `none`: dp has no check for this.
 */
export type DesignReviewCheckState = "found" | "acknowledged" | "clear" | "gone" | "not-checked" | "switched-off" | "none";

/** Most findings an answer holds for one row; past them `more` says how many. */
export const REVIEW_FINDINGS_MAX = 20;

export interface DesignReviewCheck {
  state: DesignReviewCheckState;
  /** What dp found in the scope, open ones first, at most REVIEW_FINDINGS_MAX. */
  findings: Finding[];
  /** The IDs of those that are about something outside the scope and only name what is in it: after the others, and no word on the scope itself. */
  outside?: string[];
  more: number;
  /** What could not be checked, in sentences; also when something was found. */
  reasons: string[];
  /** The rules behind the row. `on`: the project has it on. `review-only`: it is off in the project and ran for this review only, so its findings cannot be acknowledged. `switched-off`: a person switched it off, so it did not run. */
  rules: { id: string; state: "on" | "review-only" | "switched-off" }[];
}

export interface DesignReviewRow {
  /** The row as the checklist holds it (`missing`: its target is not in the version shown). */
  item: ChecklistItem;
  /** Where its text comes from, in words: the topic of a list row, the title of a note or of a rule; null when a note is gone. */
  source: string | null;
  /** What to look for, as Markdown: the signs of a note, the explanation of a rule, dp's hint for a list row; empty when there is none. */
  look: string;
  /** The reference note to open: of a note row, or the note a rule names, when it is in the library. */
  note?: { slug: string; scope: ReferenceScope };
  /** The decision to open, of a row about one that the version shown has (Wave 11). `accepted`: still so, in that version. */
  decision?: { id: string; title: string; accepted: boolean };
  dp: DesignReviewCheck;
  /** The tasks made from it with "Follow up" that are still on the checklist. */
  followUps: ChecklistItem[];
  /** The comment it was turned into; `deleted` when the thread is no longer there. */
  thread?: { id: string; status: "open" | "resolved" | "deleted" };
}

/** `GET /api/reviews/:id` and `POST /api/reviews`. */
export interface DesignReviewResponse {
  review: DesignReviewSummary;
  rows: DesignReviewRow[];
}

/** `GET /api/reviews/choices?scope=ID` (no `scope`: the project): what a review of that scope can be made of, in the version shown. */
export interface DesignReviewChoices {
  scope: ObjectTarget;
  name: string;
  list: { key: string; topic: string; text: string }[];
  /** `check`: "Pre-selected for review". A project's note stands for the hub's note of the same slug. */
  notes: { slug: string; title: string; kind: ReferenceKind; check: boolean; summary: string; scope: ReferenceScope }[];
  /** The open findings in the scope, the most serious first, at most REVIEW_ROWS_MAX. */
  findings: { id: string; rule: string; title: string; severity: FindingSeverity }[];
  moreFindings: number;
  /** Every rule that can be a row, in the order of the table (`shared/rules.ts`); `text` is what the row will say. */
  rules: { id: string; title: string; text: string; state: "on" | "review-only" | "switched-off" }[];
  /** The accepted decisions about the scope or something in it, by number; for the project every accepted one (Wave 11). `rules`: those its Compliance section names. */
  decisions: { id: string; title: string; text: string; rules: string[] }[];
}

/** `POST /api/reviews`. The draft is the one the request shows (`X-DP-Model`), never a field. The texts of the rows are the server's. */
export interface DesignReviewRequest {
  scope: ObjectTarget;
  /** Add the "Design review" list. */
  list: boolean;
  /** Slugs, finding IDs and rule IDs, as `DesignReviewChoices` gave them. */
  notes: string[];
  findings: string[];
  rules: string[];
  /** Decision numbers (Wave 11); left out: none. */
  decisions?: string[];
}

/**
 * `GET /api/decisions/compliance` (Wave 11, REC-04): what dp's own checks say about the accepted decisions of the version shown whose
 * Compliance section names a rule. Computed at each request, never stored, no LLM. `dp.state` `found`: possibly violated. `clear`: the
 * rules found nothing on what the decision is about, which does not say that the decision holds. A decision that names no rule is not listed.
 */
export interface DecisionComplianceResponse {
  decisions: { id: string; rules: string[]; dp: DesignReviewCheck }[];
}

/** `POST /api/checklist/:id/comment`: the row, now with its thread, and the thread. */
export interface DesignReviewCommentResponse {
  item: ChecklistItem;
  thread: CommentThread;
}

export interface ChecklistStarter {
  id: string;
  title: string;
  description: string;
  /** How many of its items are already on the checklist. */
  added: number;
  total: number;
}

export interface ChecklistResponse {
  /** Every item, the rows of design reviews too (those with `review`). */
  items: ChecklistItem[];
  starters: ChecklistStarter[];
  /** The design reviews, the newest first. */
  reviews: DesignReviewSummary[];
  /** The counts leave the rows of design reviews out: a review has its own progress. */
  summary: {
    open: number;
    done: number;
    skipped: number;
    /** Assumptions marked wrong (not done, not counted in `done`). */
    wrong: number;
    total: number;
    /** Open questions and assumptions from BMO. */
    fromBmo: number;
  };
  /** Present only when some checklist file could not be read. */
  unreadable?: UnreadableFile[];
}

export interface AppState {
  workspace: { name: string; description: string };
  root: string;
  /** The code folder, or null when there is none to read (`codeOff`). */
  codeRoot: string | null;
  /** Why there is no code to read, as a sentence (HUB-04). Not there while the code folder can be used. */
  codeOff?: string;
  elements: ElementSummary[];
  relationships: Relationship[];
  /** Set for a hub's shared catalog, whose boxes are not expected to have a line, so that dp does not look for the ones without (`c4/unconnected`). */
  noLinesExpected?: true;
  diagrams: DiagramInfo[];
  /** The keys of the pinned diagrams and flows (HUB-03) that this version has, in the order of `diagrams` and then of `flows`. */
  pinned: string[];
  tagGroups: TagGroup[];
  characteristics: CharacteristicDef[];
  costSettings: CostSettings;
  /** Which rules run on this version (MOD-20): the presets that are on and what was changed of single rules. */
  rulesSettings: RulesSettings;
  lenses: Lens[];
  /** Lens to start in when the browser has no saved choice. With sign-in: the role's `defaultLens` ("architect" when that
   *  lens does not exist). Without: "architect" while the model has no containers, else "engineer". */
  defaultLens: string;
  flows: Flow[];
  /** Decision records of the shown version, by number. */
  decisions: DecisionSummary[];
  /** While a draft is shown: its Deprecated marks on elements that the draft and its copy of main have. Not there: none. It does not change `version`. */
  deprecated?: DeprecatedMark[];
  /** The server's day (YYYY-MM-DD): the one clock for what needs a look, here and on the home page. */
  today: string;
  loadErrors: string[];
  enums: Enums;
  technologies: string[];
  styles: Record<string, Style>;
  sections: Section[];
  canUndo: boolean;
  canRedo: boolean;
  /** Which of the two would take a step that is the apply of a draft, for a person who may not apply drafts: the server refuses it (DRF-01). */
  stepNeedsApply?: ("undo" | "redo")[];
  /** On main, for a person who may apply drafts and sees the whole project: an apply that cannot be undone any more. It stays until dp is stopped, so the page says it once. */
  lostApply?: LostApply;
  /** `!can.editThis`: true for git versions, a --read-only server, and versions the user's role cannot change. */
  readOnly: boolean;
  /** The server was started with --read-only: nobody can change anything, signed in or not. */
  readOnlyServer: boolean;
  /** The signed-in user (null when sign-in is off). */
  me: SessionUser | null;
  loginRequired: boolean;
  can: Permissions;
  /** The permissions the request's user holds in this project (project and hub ones; a --read-only server leaves only
   *  `open` and `bmo.run`), in the order of PERMISSION_INFO. Sign-in off: every permission. */
  permissions: Permission[];
  /** The model shown: "main", "draft:<id>" or "ref:<git ref>" (read-only). */
  model: { ref: string; title: string };
  /** Changes whenever the shown model (or the one it is compared with) is edited or changed on disk;
   *  positions and layouts included, which the rest of this summary does not show. */
  version: string;
  /** The version of the dp that answers. Not in a static export. */
  dp?: string;
  drafts: DraftInfo[];
  /** Set when the model is compared with another version (overlay "Changes"). */
  compare: { against: string; title: string; summary: ChangeSummary } | null;
  /** Null when the model folder is not in a git repository. */
  git: { branch: string | null; refs: string[] } | null;
  /** Set when the person's role has a "Cannot see" list (SEC-04), whether or not it hides anything now: this answer is the model without those parts. */
  partial?: PartialView;
  /**
   * With sign-in on, for a person who sees everything, while a role of the project has a "Cannot see" list: who does not see what (SEC-08). A
   * person with a list of their own never gets it: it would tell them that others have one, and what it is about.
   */
  audience?: Audience;
}

/** What a person with a rule is told of what is left out: that it is, and where a mark stands. Never what, how much or which way. */
export interface PartialView {
  /** The name of the role. */
  role: string;
  /** Visible elements with a line to a part the person cannot see. */
  elements: string[];
  /** Flows (keys) with steps the person cannot see. */
  flows: string[];
}

/** Who sees a thing, for the one symbol that says it (SEC-08): everyone who can open the project, only some of the roles, or only the person who looks. */
export type SeenBy = "anyone" | "some" | "you";

/** Which roles do not see which parts of the version shown. */
export interface Audience {
  /** The roles that open the project (they hold `open`), in the order of their definitions. */
  roles: { id: string; name: string }[];
  /** By element ID: the roles (IDs) whose "Cannot see" list hides it, itself or what it is inside. An element that is not here is for everyone who can open the project. A line is here, by its ID, only where no end of it says so: one that a draft moved away from what main hides. */
  hidden: Record<string, string[]>;
}

// ------------------------------------------------------------------ planned change (Stage C)

// ---- contracts (Wave 13): the file that says what a service sends or takes, and who has checked it

/** The kinds of contract this version reads. A stored entry of another kind is kept, and reported as one it cannot read. */
export const CONTRACT_KINDS = ["openapi", "jsonschema", "sample"] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];

/** What a contract describes: what a service answers, what it takes, what it publishes, or the data it writes. */
export const CONTRACT_DIRECTIONS = ["response", "request", "message", "data"] as const;
export type ContractDirection = (typeof CONTRACT_DIRECTIONS)[number];

/** The most contracts on one relationship. */
export const CONTRACTS_MAX = 12;
/** The most marks ("checked") on one relationship. */
export const CONTRACT_MARKS_MAX = 60;
/** The most fields a mark keeps, and the longest path of one, in characters. */
export const CONTRACT_FIELDS_MAX = 200;
export const CONTRACT_FIELD_PATH_MAX = 200;
/** The longest JSON pointer of a contract, in characters. */
export const CONTRACT_POINTER_MAX = 500;

/** One entry of `dp.contract` on a relationship (src/core/contractData.ts). */
export interface ContractRef {
  /** One of CONTRACT_KINDS, or a kind that a newer dp wrote. */
  kind: string;
  /** A JSON file, relative to the code folder. Without one (`sample` only) the sample is the relationship's own `dp.example`. */
  file?: string;
  /** A JSON pointer into the file. Without one: the whole schema, or for `openapi` the operations that the endpoints of a line name. */
  pointer?: string;
  /** Without one (`openapi`, `sample`): requests and responses. */
  direction?: ContractDirection;
}

/** The fields of one operation, message or schema: by part ("request body", "response 200", "message"), then by path ("items[].id"), the JSON type, with "!" at the end when it is required. "?": a place dp does not compare field by field. */
export type ContractFields = Record<string, Record<string, string>>;

/** One entry of `dp.contract.seen` on a consumer's relationship: what one operation, message or schema was when somebody checked it. `pointer` is always the resolved one. */
export interface ContractMark {
  kind: string;
  file?: string;
  pointer?: string;
  direction?: ContractDirection;
  /** Only for a sample without a file: the relationship whose `dp.example` it is. */
  line?: string;
  /** `<version of the form>:<sha256 of the canonical form>`. */
  hash: string;
  fields?: ContractFields;
  /** Fields were left out, because there are too many. */
  cut?: true;
  /** Who checked it; set by the server, absent when not known. */
  by?: string;
  /** YYYY-MM-DD, set by the server (UTC). */
  date: string;
}

/** A difference that breaks a consumer. */
export interface ContractChange {
  kind: "removed-field" | "type-changed" | "now-required" | "removed-operation";
  /** "" for a removed operation. */
  part: string;
  path: string;
  before?: string;
  after?: string;
}

/**
 * `unchecked`: nobody marked it as checked; `same`: as it was then; `changed`: different, impact unknown; `breaking`: different, with at
 * least one change that breaks; `unreadable`: dp cannot make sense of the file; `not-checked`: dp could not look (no code folder, a closed file).
 */
export type ContractState = "unchecked" | "same" | "changed" | "breaking" | "unreadable" | "not-checked";

/** One operation, message or schema of a contract, as one consumer's relationship sees it. */
export interface ContractItem {
  /** Names the item in `POST /api/contracts/checked`; the same on every run. */
  id: string;
  /** What it is in words: "POST /api/payments", or the name of the data. */
  what: string;
  consumer: { elementId: string; name: string; relationshipId: string };
  state: ContractState;
  /** The fingerprint now, to send back with a mark; "gone" for an operation that is not in the file any more, null when it cannot be told. */
  hash: string | null;
  /** One answer holds at most 100,000 of them, over all its items; `text` counts them all. */
  changes: ContractChange[];
  /** The changes, or why dp cannot tell, in words. */
  text: string;
  checked: { by?: string; date: string } | null;
  /** The finding about it, when there is one (`Finding.id`), and whether somebody acknowledged that one. */
  finding: string | null;
  acknowledged: boolean;
}

/** One contract on the relationship that carries it, with everybody who reads what it describes. */
export interface ContractRow {
  relationshipId: string;
  ref: ContractRef;
  /** Whose output or input it is: the service that is called, or those that publish or write. */
  producers: { id: string; name: string }[];
  items: ContractItem[];
  /** Relationships that may use it, where the model does not say: no endpoints, no data letters, or an end at a whole system. */
  cannotTell: number;
  /** Why dp cannot use the contract, or a part of it, each with the finding that says so (null when dp may not look, or the rule is off). */
  problems: { text: string; finding: string | null; acknowledged: boolean }[];
}

/** `GET /api/contracts`: the contracts of the version shown, in the order of the model's relationships. */
export interface ContractsResponse {
  contracts: ContractRow[];
  /** Why no file was looked at, or null. */
  notChecked: string | null;
}

/** Who should hear of a change to the model, or to a contract file, between two versions (src/core/impact.ts). */
export interface ConsumersToTell {
  producerId: string;
  producer: string;
  /** What changed: "POST /api/payments", or the name of the data. */
  what: string;
  /** How, in a few words. */
  why: string;
  consumers: { id: string; name: string; relationshipId: string }[];
  /** Relationships that may use it, where the model does not say. */
  cannotTell?: number;
}

/** Who should hear of the changes between two versions, as a part of an answer. */
export interface WhoToTell {
  /** Left out when nobody should. */
  consumersToTell?: ConsumersToTell[];
  /** dp stopped before it had compared every contract, so somebody can be missing. */
  consumersCut?: true;
}

/** `GET /api/changes`: the changes, and who should hear of them. */
export interface ChangesResponse extends ChangeSet, WhoToTell {}

// ---- findings and acknowledgements (Wave 6): one shape for everything a check says "needs a look"

/** error: also a problem of `dp check`, and it cannot be acknowledged. warning: fails `dp check --strict` until acknowledged. info: never fails. */
export type FindingSeverity = "info" | "warning" | "error";
/** How sure the check is: computed (a rule on the model or the code), approximate, heuristic (a guess worth a look), proposed (by BMO). */
export type FindingClass = "computed" | "approximate" | "heuristic" | "proposed";
/** What the check could tell. The checks dp has now are always "found"; checks that compare the model with something else use all three. */
export type FindingOutcome = "found" | "not-found" | "not-checkable";

/** What a finding rests on: a file (relative to the code folder, or `architecture/...` for a stored file), a model element by ID, or a fact in words. */
export interface FindingEvidence {
  path?: string;
  lines?: { from: number; to: number };
  element?: string;
  fact?: string;
}

/** Longest reason of an acknowledgement, in characters. */
export const ACK_REASON_MAX = 1000;
/** Most acknowledgements on one element, relationship or diagram, or on the project. */
export const ACKS_PER_OBJECT = 200;

/** "Seen, and here is why it is fine": one entry of `dp.acks` on the object the finding is about (src/core/ackData.ts). Model data: it goes through drafts, undo, diffs and merges. */
export interface Acknowledgement {
  /** The ID of the finding (`Finding.id`). */
  finding: string;
  /** The person's own words, 1 to ACK_REASON_MAX characters; line breaks are kept. */
  reason: string;
  /** Who acknowledged it; set by the server, absent when not known. */
  by?: string;
  /** YYYY-MM-DD, set by the server (UTC). */
  date: string;
}

/** Something a check says about one object of the model, or about the project (src/core/findings.ts). No text of it holds an absolute path. */
export interface Finding {
  /** `<rule>:<target half>-<facts half>`: the same on every run while the rule, the target and its key facts are the same (src/core/ackData.ts). */
  id: string;
  /** Which check made it, e.g. "code/path-missing" (`RULES` in src/shared/rules.ts). */
  rule: string;
  target: ObjectTarget;
  severity: FindingSeverity;
  class: FindingClass;
  outcome: FindingOutcome;
  title: string;
  detail: string;
  /** Names, by `element`, every element whose name the title or the detail shows (hiding by role reads the target and this). */
  evidence: FindingEvidence[];
  /** What the check could not see, one sentence each. */
  couldNotCheck?: string[];
  acknowledged?: { reason: string; by?: string; date: string };
}

/** An acknowledgement whose finding is gone, although its check ran: it can be cleared. `target` is the object that holds it. */
export interface StaleAcknowledgement extends Acknowledgement {
  rule: string;
  target: ObjectTarget;
}

/** The most open findings of one rule that an answer holds in full: the page asks after every edit, and a large model can have thousands of empty fields. */
export const FINDINGS_PER_RULE = 100;

/** `GET /api/findings`: the findings of the version shown, by severity, then target name, then rule. */
export interface FindingsResponse {
  /** Every acknowledged finding, and of each rule the first FINDINGS_PER_RULE open ones. */
  findings: Finding[];
  /** The open findings past those, by rule: only what each is about, so counts and the overlay stay right. Present only when there are some. */
  more?: { rule: string; severity: FindingSeverity; targets: ObjectTarget[] }[];
  stale: StaleAcknowledgement[];
  /** Checks that did not run, or not on everything (then what the rest gave is listed), and why. No acknowledgement of theirs is called stale. */
  notChecked: { rules: string[]; reason: string }[];
}

// ---- model metrics (Wave 7, COD-12): how the parts depend on each other, computed from the model's relationships

/** The levels that are measured. A person is on none of them, but counts for the others. */
export const METRIC_LEVELS = ["system", "container", "component"] as const;
export type MetricLevel = (typeof METRIC_LEVELS)[number];

/** The figures of one element, on the diagram where it is one of the parts (src/core/metrics.ts says how each is counted). */
export interface MetricRow {
  id: string;
  /** Afferent coupling: how many boxes there have a line to it. */
  ca: number;
  /** Efferent coupling: how many boxes there it has a line to. */
  ce: number;
  /** ce ÷ (ca + ce), 0 to 1; null when both are 0. */
  instability: number | null;
  /** How many relationships of the model these figures come from. */
  lines: number;
  /** The cycle it is in (`MetricCycle.id`), or null. */
  cycle: string | null;
}

/** Boxes of one diagram that each get to every other one over its lines. No person is among them. */
export interface MetricCycle {
  /** `<diagram key>:<ID of its first member>`. */
  id: string;
  /** The diagram that draws it. */
  diagram: string;
  /** Element IDs, sorted. */
  members: string[];
  /** The members that are no part of what the diagram is about, sorted: another system or container, one box for everything in it, so the loop may not close inside it. */
  outside: string[];
}

export interface LevelMetrics {
  /** Relationships of the model that count for at least one element of the level. */
  lines: number;
  /** One per element of the level, in the order of the model. */
  rows: MetricRow[];
  cycles: MetricCycle[];
}

/** An element whose figures explain the formulas, with the boxes that were counted (element IDs, in the order of the model). */
export interface MetricExample {
  id: string;
  dependents: string[];
  dependsOn: string[];
}

/** What an element had in the version compared with. */
export interface MetricBefore {
  ca: number;
  ce: number;
  instability: number | null;
  /** How many members its cycle had; 0: it was in none. */
  cycle: number;
  /** The cycle had as many members as now, but others. */
  otherCycle?: true;
}

/** `GET /api/metrics`: the figures of the version shown. */
export interface MetricsResponse {
  levels: Record<MetricLevel, LevelMetrics>;
  /** Per level the element with the most lines both ways; null when no element has both. */
  examples: Record<MetricLevel, MetricExample | null>;
  /** With a version to compare with: the elements whose figures are others there (`was` null: it was not there). */
  before: { title: string; changed: { id: string; was: MetricBefore | null }[] } | null;
  /** Why there are no figures, or none to compare with: the model has a problem that must be fixed first. */
  problem?: string;
}

// ---- the characteristics table (Wave 9, MOD-14): needed and current stars of each part, computed from the model and its decisions

/** A decision that expects to move a characteristic of some part. Only proposed and accepted ones are listed. */
export interface CharacteristicDecision {
  id: string;
  /** Its file name, which tells it apart: two decision files can have one number until somebody renumbers them. */
  file: string;
  title: string;
  status: DecisionStatus;
  /** It is proposed, or new or changed against the version compared with: its expected change is still to come, or is this version's. */
  expected: boolean;
}

/** What a row had in the version compared with; the target may be inherited there. */
export interface CharacteristicBefore {
  rating?: number;
  target?: number;
  driving?: true;
  note?: string;
}

/** One characteristic of one part. */
export interface CharacteristicRow {
  name: string;
  rating?: number;
  target?: number;
  /** The ID of the system the target comes from, when the part (a container) has none of its own. */
  targetFrom?: string;
  /** Needed minus current: above 0, that many stars short. null when one of them is missing. */
  gap: number | null;
  driving?: true;
  note?: string;
  by?: string;
  date?: string;
  /** What decisions about the part, or about something inside it, expect: the decision (`file` as in `CharacteristicDecision`) and the stars. */
  decisions: { id: string; file: string; change: number }[];
  /**
   * Only when the current or needed stars, "driving" or the reason were others in the version compared with; null: that version
   * had none of them. What decisions expect is no part of it. A row that only that version had is here too, with nothing but `was`.
   */
  was?: CharacteristicBefore | null;
}

/** `GET /api/characteristics`: every part with at least one row, in the order of the model, each row in the order of the table. */
export interface CharacteristicsResponse {
  parts: { id: string; rows: CharacteristicRow[] }[];
  /** The decisions that the rows name, by file name. */
  decisions: CharacteristicDecision[];
  /** With a version to compare with: its title, and the parts with such rows there that are not in the version shown. */
  before: { title: string; gone: { id: string; name: string }[] } | null;
  /** Why there is no table, or none to compare with: the model has a problem that must be fixed first. */
  problem?: string;
}

/**
 * The coupling of a folder or a container root in the scan's imports. Null where nothing could be counted: dp read the imports of
 * none of its files, or, for a root, none of them is in a listed folder (an import is recorded between listed folders only).
 */
export interface ScanCoupling {
  ca: number | null;
  ce: number | null;
  instability: number | null;
  /** The folders (or roots) of the cycle it is in, sorted: the first SCAN_CYCLE_MAX of them; empty when it is in none. */
  cycle: string[];
  /** How many there are in all, itself included; 0 when it is in none. */
  cycleSize: number;
}

/** Each row of a cycle names its members, so a long one is cut: the answer would grow with the square of the cycle. */
export const SCAN_CYCLE_MAX = 20;

/** Source files the scan found, and their size. */
export interface ScanSize {
  files: number;
  bytes: number;
}

/** A component folder of the scan. A file counts for the deepest listed folder it is in. */
export interface ScanFolderMetrics extends ScanSize, ScanCoupling {
  path: string;
  languages: LanguageCount[];
}

/** A container root of the scan: the folder of something that looks like a container. "." is the code folder. */
export interface ScanContainerMetrics extends ScanSize, ScanCoupling {
  root: string;
  /** The names of the container candidates found there; empty when a folder was given as a root by hand. */
  names: string[];
  languages: LanguageCount[];
  folders: ScanFolderMetrics[];
  /** Its files that are in no listed folder: right in the root, tests, or too deep. */
  elsewhere: ScanSize;
}

/** A limit that keeps files out of a scan: the most files (it stops there), or how deep it goes into folders. */
export const SCAN_CUTS = ["max-files", "max-depth"] as const;
export type ScanCut = (typeof SCAN_CUTS)[number];

/** `GET /api/metrics/scan`: figures from the last code scan (architecture/import/evidence.json), without what the intake closes now. */
export interface ScanMetricsResponse {
  /** Null: there is no scan yet. `date` (YYYY-MM-DD) is that of the file on this computer, since the scan writes none. `stale`:
   *  scan again, because dp reads imports in another way now, or the intake says something else than when it scanned. `cut`: the
   *  limits of the intake's settings at which the scan stopped, so that files or folders are in no figure. */
  scan: { date: string; stale: boolean; cut: ScanCut[] } | null;
  containers: ScanContainerMetrics[];
  /** Source files that lie in none of these containers, so no figure counts them. */
  outside: ScanSize;
  /** Container candidates that the scan found no source files for, such as the image of a database. One whose code can lie anywhere,
   *  such as a Kubernetes workload, is not named. */
  withoutCode: string[];
  /** Imports that match several files, so no edge was counted; as the scan counted them. */
  ambiguousImports: number;
  /** Source files whose imports dp did not read, by the language's name: it reads none of that language, or not this file's. */
  importsNotRead: Record<string, number>;
  /** Why there are no figures although there is a scan. */
  problem?: string;
}

/** How an object differs from the model it is compared with. "inner": something inside it changed. */
export type ChangeKind = "added" | "changed" | "removed" | "inner";

export interface FieldChange {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
}

export interface ObjectChange {
  id: string;
  type: "element" | "relationship" | "flow" | "decision" | "setting" | "sticky" | "acknowledgement" | "mark";
  /** Element kind, "relationship", "flow", "sticky", "acknowledgement", "mark", or the setting's kind (tag group, lens, ...). */
  kind: string;
  name: string;
  change: Exclude<ChangeKind, "inner">;
  fields: FieldChange[];
  /** The diagram to open to see the object (in the version where it exists). */
  homeKey: string | null;
}

export interface ChangeSummary {
  added: number;
  changed: number;
  removed: number;
  /** Position, size, line-shape and style changes; not counted as model changes. */
  layout: number;
  /** Code files added, changed or removed (only for objects mapped to code). */
  code: number;
}

export interface CodeChange {
  /** The element or relationship whose code paths hold the files; "" for planned files no object points to. */
  ownerId: string;
  ownerType: "element" | "relationship" | "none";
  ownerName: string;
  homeKey: string | null;
  /** `mapping`: the file is in both versions; only the code path that leads to it came (`added`) or went (`removed`). `edited`: its text is not the same either. */
  files: { path: string; change: "added" | "changed" | "removed"; mapping?: true; edited?: true }[];
  imports: { from: string; to: string; change: "added" | "removed" }[];
}

export interface ChangeSet {
  /** What the shown model is compared with, e.g. "base" or "main". */
  against: string;
  elements: ObjectChange[];
  relationships: ObjectChange[];
  flows: ObjectChange[];
  decisions: ObjectChange[];
  settings: ObjectChange[];
  /** Sticky notes added, changed (text, position, what it is stuck to) or removed; `id` is the sticky's ID, `homeKey` its diagram. */
  stickies: ObjectChange[];
  /**
   * Acknowledgements of findings added, changed (reason, who, date) or removed; `id` is the finding's ID, `homeKey` the diagram that
   * shows the object that holds it (null for the project). An added or removed one carries its reason as the field "reason".
   */
  acks: ObjectChange[];
  /**
   * Marks that something of a contract was checked (`ContractMark`) added, changed (made again: what it said then, who, date) or removed;
   * `homeKey` is the diagram that shows the relationship of the consumer who checked it.
   */
  marks: ObjectChange[];
  /** Elements not changed themselves but with a changed element or relationship inside (or changed code). */
  inner: string[];
  /** Changes to the code behind mapped objects, when both versions have code to read. */
  code: CodeChange[];
  summary: ChangeSummary;
}

export interface Conflict {
  label: string;
  reason: string;
  /** The object the decision is about, as a unit key (`el:<id>`, `rel:<id>`, `view:<key>`, `dec:<file>`, ...); absent when nothing can
   *  be chosen (a model rule, a code file) and in the conflicts of an apply. */
  key?: string;
}

export interface DraftInfo {
  id: string;
  title: string;
  description: string;
  created: string;
  /** Who started the draft (the signed-in user or the git user name); absent when unknown. */
  author?: string;
  /** Objects added, changed or removed in the main model since the draft started. */
  behind: number;
  /** The git branch where the code for this draft is written (for the progress check). */
  branch: string;
  /** A link to the pull request or ticket. */
  link: string;
  /** Number of planned code edits in the draft. */
  plannedFiles: number;
  /** Whether the requesting user may discard this draft (set in GET /api/state). */
  canDiscard?: boolean;
  /** Whether the requesting user may change this draft: its model, planned code, title, description,
   *  branch and link (set in GET /api/state). With sign-in on, engineers change only drafts they started. */
  canEdit?: boolean;
  /** The last change by someone other than the author (`changed` in draft.json; written only with sign-in on, DRF-03). */
  changed?: { by: string; at: string };
  /** The last change by a person's coding agent (`agent` in draft.json), with sign-in off too; also when it only made the draft. Absent: no agent changed it, or its changes were put back. */
  agent?: AgentMark;
  /** An import made it, so it has a review (`GET /api/import/review`); absent for any other draft. */
  imported?: true;
  /** For a person with a rule: it touches parts they cannot see, so `title` is a fixed text, `description`, `branch` and `link` are empty, and the counts are of the visible parts. */
  partial?: true;
}

// --------------------------------------------- Status in a draft (Wave 38a, DRF-08): an element that a draft marks Deprecated

/** One mark of a draft (`deprecated` in its draft.json, never in the model): the element `id` is to be retired. `by`: who marked it, with sign-in on. */
export interface DeprecatedMark {
  id: string;
  by?: string;
  at: string;
}

/** What `PATCH /api/drafts/:id` takes as `deprecated`: mark one element of the draft, or take the mark off. */
export interface DeprecatedChange {
  id: string;
  on: boolean;
}

/** A marked element that is still there after the apply, so the apply can make a follow-up for it. */
export interface ApplyRetire {
  id: string;
  name: string;
  kind: NodeKind;
}

/** What an apply makes to remember that a marked element is to be retired: a checklist item "Retire <name>", or a proposed decision with that title. */
export const FOLLOW_UP_KINDS = ["checklist", "decision"] as const;
export type FollowUpKind = (typeof FOLLOW_UP_KINDS)[number];

/** One entry of `followUps` of an apply. An element that gets nothing is left out. */
export interface ApplyFollowUp {
  id: string;
  as: FollowUpKind;
}

/** The most entries of `followUps`: what a checklist can hold. */
export const FOLLOW_UPS_MAX = 2000;

/** What became of one entry of `followUps`: `made` is the ID of the decision or of the checklist item. A checklist item that could not be written does not undo the apply. */
export type ApplyFollowUpResult = { id: string; name: string } & ({ as: FollowUpKind; made: string } | { as: "checklist"; error: string });

export interface ApplyPreview extends WhoToTell {
  changes: ChangeSet;
  conflicts: Conflict[];
  /** Planned code edits that Apply writes to the code folder (when asked to). */
  code: { path: string; change: "added" | "changed" | "deleted" }[];
  /** An import draft with review items that are not accepted: they stay in the draft (`changes` leaves them out). */
  held?: ApplyHeld;
  /** Decisions the draft added whose number main or another draft has taken meanwhile: the numbers they would get. */
  renumbered: DecisionRenumber[];
  /** Only for a draft that an agent changed: a whole sentence on what the apply shows to people whose role cannot see it now. It stops no apply; who applies decides that. */
  shows?: string;
  /** What the preview was worked out from (main, the draft, its planned code edits and its marks), as one short text. Sent back with the apply (`of`), it lets dp refuse when one of them changed since. Places and styles do not count. */
  of: string;
  /** The elements the draft marks Deprecated that are still there after the apply. Not there: none, or nothing is offered (conflicts, or an import applied in part, which keeps its marks). */
  deprecated?: ApplyRetire[];
}

/** The 409 answer of `POST /api/drafts/:id/apply` when the draft or main is not as the preview with this `of` showed them. Nothing was
 *  applied. `stale` tells it apart from the other 409s: conflicts (`conflicts` is there), and git at work in the code folder. */
export interface ApplyStaleFailure {
  detail: string;
  stale: true;
}

// --------------------------------------------- a list of changes in one step, and what an agent changed in a draft (Wave 36)

/** Something that a list of changes added. `place`: the operation that did (from 1); `ref`: the name it has in the list. */
export interface BatchAdded {
  place: number;
  ref?: string;
  type: "element" | "relationship";
  id: string;
}

/** What a line about something that went is about. `part`: something of an object that is still there; `stage`: of a connector. */
export type GoneKind = "element" | "flow" | "decision" | "sticky" | "stage" | "part" | "setting" | "relationship" | "acknowledgement" | "mark";

export interface Gone {
  kind: GoneKind;
  /** The ID of the object (for a stage: of its relationship). */
  id: string;
  line: string;
}

/** Everything that went with a change, not only what somebody named. */
export interface Removed {
  lines: Gone[];
  /** How many lines are not in `lines`, because there are more than 200. */
  leftOut: number;
  /** Diagrams that are no longer there. */
  diagrams: number;
  /** Stored positions, sizes, line shapes and styles that are no longer there. */
  looks: number;
}

/** A step of a coding plan, without its details. */
export interface PlanStep {
  id: string;
  kind: PlanItem["kind"];
  title: string;
}

/** Steps of a coding plan: the first 20, and how many more there are. */
export interface PlanSteps {
  steps: PlanStep[];
  more: number;
}

/** How a change of a draft moved its coding plan. */
export interface PlanMoved {
  /** How many steps of each kind the plan had, and has now. */
  before: Record<PlanItem["kind"], number>;
  after: Record<PlanItem["kind"], number>;
  /** Steps that are new, steps that ask for something else than before, and steps that are not there any more. */
  added: PlanSteps;
  changed: PlanSteps;
  removed: PlanSteps;
}

/** What a list of changes did (`POST /api/edits`), as the person who asked sees the model. */
export interface BatchAnswer {
  added: BatchAdded[];
  /** IDs of the elements and relationships that were changed, and of those that the list named to be removed. What went with them is in `gone`. */
  changed: string[];
  removed: string[];
  /** Operations that had nothing to do, by their place (from 1). */
  unchanged: { place: number; id: string }[];
  gone: Removed;
  /** The version of the draft (or of the main model) after it: see `CodingPlan.version`. */
  version: string;
  /** Not for the main model, nor for a draft without its copy of main. */
  plan?: PlanMoved;
}

/** The answer of `POST /api/drafts`: the ID, and with `operations` what they did. */
export type NewDraft = { id: string } | ({ id: string } & BatchAnswer);

/** The 409 answer of a change that was asked for on another version of a draft (or of the main model) than it has now. Nothing was changed. */
export interface DraftStaleFailure {
  detail: string;
  stale: true;
}

/** The last change by an agent. `by`: the person it works for, or the name of the role it acts as. */
export interface AgentMark {
  at: string;
  by: string;
}

/**
 * A run of an agent's changes in a draft: all of them in a row, until somebody else changed the draft. dp keeps the draft as it was before
 * the run and as the agent left it, on this computer only. `usable` false: that copy was damaged, and `problem` says how.
 */
export type AgentRun =
  | {
      run: number;
      usable: true;
      /** The first and the last change. */
      began: string;
      last: string;
      /** See `AgentMark`. */
      by: string;
      /** The agent made the draft with it, so "before" is a draft with no change. */
      made: boolean;
    }
  | { run: number; usable: false; problem: string };

/**
 * Where a change of an agent stands now. `there`: as the agent left it. `out`: as before the run, so it was taken out already. `since`:
 * somebody changed the object since. `main`: an update of the draft from main since made it a matter of the main model, which has the same
 * change now, or something of its own under that ID (then what the agent added has another ID); it is not taken out by this route.
 */
export type AgentChangeState = "there" | "out" | "since" | "main";

/** One row of the changes of a run. `type` and `id` are those of the `ObjectChange`; `key` names it in `take` and `keys`. */
export interface AgentChangeRow {
  type: ObjectChange["type"];
  id: string;
  key: string;
  state: AgentChangeState;
}

/** What taking out changes of an agent does. */
export interface TakenOut {
  /** The keys that are undone. */
  taken: string[];
  /**
   * The keys that were asked for and stay as they are, or of which a part stays (they are in `taken` too then), each with why, as a sentence.
   * Also an object that nobody asked for and that should have got something back with a removal, such as a flow its steps, but was changed since.
   */
  left: { key: string; name: string; why: string }[];
  /** Everything that goes with it, and everything that comes back. */
  gone: Removed;
  back: Removed;
  /** Objects that stay and are changed by it. */
  changed: { type: ObjectChange["type"]; id: string; name: string }[];
}

/** The answer of `GET /api/drafts/:id/agent-changes`. No run: `runs` and `rows` are empty, and `changes` is null. */
export interface AgentChangesResponse {
  /** The newest first. */
  runs: AgentRun[];
  /** The run that the rest is about; null: there is none that can be used. */
  run: number | null;
  /** What the agent changed in it. */
  changes: ChangeSet | null;
  rows: AgentChangeRow[];
  /** The version of the draft now, for `POST …/take-out` and `…/put-back`. */
  version: string;
  /** Whether anybody changed the draft since the run (places and styles do not count), and whether it was updated from main since. */
  changedSince: boolean;
  updatedSince: boolean;
  /** With `?take=<key>`: what taking out that change would do. */
  take?: TakenOut;
}

/** The answer of `POST /api/drafts/:id/take-out`. */
export interface TakeOutResponse extends TakenOut {
  ok: true;
  version: string;
}

/** The answer of `POST /api/drafts/:id/put-back`. */
export interface PutBackResponse {
  ok: true;
  version: string;
}

/** A decision a draft added that gets a new number on apply ("0007 became 0009"). */
export interface DecisionRenumber {
  from: string;
  to: string;
  title: string;
}

// --------------------------------------------------------- updating a draft from main (core/rebase.ts)

/** Whose version of an object to take; `both` keeps the changes of both, or both objects. */
export type RebaseSide = "draft" | "main" | "both";

/** One choice of a person. `key`: the row's; `of`: the row's fingerprint as the person saw it. */
export interface RebaseChoice {
  key: string;
  take: RebaseSide;
  of: string;
}

/** What can be chosen for a row, and what the choice does beside the object itself. */
export interface RebaseOption {
  take: RebaseSide;
  /** Labels of what comes back with this choice, and of what goes with it: at most 20 each, then the count of the rest. */
  brings: string[];
  bringsMore: number;
  drops: string[];
  dropsMore: number;
  /** "both" that keeps two objects: the new ID the draft's object gets (of a decision: its new number). */
  newId?: string;
}

/** An object that main and the draft disagree about. */
export interface RebaseRow {
  /** Its unit key; "" for a row nothing can be chosen on. */
  key: string;
  label: string;
  /** Plain sentences, each about one thing in conflict: the object itself, or something that hangs on it. */
  reasons: string[];
  /** What main changed on the object since the draft started. Of an object that both sides added: what main's has where the two differ (`before` is null). */
  main: ObjectChange | null;
  /** What the draft changed on it. */
  draft: ObjectChange | null;
  /** Empty when there is nothing to choose; `advice` then says what to do in the draft. */
  options: RebaseOption[];
  /** The fingerprint of the row: it changes when main or the draft changed something the choice is about. */
  of: string;
  /** The choice in use; null when none is. */
  taken: RebaseSide | null;
  /** Whether the row still stops the update. A row with nothing `taken` does not when another choice settled it. */
  open: boolean;
  /** Why a choice that was sent is not used, in a sentence. */
  problem?: string;
  advice?: string;
}

/** An object of the draft that gets a new ID, because main has another object under its ID. */
export interface RebaseRename {
  from: string;
  to: string;
  label: string;
}

/** What updating a draft from main would do, with the choices sent. */
export interface RebasePreview extends WhoToTell {
  /** Objects added, changed or removed in main since the draft started. */
  behind: number;
  /** Whether main differs at all from the draft's copy of it, places and styles included, which `behind` does not count: false when there is nothing to update. */
  mainChanged: boolean;
  /** Decided and open rows, in a stable order. */
  rows: RebaseRow[];
  /** Rows that still stop the update. */
  open: number;
  /** Keys of choices that were sent and have no row, or one with nothing to choose: what called for them went when another choice, main or
   *  the draft changed. They count for nothing, and an update refuses them. */
  unused: string[];
  /** What the draft would change against the new main; null while something is open. */
  changes: ChangeSet | null;
  /** What nobody is asked about and no option names, a sentence each: a connector stage that loses its link to an element main removed,
   *  a sticky note of main on something the draft removed, a decision that still names something main removed. Empty while something is open. */
  notes: string[];
  /** Decisions of the draft that get a new number. */
  renumbered: DecisionRenumber[];
  renamed: RebaseRename[];
}

/** The draft was updated. */
export interface RebaseResponse {
  ok: true;
  renumbered: DecisionRenumber[];
  renamed: RebaseRename[];
  /** As in the preview, of the update that was made: main can have changed since the last preview in something that nobody has to choose about. */
  notes: string[];
}

/** What a partial apply of an import draft keeps in the draft. */
export interface ApplyHeld {
  /** Review items that are not accepted and change something in the draft. */
  items: number;
  /** Changes held back only because they depend on a held item (an accepted component inside a held
   *  container, a flow over a held relationship, ...): what, and why. */
  dependent: Conflict[];
  /** Nothing would reach the main model: Apply is refused until an item is accepted. */
  nothingAccepted: boolean;
}

/** What `Drafts.apply` did. */
export interface ApplyOutcome {
  /** True when the draft stays (a partial apply of an import draft); false when it was applied whole and removed. */
  kept: boolean;
  /** Review items left in the draft. */
  held: number;
  /** Decisions the draft added that got a new number. */
  renumbered: DecisionRenumber[];
}

/** One step of a draft's coding plan. */
export interface PlanItem {
  id: string;
  /** System / container the step belongs to, "Flows", "Planned code edits", ... */
  section: string;
  kind: "build" | "change" | "remove" | "connect" | "disconnect" | "file" | "model";
  title: string;
  details: string[];
  /** True when the step can be checked against the code automatically. */
  auto: boolean;
  /** done / open: checked; manual: check by hand; unchecked: not checked yet; info: no code work. */
  status: "done" | "open" | "manual" | "unchecked" | "info";
  evidence: string;
}

export interface CodingPlan {
  draftId: string;
  title: string;
  description: string;
  /** Who started the draft; absent when unknown. */
  author?: string;
  branch: string;
  link: string;
  /** What the code was checked against, e.g. "the code folder", "git feature/x (a1b2c3d)"; null: not checked. */
  checkedAgainst: string | null;
  items: PlanItem[];
  summary: { done: number; open: number; manual: number; unchecked: number };
  markdown: string;
  /** A short text for what the draft holds, as the person who asked sees it: another one when anything of its model changed, whichever program changed it. Places and styles do not count, nor do planned code edits. */
  version: string;
}

// ------------------------------------------------------------------ backtracking (GET /api/backtrack)

export interface CommitInfo {
  sha: string;
  /** ISO 8601 author date. */
  date: string;
  author: string;
  subject: string;
}

export interface FunctionInfo {
  name: string;
  kind: "function" | "method" | "class";
  line: number;
  /** Lines in its range changed within the recent window (or are not committed yet). */
  changed: boolean;
}

/**
 * Lines of a file that backtracking points at (Wave 5b, COD-04), from the text of the version shown:
 * - `pinned`: key code of the step's element: a named entry covers the function it names, else the line the name is on (a main
 *   file has no name, so nothing is highlighted for it);
 * - `changed`: lines changed inside the window, or not committed yet;
 * - `imported`: a function or class whose name is used in a file of another step that imports this file.
 */
export interface CodeHighlight {
  kind: "pinned" | "changed" | "imported";
  /** The first and last line, from 1. */
  from: number;
  to: number;
  /** pinned and imported: the name. */
  name?: string;
  /** imported: the steps (their `index`) whose files use it, ascending. */
  steps?: number[];
}

export interface BacktrackFile {
  path: string;
  exists: boolean;
  functions: FunctionInfo[];
  /** In line order, then pinned, changed, imported; empty for a file that is not there. */
  highlights: CodeHighlight[];
  /** The element whose key code a pin on this file goes to: the step's element when its code paths cover the file, else null. */
  pinOwner: string | null;
  /** Newest first. */
  commits: CommitInfo[];
  /** How many commits of the file are inside the window (more than the ones listed when above 3). */
  commitsInWindow: number;
  /** The file differs from its last commit. */
  uncommitted: boolean;
}

export interface ModelChange extends CommitInfo {
  change: "added" | "changed" | "removed";
  /** What changed, e.g. 'Stage "Convert currency": example, description' or 'Component "Fee Calculator" added'. */
  what: string;
}

export interface BacktrackStep {
  /** 0 is the data entering a connector; stages and flow steps count from 1. */
  index: number;
  name: string;
  description: string;
  /** The element that does this step (a stage's implementing element, a flow step's receiver). */
  elementId: string | null;
  relationshipId: string;
  stageId: string | null;
  example: string;
  format: string;
  files: BacktrackFile[];
  /** Commits that changed this step's part of the model, newest first. */
  modelChanges: ModelChange[];
  /** Something about this step changed within the recent window, or is not committed. */
  recent: boolean;
}

export interface BacktrackResult {
  title: string;
  /** Index of the step backtracking starts from (the last in `steps`). */
  target: number;
  /** In process order, from the first step to the target. */
  steps: BacktrackStep[];
  recentDays: number;
  /** ISO date: changes on or after it count as recent. */
  since: string;
  /** ISO date the recent window ends, for a git version: the time of its commit. Null: now. */
  until: string | null;
  /** False when the code folder or the model is not in a git repository, or its repository does not have the git version shown. */
  codeHistory: boolean;
  /** Why there is no code to read for the version shown, as a sentence; missing while there is. */
  codeOff?: string;
  modelHistory: boolean;
  /** Why some history is missing, in words (git took too long). Null: none is, as far as dp knows. */
  historyProblem: string | null;
}

// ------------------------------------------------------------------ traces (GET /api/traces)

export interface TraceSummary {
  traceId: string;
  /** The root span's name, e.g. "POST /api/payments". */
  name: string;
  service: string;
  /** Start, milliseconds since the epoch. */
  start: number;
  durationMs: number;
  spanCount: number;
  error: boolean;
}

export interface ObservedSpan {
  spanId: string;
  parentId: string | null;
  name: string;
  service: string;
  /** "server", "client", "producer", "consumer" or "internal". */
  kind: string;
  /** The model element that ran this span, or null when none matches. */
  elementId: string | null;
  /** For a client or producer span: the element it called (from peer.service), or null. */
  peerElementId: string | null;
  /** Start, milliseconds after the trace's start. */
  startMs: number;
  durationMs: number;
  /** The status message (or "error") when the span failed. */
  error: string | null;
  /** A few attributes, secret-looking ones masked. */
  attributes: Record<string, string>;
}

/** One step the request took from an element to another, as seen in the trace. */
export interface ObservedHop {
  from: string;
  to: string;
  spanId: string;
  /** The relationship in the model that this step uses, or null: the model does not have it. */
  relationshipId: string | null;
}

export interface ObservedTrace extends TraceSummary {
  spans: ObservedSpan[];
  hops: ObservedHop[];
  /** Elements the trace reached, in order. */
  elements: string[];
  /** Services or files in the trace that no element matches. */
  unmapped: string[];
}

export interface TraceList {
  /** The folder dp reads trace files from. */
  dir: string;
  exists: boolean;
  traces: TraceSummary[];
}

// ------------------------------------------------------------------ home page and hub (HUB-03, HUB-04)

/** What the server serves: one project (`dp serve PATH`) or a hub of projects (`dp serve --hub DIR`). */
export interface HubInfo {
  mode: "single" | "hub";
  /** The hub's name, or the single project's workspace name. */
  name: string;
  projects: HubProject[];
  /** The catalog project's ID (hub mode with a catalog), or null. */
  catalog: string | null;
  /** The signed-in user holds the hub permission `hub.admin` (add projects), or sign-in is off. */
  canAdmin: boolean;
  /** The People and permissions page is for this user: they hold `hub.admin`, or `people.manage` in some project (before
   *  the read-only rule: a read-only server shows the page without changes), or sign-in is off. */
  canManagePeople: boolean;
  /** What the signed-in user may do with credentials (the hub permission `credentials`): manage them (save,
   *  remove, test, back up, restore), only check them (a read-only server: list and test), or nothing (null). */
  credentials: "manage" | "check" | null;
  /** They may change BMO's settings, which a hub has once for all its projects: the hub permission `bmo.settings`, and no role with a "Cannot see" list. */
  canSetBmo: boolean;
  loginRequired: boolean;
  me: SessionUser | null;
  /** The server was started read-only: only `open` and `bmo.run` are allowed here, whatever role the users file gives. */
  readOnly: boolean;
  /** The version of the dp that answers. Not in a static export. */
  dp?: string;
}

/** `POST /api/hub/projects` (body `{id, name?, path?, template?, from?, adopt?, expectModel?, brought?, onlyPeopleIAdd?, ownHistory?, codeRoot?, leadsTo?, shared?}`): the new project's ID. */
export interface NewProjectAnswer {
  id: string;
  /** Set when the body asked for "only people I add" (SEC-05): the creator's role in the new project (one that holds
   *  `people.manage`) and the people given no access there. Null otherwise. */
  onlyPeopleIAdd: { role: string; roleName: string; noAccess: string[] } | null;
}

/** `GET /api/hub/projects/:id/removal`: what removing the project with its files would delete (HUB-05). */
export interface ProjectRemovalPreview {
  id: string;
  name: string;
  /** The project's folder as hub.json writes it. */
  folder: string;
  /** hub.json says dp created the folder. */
  madeByDp: boolean;
  /** The whole folder would go; otherwise only `architecture/` and `.dp/`. */
  whole: boolean;
  /** The project's code folder, when it is a folder that dp created or one in it, which stays for that reason (HUB-05); null otherwise. */
  codeInside: string | null;
  /** A git repository in a folder that dp created, which stays for that reason (HUB-05): where it is, or (`found: false`) where dp
   *  stopped looking for one; null otherwise. */
  repositoryInside: { folder: string; found: boolean } | null;
  /** hub.json says the project was made with "Only people I add" (SEC-05): adding it back the same way needs that box again. */
  onlyPeopleIAdd: boolean;
  /** Every path the delete would remove, relative to the hub folder when inside it, otherwise absolute; empty when refused. */
  paths: string[];
  /** Why the files cannot be deleted (the project can still be removed from the hub), or null. */
  refused: string | null;
  /** The project's own git history (a `.git` in its folder), or null when it has none. */
  history: ProjectHistoryRemoval | null;
}

/** What a removal with files does to the git history in the project's folder (DRF-07, HUB-05). */
export interface ProjectHistoryRemoval {
  /** Commits in it, on every branch. */
  commits: number;
  /** How many of them are on no remote, as far as this repository knows: all of them when it never pushed. */
  notPushed: number;
  /** The history goes with the files. */
  goes: boolean;
  /** Why it stays, as a sentence (only when `goes` is false). */
  why?: string;
  /** Stands for all it holds now: the current branch, every branch, tag and stash. The delete request sends it back as `historyState`:
   *  when something was added since, that answers 409. Null: nothing was ever committed. */
  state: string | null;
}

/** `DELETE /api/hub/projects/:id` (body `{deleteFiles?, paths?, historyState?}`, `paths` and `history.state` as the preview gave them). */
export interface ProjectRemovalAnswer {
  removed: string;
  /** Paths deleted, written as in the preview. */
  deleted: string[];
  /** Paths that could not be deleted (the project is removed from the hub all the same). */
  failed: { path: string; error: string }[];
}

/** The 409 answer of `POST /api/hub/projects` when the folder already holds a model; sending `adopt: true` uses that model. */
export interface ExistingModelAnswer {
  detail: string;
  existing: true;
  folder: string;
  workspaceName: string;
}

/**
 * The 409 answer of `POST /api/hub/projects` when the folder brings its own `.dp/` files that dp would act on: accepted roles,
 * a "not a secret" list, or commits when a draft is applied. Sending `brought: <hash>` confirms exactly these.
 */
export interface BroughtSettingsAnswer {
  detail: string;
  brought: true;
  hash: string;
  folder: string;
  /** What the accepted roles change against the presets, in sentences. */
  roles: string[];
  /** The key names whose values would not be masked. */
  notSecret: string[];
  /** What else dp would do by itself, in sentences ("dp would commit each time a draft is applied."); not there for nothing. */
  also?: string[];
}

/** `GET /api/hub/projects/:id/settings` and the answer of `PATCH /api/hub/projects/:id` (body `{codeRoot, leadsTo?, shared?}`): a project's code folder in a hub (HUB-04). */
export interface HubProjectSettings {
  id: string;
  name: string;
  /** The project's folder as hub.json writes it. */
  folder: string;
  /** The code folder as hub.json writes it (relative to the hub, or absolute), or null: the project's own folder. */
  codeRoot: string | null;
  /** The code folder dp means, relative to the hub when inside it, otherwise absolute. */
  codeFolder: string;
  /** Why dp shows no code from it, as a sentence, or null. */
  problem: string | null;
  /** `problem` is only that nobody confirmed the folder on the computer that runs dp: choosing the same folder again there confirms it. */
  toConfirm?: true;
  /** Other projects of the hub that read the same code, or a part of it, by name. */
  sharedWith: string[];
  /** This request comes from the computer that runs dp, so a folder outside the hub can be chosen too. */
  anywhere: boolean;
  /** Open drafts that hold planned code edits: their paths will mean files in the new folder. */
  plannedCode: number;
}

/** The 409 answer when other projects already read the code folder that was asked for; sending `shared: true` chooses it all the same. */
export interface SharedCodeAnswer {
  detail: string;
  sharedWith: string[];
}

/**
 * The 409 answer when a code folder outside the hub is a link, or below one: `leadsTo` is the folder it really is. Sending the same
 * request with `leadsTo` set to exactly that path chooses it.
 */
export interface LeadsToAnswer {
  detail: string;
  leadsTo: string;
}

/** `GET /api/hub/folders`: folders inside the hub a new project can use (never one that is a project already). */
export interface HubFoldersAnswer {
  /** The hub's folder on the computer that runs dp. */
  dir: string;
  folders: {
    /** Relative to the hub, with "/". */
    path: string;
    /** The name of the model it holds, or null. */
    model: string | null;
    /** It holds something besides `architecture/` and `.dp/`. */
    code: boolean;
    /** It has a `.git` of its own, so dp makes no history there. Not there when it has none. */
    git?: true;
  }[];
  /** The name of the git repository the hub's folder is in (every project's history is kept there), or null. */
  repository: string | null;
  /** How many more there are (at most 200 are listed). */
  more: number;
}

export interface HubProject {
  id: string;
  name: string;
  description: string;
  /** The project's folder relative to the hub (or the folder itself in single mode). */
  path: string;
  /** Set when the project's model cannot be loaded. */
  error: string | null;
  /** Why dp shows no code for this project (HUB-04): with the folder for a person with `hub.admin`, in general words for others. */
  codeProblem?: string;
  /** The hub's shared catalog. */
  catalog: boolean;
  /** The signed-in user's role in this project (null when sign-in is off). */
  role: Role | null;
}

/** A small picture of a diagram: boxes and lines in a 0..w × 0..h space. */
export interface Thumb {
  w: number;
  h: number;
  boxes: { x: number; y: number; w: number; h: number; kind: string; external: boolean }[];
  lines: [number, number, number, number][];
}

/** A diagram or a flow as the home page lists it. */
export interface DiagramPicture {
  key: string;
  title: string;
  level: DiagramLevel;
  /** Null when there is nothing to draw: a diagram with no box, or one of code files, which the home page does not read. */
  thumb: Thumb | null;
}

/** `GET /api/home/diagrams`: of the diagrams asked for (`recent=<project ID>/<diagram key>`, at most 12), those that are there and that the person sees, in the order asked. Nothing is said of the others. */
export interface HomeDiagrams {
  /** `project`: its ID, as in `HubInfo.projects`. */
  diagrams: (DiagramPicture & { project: string; projectName: string })[];
}

export interface ProjectCard {
  id: string;
  name: string;
  description: string;
  error: string | null;
  catalog: boolean;
  counts: { people: number; systems: number; containers: number; components: number; relationships: number; flows: number; decisions: number };
  /** Elements linked to the shared catalog. */
  linked: number;
  drafts: { open: number; behind: number };
  /** `errors`: the problems of the model. `warnings`: the findings in the number of the Findings button (`inTheNumber`), so without the empty fields. */
  problems: { errors: number; warnings: number };
  lastCommit: { sha: string; date: string; author: string; subject: string } | null;
  thumb: Thumb | null;
  /** The pinned diagrams (HUB-03) in the order of `AppState.pinned`, the first 3 at most. */
  pins: DiagramPicture[];
  /** How many more are pinned. */
  morePins: number;
  /** The key the browser keeps "seen" notices under for this project: the same as NoticeList.scope (Wave 34). */
  noticeScope: string;
  /** For a person with a rule there: every number and the picture are of what they see. */
  partial?: true;
}

/** Something on the home page that asks for a look, with where to go. */
export interface AttentionItem {
  kind: "errors" | "finding" | "draft-behind" | "decision" | "catalog-drift" | "catalog-missing" | "multi-writer" | "unknown-asset";
  severity: "error" | "warn" | "info";
  project: string;
  text: string;
  target: { type: "diagram" | "decision" | "draft" | "element" | "catalog" | "page"; id: string } | null;
}

/** A revisit trigger still open, or a decision date coming up. */
export interface WatchItem {
  project: string;
  decision: string;
  title: string;
  kind: "trigger" | "review" | "decide" | "expires";
  text: string;
  /** YYYY-MM-DD for dates; null for triggers. */
  date: string | null;
}

export interface HomeSummary {
  name: string;
  mode: "single" | "hub";
  projects: ProjectCard[];
  attention: AttentionItem[];
  watch: WatchItem[];
  /** The most recent decisions of every project, newest date first. */
  decisions: (DecisionSummary & { project: string })[];
  /** Shared elements and data assets (hub with a catalog); null otherwise. */
  shared: { elements: number; linkedCopies: number; assets: number; sharedAssets: number; multiWriter: number; /** As in `SharedUsage`. */ partial?: true } | null;
  /** Catalog changes copied into the projects since the server started, newest first (HUB-07). */
  catalogUpdates: CatalogUpdate[];
}

/** A catalog element's change, copied into the projects that use it. */
export interface CatalogUpdate {
  /** ISO time. */
  at: string;
  catalogId: string;
  name: string;
  fields: string[];
  /** The projects whose copy was updated, with the copy's ID there. */
  projects: { project: string; elementId: string }[];
}

// ------------------------------------------------------------------ shared catalog and data (HUB-06)

/** A catalog element and the projects that have a linked copy of it. */
export interface SharedElementUse {
  catalogId: string;
  name: string;
  kind: Kind;
  technology: string;
  data: number;
  usedBy: { project: string; elementId: string; name: string; drift: string[] }[];
}

/** One data asset (a table, topic, ...) and who reads and writes it, across projects. */
export interface AssetUse {
  key: string;
  name: string;
  kind: DataKind;
  description: string;
  owner: string;
  sensitive: boolean;
  /** Defined on a catalog element (shared by design) rather than in one project. */
  shared: boolean;
  /** The element that holds it: a catalog element, or a project's own element. */
  holder: { name: string; catalogId: string | null; project: string | null; elementId: string | null };
  /** Each line's access, as `DataAccess` reads it: `ops` the letters, `mode` derived from them, `legacy` an old write. */
  access: { project: string; elementId: string; elementName: string; mode: "read" | "write"; ops: string; legacy?: true; relationshipId: string }[];
  /** Distinct projects that use it / write it (a write: any of C, U, D, an old write included). */
  projects: number;
  writers: number;
  flags: ("used-by-several" | "several-writers")[];
}

export interface SharedUsage {
  mode: "single" | "hub";
  elements: SharedElementUse[];
  assets: AssetUse[];
  /** Linked copies whose name, description or technology differ from the catalog. */
  drift: { project: string; elementId: string; name: string; catalogId: string; fields: string[] }[];
  /** Linked copies of catalog elements that no longer exist. */
  missing: { project: string; elementId: string; name: string; catalogId: string }[];
  /** Access to data the element at the other end does not have. */
  unknown: { project: string; relationshipId: string; asset: string; holder: string }[];
  /** For a person with a rule in any project they may open, the catalog included, whether or not it leaves anything out here: all of this is of what they see. */
  partial?: true;
}

/** A catalog element, for the "link to the catalog" pickers. */
export interface CatalogEntry {
  id: string;
  name: string;
  kind: Kind;
  description: string;
  technology: string;
  parentId: string | null;
  parentName: string | null;
  data: DataAsset[];
}

// ------------------------------------------------------------------ integration credentials (SEC-06)

/** The providers a new credential may use: "anthropic", "openai", "ollama" and "openai-compatible" (a server that speaks
 *  the OpenAI chat API, Wave 14a) are the LLM backends BMO calls directly (COD-02); "github" and "gitlab" the git hosts;
 *  "other" anything else. */
export const CREDENTIAL_PROVIDERS = ["anthropic", "openai", "ollama", "openai-compatible", "github", "gitlab", "other"] as const;
/** Providers no longer offered: a saved credential with one still loads, lists, rotates and can be removed,
 *  and can be moved to an offered provider, but no new credential uses one. */
export const LEGACY_CREDENTIAL_PROVIDERS = ["jira", "sonarqube", "issue-tracker", "observability", "llm", "ci"] as const;
export type CredentialProvider = (typeof CREDENTIAL_PROVIDERS)[number] | (typeof LEGACY_CREDENTIAL_PROVIDERS)[number];

/** What a connection test found: the provider took the value, refused it, could not be reached, or the
 *  value cannot be opened with this server's key. */
export type CredentialTestResult = "works" | "refused" | "unreachable" | "locked";

/** A stored credential as the API shows it: never its value, nor any part of it. */
export interface CredentialInfo {
  name: string;
  provider: CredentialProvider;
  scopes: string[];
  note: string;
  created: string;
  updated: string;
  lastUsed: string | null;
  /** The last connection test (time and result), or null when never tested. */
  lastTested: { at: string; result: CredentialTestResult } | null;
  /** Sealed with a key this server does not have: it cannot be used until the right key is in place, or a new value is saved. */
  locked: boolean;
  /** The provider is one no longer offered for new credentials (`LEGACY_CREDENTIAL_PROVIDERS`). */
  legacy: boolean;
  /** The host a git token is for (github, gitlab, other), with a port when that is not 443: dp gives it to no other. Not there: the token was saved without one, and dp does not use it for git. */
  host?: string;
}

export interface CredentialList {
  credentials: CredentialInfo[];
  /** Where the key that seals the values comes from: DP_SECRET_KEY, dp's own key file, or none yet (the
   *  first save makes the key file). `problem`: why the key file cannot be used, or null. */
  key: { source: "environment" | "file" | "none"; problem: string | null };
  /** Where they are kept, relative to the hub or project folder. */
  file: string;
}

/** The answer of a connection test (`POST /api/credentials/:name/test`). `saved`: the result was stored as
 *  "last tested" (false on a read-only server, and when the answer says nothing about the token). */
export interface CredentialTestAnswer {
  name: string;
  result: CredentialTestResult;
  reason: string;
  at: string;
  saved: boolean;
}

/** What a restore would do: names added, names whose saved entry would be replaced, names in the backup that
 *  cannot be opened with its key (never restored), and what happens to the BMO settings. */
export interface CredentialRestorePlan {
  add: string[];
  replace: string[];
  skipped: string[];
  bmoSettings: "add" | "replace" | "same" | "none";
}

/** The answer of a backup: where it was written, how many credentials it holds, and whether it holds BMO settings. */
export interface CredentialBackupAnswer {
  path: string;
  credentials: number;
  bmoSettings: boolean;
}

/** The answer of a restore. `keyInstalled`: the backup's key file was put in place (there was none). */
export interface CredentialRestoreAnswer {
  plan: CredentialRestorePlan;
  keyInstalled: boolean;
}

/** The length limits of a backup passphrase (characters). */
export const BACKUP_PASSPHRASE_MIN = 12;
export const BACKUP_PASSPHRASE_MAX = 1024;

// ------------------------------------------------------------------ history (DRF-06)

/** The most changed objects of one commit that an answer lists. */
export const HISTORY_ITEMS_MAX = 100;

/** One changed object in a commit, as the history says it in a sentence. No value of a field is in it, but for a decision's status. */
export interface HistoryItem {
  id: string;
  type: ObjectChange["type"];
  /** As in `ObjectChange`: an element's kind, a setting's kind. */
  kind: string;
  name: string;
  change: Exclude<ChangeKind, "inner">;
  /** The names of the fields that differ, of a changed object ("Description", "Technology"). */
  fields: string[];
  /** The diagram that shows it, in this commit's version; of a removed object, in the version before. */
  homeKey: string | null;
  /** A decision whose status is another one now: which. */
  status?: DecisionStatus;
  /** A rule or a preset that was switched. */
  switched?: "on" | "off";
}

/** A project's part of one commit: what changed in its main model. */
export interface HistoryChange {
  project: string;
  /** The commit's parent (null: the first commit), to open the comparison. */
  parent: string | null;
  summary: ChangeSummary;
  /** The first HISTORY_ITEMS_MAX changed objects, of the `added + changed + removed` that `summary` counts: the design first, then the settings and what is beside it. */
  items: HistoryItem[];
}

export interface HistoryEntry {
  sha: string;
  /** ISO 8601. */
  date: string;
  author: string;
  subject: string;
  changes: HistoryChange[];
  /** For a person with a rule: it touches parts they cannot see, so `subject` is a fixed text and `changes` holds the visible ones. */
  partial?: true;
}

export interface HistoryList {
  /** Per project: whether it is in a git repository, and what is not committed yet (main model vs HEAD). */
  projects: {
    project: string;
    git: boolean;
    uncommitted: ChangeSummary | null;
    /** It is in a repository that has no commit yet: the first one is waiting. */
    noCommitYet: boolean;
    /** This person may commit its main model from dp: they hold `commit` there, and the server may write. */
    mayCommit: boolean;
    /** They see a part of the project, and the numbers are of that. */
    partial?: true;
  }[];
  /** Newest first. */
  commits: HistoryEntry[];
}

/** One commit that changed the file of a decision (REC-04). The commit's own words are not in it. */
export interface DecisionCommit {
  sha: string;
  /** ISO 8601. */
  date: string;
  author: string;
  /** What the decision was after it; not there when the file cannot be read in that commit. */
  status?: DecisionStatus;
  /** Its status before, when that was another one. Never on the oldest one for a person with a rule. */
  was?: DecisionStatus;
  /** The commit that brought the file. Never said to a person with a rule: it would tell whether something older is kept from them. */
  added?: true;
  /** The names of what else differs ("Context", "Alternatives"); never for a person with a rule. */
  fields?: string[];
}

/** GET /api/decisions/:id/history: the commits that changed one decision, newest first. */
export interface DecisionHistory {
  /** False: the model is in no git repository, or git cannot be asked now, and then `problem` says why. */
  git: boolean;
  problem?: string;
  /** Main holds another text than the last commit ("changed"), or the file is in no commit yet ("new"; a person with a rule is told "changed"). */
  uncommitted?: "changed" | "new";
  commits: DecisionCommit[];
  /** There are older ones. */
  more?: true;
  /** For a person with a rule, always: these are the changes they can see, whether or not there are others. */
  partial?: true;
}

// ------------------------------------------------------------------ committing the model folder (DRF-07, Wave 17a)

/** One thing a repository itself names that git would start, or that changes what git does (core/gitPrograms.ts). */
export interface GitProgram {
  kind: "hook" | "setting";
  /** A hook's name (`pre-commit`), or a setting's (`core.sshCommand`). */
  name: string;
  /** Where it stands: a file, relative to the repository's folder where it is inside it. */
  from: string;
  /** A setting's value, masked and cut; not there for a setting that can hold a sign-in, or one that comes from a file outside the repository. */
  value?: string;
}

/** What git would start in this repository, for the one OK a person gives on the computer that runs dp. */
export interface GitPrograms {
  /** Names exactly these programs, with the content of the hooks: an OK holds for this hash alone. */
  hash: string;
  list: GitProgram[];
  /** Somebody accepted exactly these here. */
  accepted: boolean;
  /** The OK also holds for a commit asked for from another computer, or by a person who may not accept programs. */
  elsewhere: boolean;
  /** This person may accept them with this request (`hub.admin`, in a browser on the computer that runs dp). */
  canAccept: boolean;
}

/** Why dp does not commit. The texts are for people; the UI decides by the code. */
export type CommitRefusal =
  | "no-git" // git is not installed, or too old
  | "no-repository"
  | "outside" // the model folder is not where the repository's own work tree is, or the repository is one dp does not write to
  | "in-progress" // a merge, rebase, cherry-pick, revert or bisect
  | "detached" // not on a branch
  | "locked" // another git command is running there
  | "identity"
  | "read-only"
  | "git-version" // the request shows a git version
  | "ignored" // git ignores the model folder
  | "too-large"
  | "nothing"
  | "programs" // the repository names programs nobody accepted
  | "busy" // dp is already running git there
  | "changed" // not what the person was shown
  | "hook" // git or one of the repository's hooks refused
  | "timeout"
  | "unclear" // git was started, and dp cannot tell whether the commit was made
  | "failed";

/** A file in `architecture/` that is not as in the last commit. */
export interface CommitFile {
  /** Relative to `architecture/`. */
  path: string;
  change: "added" | "changed" | "removed";
}

/** A file in `architecture/` that changed, or may have, and that dp leaves to git. */
export interface LeftToGit {
  /** Relative to `architecture/`. */
  path: string;
  /** "other-form": git keeps it as something else than its bytes (Git LFS, a filter), so dp cannot compare it. "skip-worktree": git was told to leave it as it is, so a commit would not hold it. "kept-out": dp keeps it out of git (code excerpts and typed text in `import/`), and git has it all the same. */
  why: "other-form" | "skip-worktree" | "kept-out";
}

/** Whom git names in a commit. */
export interface GitPerson {
  name: string;
  email: string;
}

/** The fields of a commit message a person writes; dp writes the rest (core/commitMessage.ts). */
export interface CommitText {
  /** What follows `arch(<project>): ` in the first line. */
  title: string;
  /** The text after "Why:"; empty for none. */
  why: string;
}

/** `GET /api/commit`: what a commit of the project's `architecture/` would hold now. Never starts a program of the repository. */
export interface CommitState {
  /** This person holds `commit` and the server may write. The fields after `summary` are there only then. */
  can: boolean;
  /** Why no commit can be made now, as a sentence; null when one can. Programs that nobody accepted are not named here: see `programs`. "programs" is for accepted ones that do not count for this person's computer. */
  refused: { code: CommitRefusal; reason: string } | null;
  branch: string | null;
  /** The repository: its folder's name, and whether it is the project's folder itself. */
  repository: { name: string; own: boolean } | null;
  /** The model now against the last commit (against an empty model before the first one). Null also when the model in the last commit cannot be read. */
  summary: ChangeSummary | null;
  /** Names what is shown here; a commit sends it back, and is refused with "changed" when it does not hold any more. */
  of?: string;
  /** The files, sorted by path, at most 200; `total` counts all. */
  files?: { list: CommitFile[]; total: number };
  /** How many files changed, or may have, and are not in the commit because dp leaves them to git. Not there for none. */
  unsure?: number;
  /** The first 20 of them, with why. */
  unsureFiles?: LeftToGit[];
  /** The first line's fixed part, `arch(<project>): `, and the suggested text. */
  prefix?: string;
  suggested?: CommitText;
  /** The rest of the message as it will be written, without the title and the why. */
  rest?: string;
  /** Who the commit will name, from git's own settings on the computer that runs dp. */
  author?: GitPerson;
  /** Whom git will name as the committer, when that is somebody else than the author. */
  committer?: GitPerson;
  /** Null when the repository names no program. */
  programs?: GitPrograms | null;
  /** Whether dp commits each time a draft is applied (`.dp/commit.json`, on this computer only). */
  onApply?: boolean;
  /** `.dp/commit.json` says so, and it does not count: nobody switched it on on this computer (it came with the folder). */
  onApplyIgnored?: true;
}

/** `POST /api/commit`. */
export interface CommitInput extends CommitText {
  of: string;
}

/** What a commit made. */
export interface CommitDone {
  sha: string;
  /** The first line of its message. */
  subject: string;
  branch: string;
  /** How many files are in the commit, whoever put them there. Null: dp could not read what is in it. */
  files: number | null;
  /** Files that went in beside those dp asked for, or with another content: one of the repository's hooks did that, or they were saved meanwhile. At most 20; none, with their number in `besideTotal`, for a person who may not commit. */
  beside: string[];
  besideTotal: number;
  /** Files dp asked for that the commit does not hold, named and counted like `beside`. Not there for none. */
  missing?: string[];
  missingTotal?: number;
  /** Files an apply wrote that dp leaves to git, as in `CommitState`. */
  unsure?: number;
  unsureFiles?: LeftToGit[];
  /** The commit is there, and this went wrong after it, in words. */
  problem?: string;
  /** The committer, when git names somebody else than the author. */
  committer?: GitPerson;
  /** For a person who does not see the whole project: only that it was made, and where. `subject` is empty and `files` null. */
  partial?: true;
}

/** `POST /api/commit`, and what an apply with "commit when a draft is applied" says of its commit. HTTP 200 also when it was refused by git or a hook. */
export type CommitAnswer =
  // `output`: the last lines a hook or git printed, masked, when something went wrong; only for a person with `commit`.
  { ok: true; commit: CommitDone; output?: string } | { ok: false; code: CommitRefusal; reason: string; output?: string };

// ------------------------------------------------------------------ pushing the project's commits (DRF-07, Wave 17c)

/** Why dp does not push, or what became of asking the remote. The texts are for people; the UI decides by the code. */
export type PushRefusal =
  | "no-git" // git is not installed, or too old
  | "no-repository"
  | "outside" // the repository is one dp does not work in
  | "too-large"
  | "detached" // not on a branch
  | "no-commit" // nothing was ever committed on this branch
  | "read-only"
  | "git-version" // the request shows a git version
  | "programs" // the repository names programs nobody accepted
  | "several" // the repository holds projects (or the hub) for which this person may not push
  | "no-remote"
  | "remote" // git has a remote that dp does not push to
  | "not-accepted" // nobody accepted this address here
  | "busy" // dp is already running git there
  | "changed" // not what the person was shown
  | "ahead" // the remote has commits this repository lacks: pull first
  | "up-to-date"
  | "refused" // the remote did not let dp in, or took nothing
  | "unreachable"
  | "locked" // the saved token cannot be opened
  | "hook" // the repository's own pre-push hook said no
  | "timeout"
  | "unclear" // git was started, and dp cannot tell whether the remote has the commits
  | "failed";

/** A saved git token as a person who may accept an address chooses it: never its value. */
export interface PushToken {
  name: string;
  /** The host it is for, with a port when that is not 443. */
  host: string;
  /** It cannot be opened with the key this server has. */
  locked: boolean;
}

/** `GET /api/push`: where the project's commits go, and how many are not there yet, as far as this repository knows. Asks nobody on the network and starts no program of the repository. */
export interface PushState {
  /** This person holds `push` and the server may write. */
  can: boolean;
  /** This person may accept an address (`credentials` or `hub.admin`), and the server may write. */
  canAccept: boolean;
  /** Why no push can be made now, as a sentence; null when one can. */
  refused: { code: PushRefusal; reason: string } | null;
  branch: string | null;
  /** The repository: its folder's name, whether it is the project's folder itself, and in a hub the IDs of all its projects in there that this person may open, this one included. */
  repository: { name: string; own: boolean; projects?: string[] } | null;
  /** The repository has a remote named `origin`, whether dp can use it or not. Null: dp could not look (it does not read this repository, or git did not answer). */
  hasRemote: boolean | null;
  /** What the remote `origin` is; only for a person who may push or accept. Null: there is none, or dp cannot use it (`remoteProblem`). */
  remote: { address: string; accepted: boolean; /** The saved token that may be used there, by its name. */ credential: string | null } | null;
  /** Why dp does not push to the remote that git has. It never holds the address: that can hold a sign-in. */
  remoteProblem?: string;
  /** An address somebody proposed that nobody has accepted yet; only for a person who may push or accept. */
  proposed?: { address: string; by: string | null; at: string };
  /** The saved git tokens that have a host; only for a person who may accept. */
  tokens?: PushToken[];
  /** Commits on this branch that the remote did not have when git last heard from it, and how many of them change something outside this project's `architecture/`. Null: git never heard from it. */
  known: { commits: number; other: number } | null;
  /** The last push that git noted here, also one made in a terminal. */
  lastPush: { at: string } | null;
  /** Null when the repository names no program; only for a person who may push. */
  programs?: GitPrograms | null;
}

/** A commit that a push would send. */
export interface PushCommit {
  sha: string;
  subject: string;
  /** It changes something outside this project's `architecture/`. */
  other: boolean;
}

/** `POST /api/push/look`: what a push would send now, after asking the remote. HTTP 200 also when the remote said no. */
export type PushLook =
  | {
      ok: true;
      address: string;
      branch: string;
      /** Commits the remote does not have, and how many of them change something outside this project's `architecture/`. */
      commits: number;
      other: number;
      /** The remote does not have this branch yet. */
      first: boolean;
      /** The newest 20 of them. */
      list: PushCommit[];
      /** Names what is shown here; a push sends it back, and is refused with "changed" when it does not hold any more. */
      of: string;
    }
  | { ok: false; code: PushRefusal; reason: string; /** What git printed, masked: its last lines. */ output?: string };

/** What a push did. */
export interface PushDone {
  address: string;
  branch: string;
  /** The commit the remote's branch is on now. */
  sha: string;
  commits: number;
  first: boolean;
  /** Which sign-in the remote took: git's own, or the saved token of this name. */
  token: string | null;
}

/** `POST /api/push` (`{of}`). HTTP 200 also when git, a hook or the remote refused. */
export type PushAnswer = { ok: true; push: PushDone; output?: string } | { ok: false; code: PushRefusal; reason: string; output?: string };

/** `POST /api/push/accept`: this address may be pushed to from here, with this saved token when git's own sign-in is refused (null: none). */
export interface PushAcceptInput {
  address: string;
  credential: string | null;
}

// ------------------------------------------------------------------ import file (COD-02, Stage B)

/** One problem found in an import file: where it is (a JSON pointer, RFC 6901, "" = the whole file) and what is wrong. */
export interface FieldError {
  pointer: string;
  message: string;
}

export const IMPORT_LEVELS = ["c1", "c2", "c3", "all"] as const;
export type ImportLevel = (typeof IMPORT_LEVELS)[number];
export const IMPORT_OBJECT_TYPES = ["person", "system", "container", "component"] as const;
export type ImportObjectType = (typeof IMPORT_OBJECT_TYPES)[number];
export const IMPORT_CONFIDENCE = ["high", "medium", "low"] as const;
export type ImportConfidence = (typeof IMPORT_CONFIDENCE)[number];
export const IMPORT_SOURCES = ["bmo", "script", "hand"] as const;
export type ImportSourceKind = (typeof IMPORT_SOURCES)[number];

/** Why the file says something. Review only: never written to the model. */
export type ImportEvidence = { kind: "file"; path: string; lines?: [number, number]; text?: string } | { kind: "user"; note: string } | { kind: "scan"; fact: string };

export interface ImportObject {
  /** The model ID (a slug: `isCleanId`). An ID already in the model means that object. */
  id: string;
  type: ImportObjectType;
  name: string;
  external?: boolean;
  /** Containers: a system's ID; components: a container's ID (in the file or the model). */
  parent?: string;
  description?: string;
  technologies?: string[];
  archType?: string;
  owner?: string;
  /** Tag group name to value; both must exist in the project's tag groups. */
  tags?: Record<string, string>;
  codePaths?: string[];
  /** Key code (COD-15) of a container or a component: at most `KEY_CODE_MAX`. Entries `checkKeyCode` does not find are left out with a warning. */
  keyCode?: KeyCodeEntry[];
  evidence?: ImportEvidence[];
  confidence?: ImportConfidence;
}

export interface ImportRelationship {
  /** Explicit model ID; leave out for `<source>--<target>`. Not allowed with `via`. */
  id?: string;
  source: string;
  target: string;
  /** What flows, e.g. "Sends payment requests"; never "uses". */
  description: string;
  technologies?: string[];
  kind?: string;
  /** The broker (queue, topic) that carries it: two relationships, source→via and via→target. */
  via?: string;
  /** The label of via→target (required with `via`). */
  viaDescription?: string;
  codePaths?: string[];
  evidence?: ImportEvidence[];
  confidence?: ImportConfidence;
}

export interface ImportFlow {
  title: string;
  description?: string;
  /** `relationship`: a relationship's ID in the file or the model, or `<source>--<target>` of a file relationship (a `via` leg too). */
  steps: { relationship: string; note?: string }[];
}

export interface ImportDecision {
  title: string;
  status: "proposed";
  context: string;
  decision: string;
  alternatives?: { name: string; whyNot?: string }[];
  /** Element and relationship IDs (as for flow steps). */
  affects?: string[];
  evidence?: ImportEvidence[];
}

/** An import file, schema version 1 (src/import/schema.ts holds the JSON Schema). */
export interface ImportFile {
  schemaVersion: 1;
  promptVersion?: string;
  level: ImportLevel;
  source?: { kind: ImportSourceKind; backend?: string; model?: string };
  objects: ImportObject[];
  relationships: ImportRelationship[];
  flows?: ImportFlow[];
  decisions?: ImportDecision[];
  ignore?: string[];
  questions?: string[];
  assumptions?: string[];
}

/** Why a field of an existing object was left as it is. `outside-paths`: key code outside the code paths the model has. */
export type ImportKeptReason = "your-edit" | "not-empty" | "catalog" | "exists" | "outside-paths";

export interface ImportReportItem {
  id: string;
  what: "element" | "relationship" | "flow" | "decision";
  name: string;
  /** Fields written (created, updated) or concerned. */
  fields: string[];
}

export interface ImportKept {
  id: string;
  what: ImportReportItem["what"];
  name: string;
  field: string;
  reason: ImportKeptReason;
  message: string;
}

/** What an import did to the draft, per object. */
export interface ImportReport {
  created: ImportReportItem[];
  updated: ImportReportItem[];
  /** Fields (or whole flows and decisions) left as the model has them. */
  kept: ImportKept[];
  /** Objects an earlier import wrote, at this file's level, that this file does not mention. Never deleted. */
  notInImport: ImportReportItem[];
  /** Objects the file names whose values the model already has. */
  unchanged: number;
}

export interface ImportCheck {
  errors: FieldError[];
  warnings: FieldError[];
}

// ------------------------------------------------------------------ import review (COD-02, Stage B)

/** Computed by the tool from evidence it can check (src/import/review.ts), never taken from the file's `confidence`. */
export const REVIEW_LEVELS = ["verified", "partly", "unverified"] as const;
export type ReviewLevel = (typeof REVIEW_LEVELS)[number];
export const REVIEW_DECISIONS = ["pending", "accepted", "rejected"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];
export type ReviewItemKind = "object" | "relationship" | "flow" | "decision";

/**
 * One check behind a review level:
 * - `scan-fact`: a cited scan fact is in evidence.json (and its file is still there);
 * - `user-note`: stated by the user;
 * - `manifest-path`: a manifest (package.json, Dockerfile, compose, ...) found by the scan sits at a mapped code path;
 * - `manifest-service`: the scan found a dependency, image or host of a known service with the item's name;
 * - `file-exists`, `lines-exist`, `text-found`: a cited file, its lines, and the item's name or the quoted text in them;
 * - `import-edge`: for a relationship between two components with mapped code, an import from one's code to the other's;
 * - `flow-step`: the level of each step of a flow;
 * - `no-evidence`: nothing was cited.
 */
export type ReviewRule = "scan-fact" | "user-note" | "manifest-path" | "manifest-service" | "file-exists" | "lines-exist" | "text-found" | "import-edge" | "flow-step" | "no-evidence";

export interface ReviewCheck {
  rule: ReviewRule;
  ok: boolean;
  path?: string;
  line?: number;
  note?: string;
}

/** The review of one item of an import draft. Key: `object:<id>`, `relationship:<id>`, `flow:<flow key>`, `decision:<slug>`. */
export interface ReviewItem {
  kind: ReviewItemKind;
  /** The name shown (object name, relationship label, flow or decision title) when last checked. */
  name: string;
  /** Where the item is in the import file (JSON pointer). */
  pointer: string;
  level: ReviewLevel;
  checks: ReviewCheck[];
  decision: ReviewDecision;
  /** Who accepted or rejected it. For an item the interview accepted: who built the draft (they hold the draft right). */
  by?: string;
  /** Interview (COD-17): the cards this item comes from. Rejecting the item opens each of them again. */
  cards?: string[];
  /** Interview: what a person typed on those cards (never a value dp offered). It counts as said by a person for this item only. */
  typed?: string[];
  /** Interview: who answered those cards, when that is not only `by`. */
  answeredBy?: string[];
  /** Typed guidance for the next BMO turn, stored as written. */
  feedback?: string;
  /** A relationship whose description the import replaced: the description before ("" when it had none). Shown as "Was: ...". */
  oldDescription?: string;
}

/** `architecture/import/reviews/<draftId>.json`. */
export interface ReviewState {
  schemaVersion: 1;
  /** sha1 of `architecture/import/files/<draftId>.json`, the import file the draft was made from. */
  importFileSha1: string;
  /** The import file's revision (1 for the first; a revised file from BMO counts up). */
  revision: number;
  items: Record<string, ReviewItem>;
  draftFeedback?: string;
}

// ------------------------------------------------------------------ import: scan, intake, analysis, handoff (COD-02, Stage B)

/** The C4 levels the scan and the analysis count: c4 is the files. */
export type ScanLevel = "c1" | "c2" | "c3" | "c4";
export type IntakeDepth = ScanLevel;

/** A system in the shipped list of known services, or one the intake adds. */
export interface KnownService {
  match: { npm?: string[]; pypi?: string[]; go?: string[]; maven?: string[]; cargo?: string[]; gem?: string[]; composer?: string[]; nuget?: string[]; image?: string[]; host?: string[] };
  /** The external system's name, as it would appear on a diagram. */
  system: string;
  /** A short category: payments, identity, email, sms, analytics, search, maps, llm, feature-flags, monitoring, error-tracking, database, cache, queue, object-storage. */
  category: string;
  /** The `dp.archType` the object would get (database, cache, queue, storage, cloud, service). */
  archType?: string;
}

export interface IntakeSettings {
  /** Files walked before the scan stops (the rest is recorded in `limits`). */
  maxFiles: number;
  /** Bytes of one file that are parsed; larger files are listed in `limits`, not parsed. */
  maxFileBytes: number;
  /** Folder depth below the code root. */
  maxDepth: number;
  /** Component candidates are folders up to this depth below a container's source root. A folder that only leads to one other folder (tests and data aside) is not counted. */
  componentDepth: number;
  /** A folder is a component candidate when it holds at least this many source files directly. */
  componentMinFiles: number;
  /** Assumed review time per item (a guess, not measured). */
  secondsPerItem: number;
  /** The recommendation rules recommend "step by step" above these numbers. */
  stepByStep: { files: number; containers: number; passes: number };
  /** Tokens one BMO pass can read (a backend setting). */
  passBudgetTokens: number;
}

/** The answers to the questions the code cannot give: `architecture/import/intake.json`. */
export interface Intake {
  schemaVersion: 1;
  system: { name: string; purpose: string };
  audience: string;
  scope: { include: string[]; exclude: string[]; otherRepos: string[] };
  depth: IntakeDepth;
  ownership: string;
  runtime: string;
  glossary: { term: string; means: string }[];
  /** Globs of files and folders the scan and BMO must not open. */
  mustNotOpen: string[];
  /** Extra or overriding known services; looked at before the shipped list. */
  services: KnownService[];
  settings: IntakeSettings;
}

export interface IntakeError {
  /** A field path such as `settings.maxFiles` or `scope.include[1]`; "" for the file as a whole. */
  path: string;
  message: string;
}

/** One thing the scan found, with the file it comes from. `id` is `kind:path:name`; an import file cites it as `{"kind": "scan", "fact": id}`. */
export interface ScanFact {
  id: string;
  level: ScanLevel;
  kind: string;
  name: string;
  path: string;
  line?: number;
  detail?: string;
  /** The external system a known-services match names (C1 and C2 facts). */
  system?: string;
}

/** A scan cap that was hit (never silent). */
export interface ScanLimit {
  kind: string;
  path?: string;
  detail: string;
}

// The lists the interview needs (Wave 15a). They sit beside `facts` because every C2 and C3 fact is a candidate, and none of
// these is one. All are optional in evidence.json: read them through `additionsOf` (src/import/scan.ts).

export const SCAN_ECOSYSTEMS = ["npm", "pypi", "go", "maven", "cargo", "gem", "composer", "nuget"] as const;
export type ScanEcosystem = (typeof SCAN_ECOSYSTEMS)[number];

/** A package no known service matches. One entry per ecosystem and name, at the first manifest by path. */
export interface UnknownDependency {
  ecosystem: ScanEcosystem;
  name: string;
  path: string;
  line?: number;
  /** Used only for development, or pulled in by another package: asked in the second list. */
  aside?: "dev" | "indirect";
  /** How many other manifests name it. */
  more?: number;
}

/** A service of a compose file. */
export interface ComposePart {
  path: string;
  name: string;
  line: number;
  /** The folder it is built from ("." = the code folder). */
  folder?: string;
  image?: string;
  /** It publishes a port: a sign of a web part. */
  ports?: true;
  /** Why it looks like a local test tool. */
  devOnly?: "image" | "profile" | "file";
}

/** One service of a compose file names another. The value of a variable is never kept. */
export interface ComposeLink {
  path: string;
  line: number;
  from: string;
  to: string;
  by: "depends_on" | "env";
  variable?: string;
  scheme?: string;
}

/** A line of the CODEOWNERS file that counts, in file order (the last match wins). A line with no owner has `owners: []`. */
export interface OwnerRule {
  path: string;
  line: number;
  pattern: string;
  owners: string[];
}

/** What a manifest says it is. */
export interface ScanPackage {
  path: string;
  ecosystem: ScanEcosystem;
  name?: string;
  description?: string;
}

/** The first paragraph of prose of a README. */
export interface ReadmeText {
  path: string;
  line: number;
  text: string;
}

/** A folder left out of the components because of its name (tests, docs, ...). Its files still count as evidence. */
export interface SkippedFolder {
  path: string;
  /** The part of the path that has the name. */
  segment: string;
  /** The container root it is below ("." = the code folder). */
  root: string;
  files: number;
}

/**
 * Where an import edge can be seen: from folder, to folder, file, line, and the import's own text as it stands in that line
 * (at most 200 characters; left out when it looks like a secret, so evidence of an import quotes it only when it is there).
 */
export type ImportLineExample = [from: string, to: string, file: string, line: number, spec?: string];

/** A workload of a Kubernetes file (Deployment, StatefulSet, CronJob) that is a fact, with what it runs. */
export interface ScanWorkload {
  path: string;
  line: number;
  name: string;
  kind: string;
  /** The image of its one container, without the tag, as for a compose service. */
  image?: string;
}

/** What a scan was made with. `base`: sha1 of the scope, the closed paths and the scan settings. */
export interface ScanInputs {
  base: string;
  /** The container roots really used, sorted. */
  roots: string[];
  /** Folders a person added back to the components, sorted. */
  addBack: string[];
}

export interface EvidenceAdditions {
  inputs: ScanInputs;
  unknownDependencies: UnknownDependency[];
  composeParts: ComposePart[];
  composeLinks: ComposeLink[];
  ownerRules: OwnerRule[];
  packages: ScanPackage[];
  readmes: ReadmeText[];
  skippedComponents: SkippedFolder[];
  importExamples: ImportLineExample[];
  /**
   * Imports between files of one container of which at least one lies in no component folder: a file stands for itself, one in
   * a component folder for that folder. One entry per pair, the first file and line.
   */
  fileImports: ImportLineExample[];
  workloads: ScanWorkload[];
}

/** What the import page needs of `evidence.json` (the facts themselves stay on the server). */
export interface EvidenceSummary {
  /** Facts per level. */
  facts: Record<ScanLevel, number>;
  files: {
    total: number;
    byLanguage: Record<string, number>;
    /** Source files in languages whose imports are not read, by language. */
    notAnalysable: Record<string, number>;
    binary: number;
    /** Folders and files left out by a rule. */
    skipped: number;
  };
  /** Folder-to-folder import edges found. */
  imports: number;
  /** Imports that match several files, so no edge was counted for them (Wave 5b). */
  ambiguousImports: number;
  /** True when the file was written by an earlier dp or with an earlier table of code patterns (Wave 5b): it is still used, and a new scan may find more. */
  stale: boolean;
  notParsed: { path: string; reason: string }[];
  limits: ScanLimit[];
  /** Packages no known service matches. */
  unknownDependencies: number;
  /** Folders left out of the components because of their names: the first 200, and how many there are. */
  skippedComponents: SkippedFolder[];
  skippedComponentsTotal: number;
}

export type LevelState = "not started" | "in progress" | "final" | "stopped here";

export interface AnalysisCandidate {
  /** `c1:system:Stripe`, `c1:host:api.acme.com`, `c1:webhook:/webhooks/x`, `c2:<slug>`, `c3:<folder>`. */
  id: string;
  level: ScanLevel;
  /** For C1: system, host, webhook. For C2 the main fact kind. C3: component-dir. */
  kind: string;
  name: string;
  /** Files (C3: the folder) the evidence comes from. */
  paths: string[];
  /** Bytes of those files (C3: of the source files in the folder). */
  bytes: number;
  /** `rejected`: a person said in the interview that it is not part of the model (kept in interview.json, never in ignore.json). */
  status: "accepted" | "ignored" | "rejected" | "left";
  /** The model object that decided it. */
  matchedBy?: string;
  factIds: string[];
}

export interface LevelAnalysis {
  level: ScanLevel;
  state: LevelState;
  /** False for levels deeper than the intake's depth: not counted in the totals. */
  inScope: boolean;
  candidates: number;
  accepted: number;
  ignored: number;
  /** Rejected in the interview. */
  rejected: number;
  /** accepted + ignored + rejected */
  decided: number;
  /** Candidates not decided yet. */
  undecided: number;
  /** Model objects of this level with no description. */
  needDescription: number;
  /** Relationships of this level with no label or the label "uses". */
  needLabel: number;
  /** undecided + needDescription + needLabel. */
  left: number;
  lowConfidence: number;
  /** Review items: left + low-confidence. 0 for C4. */
  effortItems: number;
  /** Bytes BMO would read for the level (all its candidates). */
  bytes: number;
  tokens: number;
  passes: number;
  items: AnalysisCandidate[];
  /** C4 only: files not under any element's code path and not ignored (the first 200, sorted), and how many there are. */
  unmapped?: string[];
  unmappedTotal?: number;
}

export interface AnalysisRule {
  rule: string;
  fired: boolean;
  value: number;
  threshold: number;
}

/** The import readiness analysis (`architecture/import/analysis.json`): what is decided, what is left, what it would cost. */
export interface Analysis {
  schemaVersion: 1;
  depth: IntakeDepth;
  levels: LevelAnalysis[];
  totals: {
    candidates: number;
    decided: number;
    left: number;
    effortItems: number;
    tokens: number;
    passes: number;
    /** Intake questions the file leaves empty (counted as left). */
    intakeUnanswered: string[];
    /** C4: files outside every component, an upper bound until C3 is final. */
    unmappedFiles: number;
  };
  recommendation: { mode: "step-by-step" | "one-go"; rules: AnalysisRule[] };
  /** What the scan cannot see, in words. */
  cannotSee: string[];
  /** Final levels whose earlier levels are not decided. */
  broken: string[];
}

export type BmoTaskId =
  | "import-level"
  | "describe-to-model"
  | "explain"
  | "decision-from-draft"
  | "draft-summary"
  | "challenge"
  | "suggest-labels"
  | "ask"
  | "help"
  | "propose-key-code"
  | "resolve-imports"
  | "antipattern-review"
  | "check-decisions"
  | "propose-ratings"
  | "digest-summary"
  | "talk";
export type BmoTaskOutput = "import-file" | "text" | "decision";

/** `architecture/import/handoff/handoff.json`: which task and prompt the handoff folder is for. */
export interface HandoffManifest {
  task: BmoTaskId;
  promptVersion: string;
  /** The template, `id@version` (handoffs written before Wave 1 have none). */
  template?: string;
  output: BmoTaskOutput;
  /** sha1 over the system and user text. */
  hash: string;
  /** Wave 33, a turn of a stored conversation: what the answer's field `dp` must say, so an answer to another prompt is told apart. */
  tag?: string;
  /** Wave 20, a turn of a stored conversation: its ID, so that the prompt goes when the conversation is deleted. */
  conversation?: string;
  /** Wave 20: the hash of the `result.json` that dp read and could not use, so that writing the same prompt again does not keep it. */
  refused?: string;
  /** The hash of the `result.json` that dp read and used, for a prompt of no conversation (after one of a conversation the folder is emptied). An answer with neither mark is unread. */
  taken?: string;
  /** BMO's own handoff: the seal of the computer that wrote the prompt. An answer beside a manifest without it can have come with a repository, and is not kept as the one to this prompt. */
  seal?: string;
  files: string[];
}

/** The import handoff (or BMO's own handoff, `POST /api/bmo/handoff`) just written: the manifest, the prompt text for "Copy the prompt", where the files are and the line for the coding agent. */
export interface HandoffOffer extends HandoffManifest {
  prompt: string;
  /** The folder, relative to the project folder. */
  folder: string;
  /** The one line to give a coding agent. */
  instruction: string;
  estTokens: number;
  /** Wave 33, an import or labels asked in one prompt: it leaves something out for its size that parts would hold. */
  split?: BmoSplitHint;
  /** As `BmoPreview.lost`. */
  lost?: string;
  /** Wave 15b, a level of an import: what of the guided import is in the prompt. */
  told?: HandoffTold;
}

/** What of the guided import a prompt holds, for the person who copies it: whole sentences, shown as they are (Wave 15b). */
export interface HandoffTold {
  /**
   * What BMO is told: "BMO is told your answers about the system, 3 more of your answers, your answers on the checklist, your feedback
   * on drafts, what you wrote about the project and what is in docs/plan.md." What there is none of is left out; with nothing at all "BMO is told nothing you typed yet."
   */
  text: string;
  /** One sentence for each file a person named that is not in the prompt ("notes.md is on this computer, so it is not in the prompt. Your agent can open it itself."). Never a path on a person's computer, only the name. */
  notSent: string[];
}

/** What `GET /api/import` says about an import draft. */
export interface ImportDraftSummary {
  draftId: string;
  title: string;
  author: string | null;
  byLevel: Record<ReviewLevel, number>;
  byDecision: Record<ReviewDecision, number>;
  /** Pending items whose level is unverified: they need an explicit accept. */
  lowConfidence: number;
  total: number;
}

/** The import page's state (`GET /api/import`; the scan, intake, ignore and level routes answer with it too). evidence and analysis are null before the first scan. */
export interface ImportOverview {
  evidence: EvidenceSummary | null;
  analysis: Analysis | null;
  intake: Intake;
  intakeErrors: IntakeError[];
  state: { ignore: string[]; levels: Record<ScanLevel, boolean> };
  handoff: HandoffManifest | null;
  importDrafts: ImportDraftSummary[];
  /** The questions of the interview (null before the first scan). */
  interview: InterviewSummary | null;
  /** Candidates rejected in the interview: shown beside Finalize. */
  rejected: InterviewRejected[];
  /**
   * Set when an LLM is configured, so the page and `dp scan` may say how much BMO would read (decided here only). `cost`: of
   * the input, in the currency of the price a person set, or null with no price.
   */
  bmoSize: { cost: number | null } | null;
}

// ------------------------------------------------------------------ digests (COD-13, Wave 22)

/** The parts that have a digest: containers (C2) and components (C3) of the main model. */
export type DigestLevel = Extract<ScanLevel, "c2" | "c3">;

/**
 * Where a digest stands. `none`: never built. `current`: the code, the code paths and the scan facts are as they were. `closed`: it names a
 * path that dp may not open any more, so nothing of it is shown or sent. `unreadable`: a file is there that is no digest dp can read.
 * `not-checked`: dp cannot say, or did not get to it in time; never `current` then.
 */
export type DigestState = "none" | "current" | "changed" | "closed" | "unreadable" | "not-checked";

/** What is different since a digest was built. */
export interface DigestChange {
  /** Files whose text changed, that are new in this part, and that are gone from the code folder. */
  changed: number;
  added: number;
  gone: number;
  /** Files that are still there: those that belong to another part now, and those that are not among the code of any, or count as no code here any more. */
  moved: number;
  left: number;
  /** The first of them, in path order. */
  paths: string[];
  /** False: dp did not compare every file, so there can be more. */
  counted: boolean;
  /** Something changed among the files that a digest of very many files counts and does not name. */
  unnamed: boolean;
  /** The number of docs, data files, tests and samples, or files of types dp does not know there changed. */
  others: boolean;
  /** The part has other code paths now. */
  codePaths: boolean;
  /** The last code scan says something else about the part. */
  facts: boolean;
  /** Another version of dp made it, which finds other things in the same files. */
  reader: boolean;
  /** Of a container: how many parts inside are out of date, and how many have no digest. */
  inside: number;
  missing: number;
}

/** A summary that BMO wrote for a digest: the one that waits for a person, else the accepted one. */
export interface DigestSummary {
  state: "proposed" | "accepted";
  /** Who asked for it, or who the project's files say accepted it. */
  by?: string;
  /** When: a time (ISO 8601), or the day (YYYY-MM-DD) of an accepted one. */
  at?: string;
  /** It was written for an earlier state of the digest. */
  outOfDate?: boolean;
}

/** An accepted summary that is there and is not shown. */
export interface DigestHiddenSummary {
  /** Why, with the name of the file, in words; never what the summary says, nor the path that it names. */
  why: string;
  /** What `discard` takes to remove it. Not set: it is a file that dp did not write, or that somebody changed, and dp leaves it. */
  hash?: string;
}

/** Files of types that dp does not know, below the code paths of a part: dp neither reads them nor calls them data. */
export interface UnknownFiles {
  files: number;
  /** Their endings (".vue") with how many files have each, the most first. A file whose ending is no plain one, or that has no room here, is only in `files`. */
  endings: readonly (readonly [ending: string, files: number])[];
}

/** One part of the model and its digest. A container's is put together from its own and those of the parts inside. */
export interface DigestRow {
  id: string;
  name: string;
  level: DigestLevel;
  /** The container of a component, the system of a container. */
  parent: string | null;
  /** Its code paths in the model. */
  paths: string[];
  /** How many code files the digest was made from; null without one. */
  files: number | null;
  /** And how many files of types that dp does not know lie beside them. Not there when there are none. */
  unknown?: UnknownFiles;
  /** The day it was built (YYYY-MM-DD; of a container: the oldest of those it is put together from); null without one. */
  built: string | null;
  /** It was built on this computer: only then can an answer of BMO cite it as a fact. */
  here: boolean;
  state: DigestState;
  /** Why, in words; "" when there is nothing to say. */
  why: string;
  /** With the state `changed`. */
  changed?: DigestChange;
  /** The file with its text for people is missing, or it is not as dp wrote it: a sentence. The page and BMO do not go by that file. */
  textProblem?: string;
  summary: DigestSummary | null;
  hiddenSummary?: DigestHiddenSummary;
}

/** Where `MAP.md` stands. */
export interface DigestMapState {
  state: Extract<DigestState, "none" | "current" | "changed" | "not-checked">;
  why: string;
}

/** Files of a part that is no longer in the model. */
export interface GoneDigest {
  /** Its ID; the name of its files when no record says it. */
  id: string;
  /** Names of files in `architecture/import/digests/`. */
  files: string[];
  /** One of them is an accepted summary, which dp never removes. */
  summary: boolean;
}

/** `GET /api/digests` */
export interface DigestsResponse {
  rows: DigestRow[];
  map: DigestMapState;
  gone: GoneDigest[];
  /** Containers and components without code paths, which can have no digest. */
  noCode: number;
  /** How many of `rows` are out of date, and how many dp did not check. */
  changed: number;
  notChecked: number;
  /** Why dp cannot look at the digests, or at the code, at all. */
  problem?: string;
}

/** `GET /api/digests/:id`: the row, and the digest as Markdown, or null where nothing may be shown. */
export interface DigestResponse extends DigestRow {
  markdown: string | null;
  /** The summary in the project's files. dp says no more of it than they do: "The project's files say NAME accepted this on DATE". */
  accepted: DigestSummaryText | null;
  /** What BMO wrote and nobody accepted yet: on the computer it was asked on, and for a person who may keep or accept one (`import` or `edit`). */
  proposal: (DigestSummaryText & { model: string | null }) | null;
}

/** The text of a summary: one paragraph, plain text. */
export interface DigestSummaryText {
  text: string;
  by: string | null;
  /** As in `DigestSummary`. */
  at: string;
  /** It was written for an earlier state of the digest. */
  outOfDate: boolean;
  /** What `POST /api/digests/:id/summary` takes, so that a person decides about the text they saw. The same text has another one when it was accepted. */
  hash: string;
}

/** `POST /api/digests/:id/summary`: put BMO's summary into the project's files, or remove a summary: the proposal or the accepted one, whichever has this `hash`. The answer is a `DigestResponse`. */
export interface DigestSummaryRequest {
  do: "accept" | "discard";
  hash: string;
}

/** The most parts that one build can be asked for by their IDs. */
export const DIGEST_IDS_MAX = 1000;
/** `POST /api/digests/build`: these parts (a container with what is inside), those of a level, or with neither all of them. */
export type DigestBuildRequest = { ids: string[] } | { level: DigestLevel } | Record<string, never>;

/** What a build did. */
export interface DigestBuildResult {
  /** The IDs whose digest is new or has other contents now, and those that were built again with the same. */
  built: string[];
  unchanged: string[];
  /** The IDs of the digests that were removed, because the part is gone from the model. */
  removed: string[];
  refused: { id: string; why: string }[];
  /** Files of parts that are gone which dp leaves: accepted summaries, and files that somebody changed. */
  gone: GoneDigest[];
  /** Code files that dp could not read. */
  notRead: number;
  /** What else there is to say, such as why the digests do not count as built on this computer. */
  notes: string[];
}

// ------------------------------------------------------------------ the guided import interview (COD-17, Wave 15a)

export const INTERVIEW_LEVELS = ["c1", "c2", "c3"] as const;
export type InterviewLevel = (typeof INTERVIEW_LEVELS)[number];
/** 1 what the code cannot say, 2 confirm what dp found, 3 fill the gaps, 4 describe. */
export type InterviewStep = 1 | 2 | 3 | 4;

/** Every card accepts this choice too (key 0, "I don't know"). It is not in `choices`. */
export const DONT_KNOW = "dont-know";
/** Set by dp when a person rejects the item in the review of a draft. No card offers it, so the card opens again. */
export const REJECTED_IN_REVIEW = "rejected";

/**
 * An option of a pick, a list of ticks or a row. IDs that dp reads: `el:<model ID>`, `card:<card ID>` (what that card adds)
 * and, for a typed one, `new:<text>`. Anything else is a fixed key of the field.
 */
export interface InterviewOption {
  id: string;
  label: string;
  detail?: string;
  /** Heading the option stands under ("Used only for development"). */
  group?: string;
}

/**
 * The options of a field. A list that several cards can share is sent once, in `InterviewSection.lists`: the field names it, and
 * `but` is the option to leave out (the card's own thing), so a section grows with its cards and not with their square. `rowsOf`: what
 * the rows of this card name is left out too, it is no answer to its own question. Read it through `optionsOf` or `filledCard`
 * (interviewOptions.ts), on the server too.
 */
export type InterviewOptions = InterviewOption[] | { list: string; but?: string; rowsOf?: string };

/** A text of the repository a person may take ("Use this"), with where it stands. */
export interface InterviewOffer {
  text: string;
  path?: string;
  line?: number;
}

export interface InterviewColumn<O extends InterviewOptions = InterviewOptions> {
  key: string;
  label: string;
  max: number;
  required?: true;
  /** A choice instead of text. */
  options?: O;
  /** With `options`: the label of "type a new one". */
  typed?: string;
}

interface InterviewFieldBase {
  key: string;
  label: string;
  required?: true;
  hint?: string;
}

/**
 * A field of a card. `value` is dp's prefill, always shown and always editable.
 * - `each`: one option per listed item (one row per left-out folder);
 * - `rows`: rows a person adds;
 * - `keyCode`: files and names in them; suggestions and search load on demand (`/api/import/interview/files` and `/search`).
 */
export type InterviewField<O extends InterviewOptions = InterviewOptions> = InterviewFieldBase &
  (
    | { kind: "text"; max: number; lines?: number; value?: string; offers?: InterviewOffer[] }
    | { kind: "pick"; options: O; value?: string; typed?: string; max?: number }
    | { kind: "ticks"; options: O; value?: string[]; typed?: string; max?: number }
    | { kind: "each"; items: InterviewOption[]; options: InterviewOption[]; value: string }
    | { kind: "rows"; columns: InterviewColumn<O>[]; max: number }
    | { kind: "keyCode"; name: string; paths: string[]; max: number }
  );

/** The ticked ones, and the ones a person saw and left: a package added later is in neither. */
export interface InterviewTicks {
  yes: string[];
  no: string[];
}
/** text and pick: a string. ticks: `InterviewTicks`. each: item ID to option ID. rows: a list of records. keyCode: entries. */
export type InterviewValue = string | InterviewTicks | Record<string, string> | Record<string, string>[] | KeyCodeEntry[];

export interface InterviewChoice<O extends InterviewOptions = InterviewOptions> {
  key: string;
  label: string;
  hint?: string;
  /** Asked when this choice is picked. The card's own fields are shown all the time. */
  fields?: InterviewField<O>[];
  /** Picking it adds questions. */
  opens?: true;
}

/** A file named as context: a path in the code folder, or a path on a person's computer (stored text only, never opened by the interview). */
export type InterviewFileRef = { code: string } | { local: string; name: string };

/** An end of a line as an answer stores it: our own system, something on main, or what a card adds (a row or a ticked file: its key behind `#`). */
export type InterviewEnd = "own" | `el:${string}` | `card:${string}`;

/**
 * What a build needs of something BMO found, besides the values of the answer (name, description, label, technology), since
 * bmo-suggestions.json is not in git (Wave 15b). Everything in it was on the card (`InterviewCard.codePaths`, `saw`): what the page
 * does not show is not stored here and not written.
 */
export type InterviewFromBmo = (
  | {
      kind: "object";
      type: ImportObjectType;
      /** BMO's name for it, as it stands in the question. The one to write is the value `name`. */
      name: string;
      external?: true;
      codePaths?: string[];
    }
  | {
      kind: "line";
      /** What the ends were when the card was shown. A name BMO uses can be another thing on main later. */
      from: InterviewEnd;
      to: InterviewEnd;
    }
) & {
  /** What BMO points to, as the card's `saw` lists it: at most 8. */
  cites?: Exclude<ImportEvidence, { kind: "user" }>[];
};

export interface InterviewAnswer {
  choice: string;
  /** Every value the page showed for this answer, prefills included. The values of the `about:` cards that have a place in intake.json are only there. */
  values?: Record<string, InterviewValue>;
  /** Set by the server only: values that are dp's own text (`scan`) or BMO's (`bmo`, 15b), by field. Never evidence that a person said it. */
  taken?: Record<string, "scan" | "bmo">;
  note?: string;
  files?: InterviewFileRef[];
  /** What the card would have written when it was answered (`InterviewCard.of`). On an answer of step 1 with `taken`: the mark of the text it put into intake.json. */
  of?: string;
  /** Answered through "Approve all of these". */
  all?: true;
  /** Only on the "yes" of a `bmo:` card, and set by the server only. Any other answer to one holds the choice alone: what BMO proposed and nobody wants stays out of git. */
  bmo?: InterviewFromBmo;
  /** Set by the server only, on an answer that a rejection in a review replaced: what was there, or null when there was no answer. Its values stay where they are. When the item is accepted after all, it comes back. */
  was?: Pick<InterviewAnswer, "choice" | "all" | "by" | "at"> | null;
  by: string | null;
  at: string;
}

/**
 * - `open`: no answer yet; `answered`; `unknown`: "I don't know";
 * - `changed`: answered, but what it would write is not what the person saw, or a choice is not offered any more: it is not built;
 * - `inModel`: the main model has it. Read-only, no choices, counts as answered.
 */
export type InterviewCardState = "open" | "answered" | "unknown" | "changed" | "inModel";

export interface InterviewCard<O extends InterviewOptions = InterviewOptions> {
  id: string;
  step: InterviewStep;
  /** The group's ID (`InterviewSection.groups`). */
  group: string;
  /** Plain text, never Markdown. */
  question: string;
  why: string;
  /** The name the question is about, as it stands in `question`, for a page that wants it bold. */
  name?: string;
  /** What dp saw, at most 8, with file and line. On a `bmo:` card: what BMO points to, which dp did not check. */
  saw: { text: string; path?: string; line?: number }[];
  basis: "computed" | "approximate" | "heuristic" | "standing" | "person" | "bmo";
  /** At most 4. The first is dp's proposal. */
  choices: InterviewChoice<O>[];
  fields: InterviewField<O>[];
  /** dp backs its proposal with the code: Enter takes the first choice, and "Approve all" may cover it. */
  backed: boolean;
  /** The card whose answer opened this one. */
  after?: string;
  /** Fingerprint of everything an answer to this card would write. Send it back with the answer. */
  of: string;
  state: InterviewCardState;
  /** One sentence: why it is `changed`, or what it is in the model. */
  note?: string;
  answer?: InterviewAnswer;
  /** The element or relationship on main (`inModel`). */
  modelId?: string;
  /** A `check:` card: answered through the checklist (`readBmoId` gives the item). */
  via?: "checklist";
  /** Something BMO found (`bmo:<section>:object:…`): every file and folder of the code that "yes" links to it. The page shows each of them. */
  codePaths?: string[];
}

/** A card with every list in its place (`filledCard`): what the page shows and what a save is checked against. */
export type FilledCard = InterviewCard<InterviewOption[]>;
export type FilledField = InterviewField<InterviewOption[]>;

/** One question of "Question x of y": one card, or a page with a row per card. */
export interface InterviewPage {
  /** The card's ID; for a page of rows `rows:<group>`. It is the last part of the address. */
  id: string;
  title: string;
  group: string;
  rows: boolean;
  /** In order, never empty. Every card of the section is in exactly one page. */
  cards: string[];
}

/** Counted in pages. BMO's own questions stand on one page and are counted one by one. total = answered + unknown + left. */
export interface InterviewCounts {
  total: number;
  /** Pages whose cards are all answered or in the model. */
  answered: number;
  /** Pages with nothing left where at least one card is "I don't know". */
  unknown: number;
  /** Pages with a card that is open or changed. */
  left: number;
  /** Standing questions added because the scan found little to ask about. */
  standing: number;
  cards: { total: number; left: number };
}

export interface InterviewSection {
  /** `about`, `c1`, `c2`, `c3` (which containers to look inside), `c3:<container ID>`, or `bmo` (BMO's questions, from the checklist). */
  id: string;
  /** null: `about` and `bmo`, which no draft is made of. */
  level: InterviewLevel | null;
  container?: { id: string; name: string };
  title: string;
  /** `off`: deeper than the depth chosen; `waiting`: an earlier draft has to be applied; `final`: the level is final. No cards unless `open` or `final`. */
  state: "open" | "waiting" | "final" | "off";
  /** Why it waits, one sentence. */
  waiting?: string;
  groups: { id: string; step: InterviewStep; title: string }[];
  pages: InterviewPage[];
  cards: InterviewCard[];
  /** The options that fields of `cards` name (`InterviewOptions`), by the name they give. */
  lists: Record<string, InterviewOption[]>;
  counts: InterviewCounts;
  /** Answered cards a build has something to do with: what they say is not in the model yet. 0 unless the section is `open`. */
  ready: number;
  /** With `ready` 0 in an open section of a level: why a build would give nothing, one sentence. */
  idle?: string;
  /** Why this section cannot be built now, one sentence. */
  blocked?: string;
  /** The open draft made from this section. */
  draft?: { draftId: string; title: string };
  /** `c3`: component folders below no container of the model (the first 50). */
  unplaced?: string[];
}

/** General context: for BMO and for the reader, never evidence. The key is a section ID. */
export interface InterviewContext {
  text: string;
  files?: InterviewFileRef[];
  by: string | null;
  at: string;
}

/** An answer whose question is gone, because the scan or the model does not have what it was about any more. */
export interface InterviewDropped {
  id: string;
  choice: string;
  by: string | null;
  at: string;
  /** The other answers about the same thing (its line, its owner, its description, its files) that lost their question too, by ID. They are shown with it, and go with it. */
  also?: string[];
  /** It is about a container of the model that has no code of its own at its code paths: with the path put right, the question comes back. */
  noCode?: boolean;
}

export interface InterviewRejected {
  /** The candidate (`c2:api`). */
  id: string;
  level: InterviewLevel;
  name: string;
  by: string | null;
}

/**
 * What BMO proposes for one place of a card. It is worked out on every read and never approved, saved or built until a person takes it
 * (Wave 15b). There is one for a card, choice and field, and for a list of ticks one for each option.
 */
export interface InterviewSuggestion {
  card: string;
  /** The choice it belongs to, when that is not the answer the card stands on ("rename", "turn", "parts"). Without it: a field of the card as it stands. */
  choice?: string;
  /** Left out: BMO suggests the choice itself ("turn"). */
  field?: string;
  /** Left out with `field`. A text, an option of a pick or a list of ticks to take (`tick`: the option's ID), or files to open first. */
  value?: string | { tick: string } | KeyCodeEntry[];
  /** BMO says itself that it is not sure. */
  unsure?: true;
  /** Where BMO points to, by file or by a fact of the scan: at most 3, and only files that are open now. */
  cites: { path: string; line?: number }[];
}

/** Files BMO counts to the thing of a card beyond the card's own folder. No card takes them: text only. */
export interface InterviewAlso {
  card: string;
  paths: string[];
}

/** What is there of BMO in the guided import (Wave 15b). */
export interface InterviewBmo {
  /** In the order of the cards, then of their fields. */
  suggestions: InterviewSuggestion[];
  also: InterviewAlso[];
  /** The newest answer for each section ("c1", "c2", "c3:<container ID>") and for "labels". `old`: BMO answered before the last scan. */
  runs: Record<string, { at: string; by: string | null; model: string | null; old: boolean }>;
  /** Whole sentences, shown as they are: singular and plural are right, and what there is none of is not named. `section`: a section's ID, or "" for all of them. */
  notes: { section: string; text: string }[];
}

/** `GET /api/import/interview`. */
export interface InterviewResponse {
  /** null before the first scan, and when dp cannot make the questions from it (`problem` says so). */
  sections: InterviewSection[] | null;
  /** Why nothing can be saved or built (interview.json or intake.json cannot be read, or the questions cannot be made), one sentence. */
  problem: string | null;
  /** Why a new scan would show more, one sentence for a "Scan again" button. It never blocks by itself (`InterviewSection.blocked` does). */
  rescan: string | null;
  /** Where to go on: the first page with something open after the newest answer. */
  resume: { section: string; page: string } | null;
  context: Record<string, InterviewContext>;
  dropped: InterviewDropped[];
  /** Left out while there is nothing of BMO. */
  bmo?: InterviewBmo;
}

/** One answer of `InterviewSave`. `by`, `at`, `taken`, `all` and `bmo` are set by the server; sending them is an unknown key. */
export interface InterviewAnswerInput {
  choice: string;
  values?: Record<string, InterviewValue>;
  note?: string;
  files?: InterviewFileRef[];
  /** The card's `of` as the page showed it. A stale one is refused. */
  of: string;
  /**
   * The fields (and "note") that a "Use this" of BMO's filled and the person left as they were. The server cannot always tell: the
   * suggestion can be gone when the answer comes. It can only make a text count for less (`taken`), so it is safe to take from a page.
   */
  filled?: string[];
}

/** The body of `PUT /api/import/interview/answers`: what is given is merged by ID, null removes. */
export interface InterviewSave {
  answers?: Record<string, InterviewAnswerInput | null>;
  /** "Approve all of these": card ID to the `of` shown. Only backed, open cards with no empty required field are taken. */
  approve?: Record<string, string>;
  context?: Record<string, { text: string; files?: InterviewFileRef[] } | null>;
}

export interface InterviewSaveResult extends InterviewResponse {
  /** Cards of `approve` that were not taken, with the reason. */
  skipped: { id: string; why: string }[];
  /** What else the person should know, in sentences (a checklist that is full, closed paths added). */
  notes: string[];
}

/** `POST /api/import/interview/build`. */
export interface InterviewBuildRequest {
  /** `c1`, `c2` or `c3:<container ID>`. */
  section: string;
}

export interface InterviewBuildResult extends ImportDraftResult {
  section: string;
  title: string;
  /** Review items accepted because a person approved their card. */
  accepted: number;
  /** Review items that wait: approved with "Approve all", but dp could not check them. */
  pending: number;
  /** Names of accepted items dp could not check. */
  unchecked: string[];
  /** Cards whose answer the model has already. */
  unchanged: string[];
  /** Answers that are not in the draft, with the reason. */
  held: { card: string; why: string }[];
}

/** The 409 of the build: a draft of this section is still open. */
export interface InterviewDraftOpen {
  detail: string;
  draftId: string;
  title: string;
}

/**
 * What became of an answer of BMO's that was asked for the cards (`into: "cards"`, Wave 15b). No draft is made.
 * `stored: false`: dp does not keep it, and `proposal` is there to read once.
 */
export type BmoCardsMade =
  | {
      stored: true;
      section: string;
      /** The result in whole sentences ("BMO made 3 suggestions and found 1 more thing."), with a form of its own for nothing new. */
      text: string;
      /** Suggestions for dp's own cards, and cards for what only BMO found. */
      suggestions: number;
      extras: number;
      /** Questions and assumptions added to the checklist. */
      questionsAdded: number;
      /** The first page with something of this answer, or null when there is none. */
      first: { section: string; page: string } | null;
      warnings: FieldError[];
    }
  | { stored: false; section: string; reason: string; proposal: BmoPartProposal };

/** `POST /api/import/handoff/result` with `into: "cards"`, and `POST /api/bmo/conversations/:id/cards`. */
export interface ImportCardsResult {
  cards: BmoCardsMade;
  /** As in `ImportDraftResult`. */
  pasteNotes?: string[];
}

/** `GET /api/import/interview/files?card=`: for the card's key code field. */
export interface InterviewFilesAnswer {
  hints: KeyCodeHint[];
  /** Why the suggestions stopped early, or null. */
  cut: string | null;
  /** At most 500 files of the field's folders that dp may open. */
  files: string[];
  /** How many more there are. */
  more: number;
}

/** What the Import page and `dp scan` say of the interview. */
export interface InterviewSummary {
  /** Pages left in the sections that are open. */
  questions: number;
  /** C3: the sum of its sections. */
  levels: Record<"about" | InterviewLevel, InterviewCounts>;
  problem: string | null;
}

/** `GET /api/import/example`: the demo's ready-to-paste import file; `available` only when it passes the check against this project. */
export interface ImportExample {
  available: boolean;
  text: string;
}

/** `POST /api/import/file` and a handoff result that was accepted: the new draft. */
export interface ImportDraftResult {
  draftId: string;
  report: ImportReport;
  warnings: FieldError[];
  /** How many of the file's questions and assumptions were added to the checklist (REC-05). */
  checklistAdded: number;
  /** Notes of the paste check (for example: dp ignored the text around the JSON), only on a pasted reply. */
  pasteNotes?: string[];
}

/** `GET /api/import/review` (the draft selected by X-DP-Model). */
export interface ImportReviewResponse {
  review: ReviewState;
  /** Pending items that are unverified, in key order. */
  lowConfidenceKeys: string[];
  lowConfidence: number;
}

/** The answer of an item action: the review afterwards, and for a reject what was reset in the draft. */
export interface ReviewActionResult {
  review: ReviewState;
  reverted: string[];
  alsoRejected: string[];
}

export interface AcceptAllResult {
  review: ReviewState;
  accepted: string[];
  skipped: string[];
}

/** A comment thread about an object that applying a draft removes from the main model (REC-01): offered for deletion. */
export interface ApplyThread {
  id: string;
  kind: CommentKind;
  target: CommentTarget;
  /** The target's name in the main model as it is now (an element's name, "A → B: description", a diagram's title). */
  targetName: string;
  author: string;
  /** The first 120 characters of the thread's text. */
  text: string;
  /** Whether the requesting person may delete it: holds `comment`, and is its author or holds `comment.moderate`. */
  mayDelete: boolean;
}

/** `GET /api/drafts/:id/apply-preview`: the preview, plus the threads about objects the apply removes. */
export interface ApplyPreviewResponse extends ApplyPreview {
  threads: ApplyThread[];
  /** There with `deprecated`: which follow-ups the requesting person may make. */
  mayFollowUp?: Record<FollowUpKind, boolean>;
  /** There when dp commits after an apply (`CommitState.onApply`): on which branch, or why it would not. `runsCode`: git may start programs that the repository names (hooks, filters), and this apply writes code files, which they may run. */
  commit?: { branch: string | null; refused: string | null; runsCode?: true };
}

/** `POST /api/drafts/:id/apply`: `kept` and `held` are set when an import draft stayed with items not accepted.
 *  The body may name threads to delete (`deleteThreads`): the IDs deleted, and those kept with why. With `of`, the preview's, only what it showed is applied (`ApplyStaleFailure`). */
export interface ApplyResponse extends ApplyOutcome {
  ok: true;
  threadsDeleted: string[];
  threadsKept: { id: string; reason: string }[];
  /** What undoing the apply brings back. "all": the model, the draft (or, of a draft that stayed, what it held), the code files and the
   *  deleted comments. "model": the model and the deleted comments, not the draft and the code files. */
  undo: "all" | "model";
  /** Why it is "model", as the end of a sentence without its full stop: `.dp/trash must be a plain folder, not a link or a file`. */
  undoReason?: string;
  /** What other parts of dp say about the apply, one sentence each. */
  notes: string[];
  /** There when the request had `followUps`: what became of each, in the request's order. */
  followUps?: ApplyFollowUpResult[];
  /** There when dp commits after an apply: the commit, or why there is none. The apply stands either way. */
  commit?: CommitAnswer;
}

/** What undoing or redoing the apply of a draft did beside the model (`POST /api/undo` and `/api/redo`). */
export interface UndoneApply {
  /** The draft's title. */
  title: string;
  /** "restored": the draft is back (undo). "removed": it was applied again (redo). "kept": it was there all along, an import applied in
   *  part. "missing": it is not there; `note` says why and where its copy is. */
  draft: "restored" | "removed" | "kept" | "missing";
  /** Files of the code folder that hold again what they held before the apply (undo) or what the apply wrote (redo). */
  codeRestored: string[];
  /** Files of the code folder left as they are, each with why, as a sentence. */
  codeLeft: { path: string; reason: string }[];
  /** Comment threads that are back. */
  threadsRestored: number;
  /** Undo only: the checklist items that the apply made for marked elements and that are gone again, and those that stay because somebody changed them since. */
  itemsRemoved?: number;
  itemsLeft?: number;
  note?: string;
  /** The commit dp made that holds this apply (its short hash): it stays, and what undo or redo wrote is not committed. A commit made with git itself is not known. */
  commit?: string;
}

/** An apply that was in the undo history when files of the model were changed outside dp (an editor, a git pull), which ends that history (DRF-01). */
export interface LostApply {
  /** `the apply of draft "Plan"`. */
  what: string;
  /** How many applies before it went the same way. */
  before: number;
  /** The folder with what the apply took away (".dp/trash/apply-3"); null: there is none, or none any more. */
  copy: string | null;
  /** When dp found the change (ms): tells one from another. */
  at: number;
}

/** `ok` is false when there was nothing to undo or redo. `applied`: the step was the apply of a draft. */
export interface UndoResponse {
  ok: boolean;
  applied?: UndoneApply;
}

// ------------------------------------------------------------------ BMO routes (COD-02, owner answers 3 and 4)

/** "openai-compatible" (Wave 14a): a server of the person's own that speaks the OpenAI chat API, at the address they give. */
export type BmoProvider = "claude-code" | "anthropic" | "openai" | "ollama" | "openai-compatible";

/** Where a context window comes from: typed in the settings, reported by the local runtime (Ollama), or dp's table of known models. */
export type BmoWindowSource = "typed" | "reported" | "table";

/** The context window of the model a run goes to (tokens it can read and write in one request), and where dp knows it from. */
export interface BmoWindow {
  tokens: number;
  source: BmoWindowSource;
}

/** What a run may send and get back with a known window (tokens, estimated as bytes ÷ 4). */
export interface BmoRunLimits {
  window: BmoWindow;
  /** The most the prompt may be. */
  inputTokens: number;
  /** Kept for the reply. The most output tokens the run asks for, too, but for a cloud model that thinks: dp adds room for that (`withThinkingRoom`). */
  replyTokens: number;
  /** Left free because the size of a prompt is an estimate. */
  spareTokens: number;
}

/** `.dp/bmo.json` as the settings route reads and writes it (never holds a key: `credential` is a name). */
export interface BmoSettingsData {
  enabled: boolean;
  backend: "handoff" | "direct" | "command";
  provider?: BmoProvider;
  model?: string;
  endpoint?: string;
  allowCustomEndpoint?: boolean;
  credential?: string;
  /** The command backend (Wave 25b): the person's own agent program as a list of arguments (no shell), and its timeout in seconds. */
  command?: { argv: string[]; timeoutSeconds?: number };
  /** Read from a settings file written before Wave 26 and moved into the roles (`bmo.run`) once; kept as the file has it until then, never sent by a client. */
  allowedRoles?: Role[];
  /** Read from a settings file written before Wave 26 (per hub project `allowedRoles`); kept as the file has it until moved, never sent by a client. */
  projects?: Record<string, { allowedRoles: Role[] }>;
  passBudgetTokens: number;
  maxOutputTokens?: number;
  /** Context windows a person typed (tokens), by `<provider>/<model>`, `handoff` or `command/<hash of its arguments>` (`BmoStatus.windowKey`). */
  contextWindows?: Record<string, number>;
  /** Ollama only: how long a model stays loaded after a run (seconds; 0: unloaded at once). Absent: Ollama's own setting. */
  keepAliveSeconds?: number;
  timeoutSeconds: number;
  pricePerMTok?: { input: number; output: number };
  keepPrompts: boolean;
  anthropicFallback: boolean;
}

export interface BmoTaskInfo {
  id: BmoTaskId;
  title: string;
  output: BmoTaskOutput;
}

/** `GET /api/bmo` and `PUT /api/bmo/settings`: the settings without anything secret, and what the caller may do. */
export interface BmoStatus {
  enabled: boolean;
  backend: "handoff" | "direct" | "command";
  provider: BmoProvider | null;
  model: string | null;
  /** The model each provider uses when the settings name none; null: the provider has no default. */
  defaultModels: Record<BmoProvider, string | null>;
  /** Host (and port) the prompt would go to, or null. */
  host: string | null;
  /** The stored credential's name, never its value or hint. */
  credential: string | null;
  hasCredential: boolean;
  passBudgetTokens: number;
  maxOutputTokens: number | null;
  /** The name this route's window is typed under in `contextWindows`, or null while no model or command is chosen. */
  windowKey: string | null;
  /** The window dp knows without asking anyone (typed, or from its table); null: not set. What a local runtime reports is in
   *  the preview and in `POST /api/bmo/runtime`: this answer makes no call. */
  window: BmoWindow | null;
  timeoutSeconds: number;
  pricePerMTok: { input: number; output: number } | null;
  /** May the caller run BMO directly now (the settings, and `bmo.run` in a project), and if not, why. The direct route
   *  only: with the backend "handoff" it says no, and `route` says how BMO is reached instead. */
  canRun: { ok: boolean; reason?: string };
  /** How BMO reaches an LLM with these settings (Wave 25a): "direct" (dp calls the provider), "handoff" (dp writes the
   *  prompt to a file for the person's own agent or chat app and reads the answer back), "command" (dp runs the person's own
   *  agent program, Wave 25b) or "none" (LLM use off, or the direct route is not ready). */
  route: "direct" | "handoff" | "command" | "none";
  /** Whether that route is ready, and if not, why (the settings only; `canRun` also says whether `bmo.run` is held). */
  routeReady: { ok: boolean; reason?: string };
  /** May the caller change the settings (the hub permission `bmo.settings`, not on a read-only server, and not with `partial`). */
  canAdmin: boolean;
  /** For a person with a rule in this project or in another one of the hub: the settings, which every project shares, are closed to them whatever they hold. */
  partial?: true;
  /** The settings' command (Wave 25b): its hash (sha256 of the canonical argv and timeout) and whether it was accepted on
   *  this machine for this settings folder; a command that was not is no route. `POST /api/bmo/command/accept` takes the
   *  hash. Null: no command (or a settings file that cannot be read). */
  commandAcceptance: { hash: string; accepted: boolean } | null;
  /** The settings choose Claude Code (COD-20): the same for the `claude` program dP found, whose hash the same route takes. Null: another provider, or no program. */
  claudeAcceptance: { hash: string; accepted: boolean } | null;
  tasks: BmoTaskInfo[];
  /** A test backend is plugged in by the server's code (no model, no network); the settings are not consulted (`bmo.run` still applies). */
  fake: boolean;
  /** The settings file is not valid (the defaults are shown); null when it is fine. */
  problem: string | null;
  /** The whole settings object, for architects who edit it (PUT replaces it as a whole); null for everyone else. */
  settings: BmoSettingsData | null;
}

/** One file excerpt in a prompt. */
export interface BmoSentFile {
  path: string;
  /** The line of the file it starts at, for a part of a file; not there: from its first line. */
  first?: number;
  /** Wave 14b: a search by the words of the question found it: its place in that ranking, from 1, and the words. */
  found?: { rank: number; words: string[] };
  bytes: number;
  lines: number;
  redactions: number;
}

export interface BmoCost {
  input: number;
  output: number;
  total: number;
}

/** Where a run goes. The run's hash covers all of it. */
export interface BmoDestination {
  provider: string | null;
  model: string | null;
  host: string | null;
  /** Wave 25b, the command backend only: the program and arguments dp runs, exactly as configured, and its timeout. */
  command?: { argv: string[]; timeoutSeconds: number };
  /** Wave 14a, Ollama only: how long the model stays loaded after the run (seconds), when the settings say so. */
  keepAliveSeconds?: number;
}

/** `POST /api/bmo/preview`: exactly what a run would send, and where. `hash` must be sent back with the run. */
export interface BmoPreview {
  /** The role whose rule left parts out of this prompt (SEC-04); absent when the person sees everything. */
  builtFor?: string;
  task: BmoTaskId;
  output: BmoTaskOutput;
  promptVersion: string;
  /** The template that built the prompt, `id@version` (code only, never generated). */
  template: string;
  /** The context pack: blocks, budgets and what was left out. */
  pack: BmoPackInfo;
  /** The diagram and lens the prompt was built from, when one was used. */
  scope: { diagram: { key: string; title: string } | null; lens: { id: string; name: string } | null };
  hash: string;
  estTokens: number;
  /** The most input tokens a run takes (a prompt over it is refused as too large), or null. With a known window
   *  (`limits`) it is what fits in it; without one, the settings' budget plus room for the rest. */
  maxInputTokens: number | null;
  /** Wave 14a: the model's context window and what it leaves for the prompt and the reply (the hash covers it). Null: "limit not set". */
  limits: BmoRunLimits | null;
  /** Why this prompt is refused for its size, in the words a run would be refused with; null: it fits. */
  tooLarge: string | null;
  destination: BmoDestination;
  files: BmoSentFile[];
  /**
   * Wave 14b: dp searched the code by the words of the request, since the prompt had to leave code out or the question names no object: how many
   * pieces of files it found are in the prompt, and their words. `note`: why nothing was searched, or how far the search came.
   */
  search?: { pieces: number; words: string[]; note?: string };
  /** "Send this call to BMO" (Wave 29): the prompt is about an observed call (the `call` selector of explain). */
  call?: BmoCallPreview;
  /** Values hidden in the prompt's data blocks. */
  redactions: number;
  system: string;
  user: string;
  /** From the prices the person entered, for the input tokens only; null without prices. */
  estCost: BmoCost | null;
  /** The ask task only: what the question carries besides itself. */
  ask?: BmoAskInfo;
  /** antipattern-review, check-decisions, propose-ratings (Wave 11): which part of the design the prompt is about, in words, and how many things it asks about. */
  review?: { name: string; asked: number };
  /**
   * The comment threads about the scope that the pack did not take (their author does not hold `edit` here, REC-03), in the
   * order they were started: a person may pick some (the `threads` selector), and the preview is built again with them.
   */
  pickableThreads?: BmoPickableThread[];
  /**
   * Wave 16b (item 10): the files on the person's computer that local references on the scope name and that BMO may read for
   * this run when the person picks one (the `localFile` selector): text files only (.txt, .md, .csv, .json), and only when
   * dp runs on this computer and the request comes from it (with sign-in on, for a holder of `bmo.settings`). Absent when
   * there is none or picking is not possible here.
   */
  pickableLocalFiles?: BmoPickableLocalFile[];
  /** Wave 16b: the file on the person's computer this prompt holds because the person picked it (`localFile`), as read now. */
  localFile?: BmoLocalFileRead;
  /**
   * Wave 25a (COD-03): each value still masked in this prompt, by where it is and the rule's kind, never the value (sorted).
   * One of them, or all, may be sent as it is with the `sendAsIs` selector, which the hash covers.
   */
  masked: BmoMaskedItem[];
  /** Values this prompt sends as they are because the person chose so (`sendAsIs`). */
  sentAsIs: BmoSentAsIsItem[];
  /** Values this prompt sends as they are because an entry of the project's "not a secret" list says so. */
  notMasked: BmoNotMaskedItem[];
  /** The choice the prompt was built with (echoed; the hash covers it), when one was given. */
  sendAsIs?: BmoSendAsIs;
  /** Why the project's "not a secret" list was not applied (it could not be read), or absent. */
  notSecretProblem?: string;
  /** Wave 33: this request can be split into turns and a split would help. Absent: nothing to gain, or it cannot be split. */
  split?: BmoSplitHint;
  /**
   * A level of an import that fits only because facts of the scan or main files were left out for their size, where no split is offered
   * (`split`): what is left out, in words ("16 scan facts and 38 main files"). Absent: nothing, or the prompt is too large anyway.
   */
  lost?: string;
  /** Wave 33: the stored turn this prompt was built from, when the preview was asked for one (`conversation` with `turn`). */
  turn?: BmoTurnRef;
}

/**
 * One value masked in a prompt (Wave 25a): `file` is the code path of an excerpt (with the file's own line numbers) or a
 * pack item of dp's own text (`note:<id>`, `comment:<thread>`, `object:<id>`, `intake`, `manifest`, ... with the line in
 * that item's text). `key`: the key name when the rule has one (`PASSWORD=`, a JSON key, `put("password", ...)`). `kind`:
 * the rule ("key value", "token", "url credentials", "private key", "jwt", "bearer", "high entropy", "k8s secret", ...).
 * Never the value, nor any part, length or hint of it.
 */
export interface BmoMaskedItem {
  file: string;
  /** What a person calls `file` when it is dp's own key of an attached file or of a file picked on their computer: its name. */
  name?: string;
  line: number;
  key?: string;
  kind: string;
}

/** A value the "send as it is" choice let through. A value let through at one place goes out at the places after it too, so an item can be here that the choice does not name. */
export interface BmoSentAsIsItem extends BmoMaskedItem {
  /** The other items of the choice that let this value through: whoever takes this item back takes those back with it. Absent: none. */
  with?: { file: string; line: number; key?: string }[];
}

/** A value the "not a secret" list let through, and the entry that did it. */
export interface BmoNotMaskedItem extends BmoMaskedItem {
  entry: BmoNotSecretEntry;
}

/** The `sendAsIs` selector: "all" (nothing is masked in this run) or masked items of the same preview, by file, line and key. */
export type BmoSendAsIs = "all" | { file: string; line: number; key?: string }[];

/**
 * An entry of a project's "not a secret" list (`.dp/bmo-not-secret.json`, Wave 25a): a file (or pack item) plus a key name,
 * or a key-name pattern where `*` stands for any run of characters (`*_EXAMPLE`). Never a value: a person never types a
 * secret to say it is not one.
 */
export type BmoNotSecretEntry = { path: string; key: string } | { pattern: string };

/** `GET /api/bmo/not-secret`, and the answer of `PUT`. `problem`: why the file on disk could not be read (it is then not applied). */
export interface BmoNotSecretList {
  entries: BmoNotSecretEntry[];
  /** Where it is kept, relative to the project folder. */
  file: string;
  problem: string | null;
}

/** `POST /api/bmo/test` (Wave 25a): one route's check, with a plain reason; never a key. */
export interface BmoRouteTest {
  route: "direct" | "handoff" | "command";
  result: CredentialTestResult;
  reason: string;
}

/**
 * `POST /api/bmo/claude` (COD-20): Claude Code on the computer that runs dP. With `{}` dP only looks: no model is asked. With `{"connect": true}` it
 * also asks one tiny question and, when that works, writes the settings, so that BMO uses it from now on. The account's address is never passed on.
 */
export interface BmoClaude {
  /** It is here and signed in, so BMO can use it. */
  ready: boolean;
  /** The program dP found, or null. */
  program: string | null;
  version: string | null;
  /** The plan of the account in words ("Claude Max"), or null: not signed in, or a sign-in with no plan that dP knows. */
  plan: string | null;
  /** The result in plain words. */
  reason: string;
  /** BMO uses it now: the status with the settings that say so. Only after `connect`; without it nothing was changed. */
  connected?: BmoStatus;
}

/** `POST /api/bmo/runtime` (Wave 14a): what the local runtime says about the settings' model. Only Ollama is asked; for every
 *  other provider the values are null and `reason` says so. No prompt is sent and no model is loaded. */
export interface BmoRuntime {
  provider: BmoProvider | null;
  model: string | null;
  /** The model's context window as the runtime reports it (its maximum), or null. */
  window: number | null;
  /** Whether the model is loaded now, or null when not reported. */
  loaded: boolean | null;
  /** Share of the loaded model that is on the GPU (0 to 100), as the runtime reports it; it can be too low. Null: not reported, or not loaded. */
  gpuPercent: number | null;
  /** The context size the model is loaded with, or null. */
  loadedContext: number | null;
  /** The result in plain words (what was read, or why nothing was). */
  reason: string;
  /** A run would fail now: Ollama cannot be reached or does not have the model, or something else answers at its address. Absent: nothing says so. */
  unusable?: true;
}

/** A comment thread about the scope that BMO reads only when a person picks it in the preview (REC-03). */
export interface BmoPickableThread {
  id: string;
  author: string;
  kind: CommentKind;
  status: "open" | "resolved";
  /** The first 80 characters of the thread's text (line breaks as spaces). */
  text: string;
}

/** A file on the person's computer BMO may read for one run (Wave 16b): `path` as the reference stores it (what the
 *  `localFile` selector takes), `name` the reference's name. */
export interface BmoPickableLocalFile {
  path: string;
  name: string;
}

/** The file on the person's computer a prompt holds (Wave 16b): its stored path, the name the prompt lists it under (the
 *  last part of its path, never its folders), its size in bytes and the values masked in it. Read again for every preview
 *  and run: nothing remembers the pick. */
export interface BmoLocalFileRead {
  path: string;
  name: string;
  bytes: number;
  redactions: number;
  /** True when its text is in the prompt; false when it was read but left out, and `notSent` says why. */
  sent: boolean;
  /** Why its text is not in the prompt (only when `sent` is false). */
  notSent?: string;
}

/** The limits of an `ask` request (the server refuses more; the chat sends the latest turns that fit). */
export const BMO_ASK_LIMITS = {
  /** Characters of the question. */
  questionChars: 4000,
  /** Objects referenced in one question: a ceiling for use, not a size rule (the size check is the context window's, or the budget's). */
  refs: 50,
  /** Earlier turns sent back. */
  turns: 6,
  /** Characters of one earlier turn. */
  turnChars: 6000,
  /** Characters of all earlier turns together. */
  historyChars: 16000,
} as const;

/** One earlier turn of a chat with BMO, as the person saw it: their own message or BMO's answer. */
export interface BmoTurn {
  role: "you" | "bmo";
  text: string;
}

/** What an `ask` preview carries besides the question: the objects attached, the context and what was left out. */
export interface BmoAskInfo {
  /** The referenced objects whose details are attached, in the order given. */
  objects: { id: string; name: string; kind: string }[];
  /** "objects": only the objects; "diagram": no object named, the diagram being viewed is sent; "overview": neither, a short overview of the model. */
  context: "objects" | "diagram" | "overview";
  /** Earlier turns sent, of those given. */
  history: { sent: number; given: number };
  /** What was left out (to stay within the size limit, or because the rules closed it), in words. */
  trimmed: string[];
}

// ------------------------------------------------------------------ turns and conversations (Wave 33)

/** The limits of stored conversations (`.dp/bmo/conversations/`) and of a split. */
export const BMO_CONVERSATION_LIMITS = {
  /** Conversations kept per person and project; the oldest (by last change) go first. */
  kept: 50,
  /** Turns in one conversation. */
  turns: 200,
  /** Bytes of one conversation's file. */
  bytes: 2_000_000,
  /** Bytes from which it takes no new question: what is left is for the answers of one that was split into turns. */
  fullBytes: 1_000_000,
  /** Parts one request may be split into (the combine turn not counted). */
  parts: 20,
  /** Left-out items one "ask again" may name (the `include` selector). */
  include: 20,
} as const;

/**
 * Whether a split into turns helps a request. "needed": in one turn it is refused as too large, or an object the person
 * named (an import: a scan fact) would be left out, so the plan of turns comes first. "offered": one turn works, but code or
 * other material is left out for its size (an import: or its answer would be longer than the model may write). The number of
 * turns is not known yet: `POST /api/bmo/conversations` plans them.
 */
export interface BmoSplitHint {
  level: "needed" | "offered";
  /** The units the parts would be made of (objects, children, boxes; candidates of the scan; relationships without a label). */
  units: number;
  /** What is lost in one turn, in words ("12 files left out for size"). */
  reason: string;
}

/**
 * ask: a question of its own. part: one part of a split request. combine: the turn that makes one answer of the parts' answers.
 * round (Wave 20): one run of a round of the person's talk; `GET /api/bmo/talk` gives those, never `GET /api/bmo/conversations/:id`.
 */
export type BmoTurnKind = "ask" | "part" | "combine" | "round";

/** Which stored turn a preview or a run is about. */
export interface BmoTurnRef {
  conversation: string;
  n: number;
  kind: BmoTurnKind;
  /** A part: its place in the split. */
  part?: { index: number; of: number };
}

/** Why the last try of a turn gave no answer: the error's kind (never the provider's own text), and what dp suggests. */
export interface BmoTurnProblem {
  /** `BmoError["kind"]`, or "invalid": the answer could not be used. */
  kind: string;
  at: string;
  /** The provider refused the prompt as too long: a smaller context window to try for this model. */
  suggestedWindow?: number;
}

/**
 * What one part of an import (or of the relationship labels) proposed, as the conversation shows it. dp keeps the checked import
 * file itself and makes the draft from it (`POST /api/bmo/conversations/:id/draft`).
 */
export interface BmoPartProposal {
  objects: { id: string; name: string; type: ImportObjectType }[];
  /** An end may be a candidate of the scan (`c2:<name>`, `c3:<folder>`) that another part turns into an object. */
  relationships: { source: string; target: string; description: string }[];
  questions: string[];
  /** What dp's checks said of the file. */
  warnings: FieldError[];
}

/** What a conversation that imports in parts is about: the level, and at C3 the container. Relationship labels have neither. */
export interface BmoImportAbout {
  level?: "c2" | "c3";
  container?: string;
}

/** The last draft made from the parts of an import: which parts were in it. */
export interface BmoConversationDraft {
  id: string;
  at: string;
  parts: number[];
}

/** One turn of a stored conversation, as its owner gets it. Values that looked secret are masked; a prompt is never stored. */
export interface BmoConversationTurn {
  /** From 1, in order. */
  n: number;
  kind: BmoTurnKind;
  /** "waiting": planned, no answer yet. */
  state: "waiting" | "answered";
  /** The question as it is stored (masked). The parts and the combine turn of a split all hold the split's question. */
  question: string;
  /** The person's role sees other parts of the project than when this was asked (Wave 19): `question` says so, and nothing else of the turn is there. */
  notShown?: true;
  /** Turns of one split share `group` (the first part's `n` when the split was made). */
  split?: {
    group: number;
    /** A part: from 1. The combine turn has none. */
    index?: number;
    of: number;
    /** What the part covers: the units' names. */
    covers?: { id: string; name: string }[];
    /** The part still leaves out material of what it covers for its size (its preview lists it). */
    short?: true;
  };
  /** The objects the question named, and the diagram and lens it was asked with. */
  refs?: string[];
  diagram?: string;
  lens?: string;
  /** Left-out items this turn was asked again with (`include`). */
  include?: string[];
  /** dp's estimate of the turn's prompt when it was planned; the preview has the exact figure. */
  estTokens?: number;
  /** An answered turn: the answer as dp checked it (cite quotes are not stored), and how it was made. */
  answer?: BmoCitedAnswer;
  /** An answered part of an import: what it proposed, in place of `answer`. */
  proposal?: BmoPartProposal;
  /** An answered part of an import: an earlier part it was made with was asked again since. It still counts, and can be asked again. */
  outdated?: true;
  at?: string;
  hash?: string;
  template?: string;
  provider?: string | null;
  model?: string | null;
  /** The model version it was asked on: `main`, `draft:<id>` or `ref:<git ref>`. */
  version?: string;
  limits?: BmoRunLimits | null;
  leftOut?: BmoLeftOut[];
  problem?: BmoTurnProblem;
}

/** `GET /api/bmo/conversations/:id`, and the answer of the POSTs that plan a split. */
export interface BmoConversation {
  id: string;
  title: string;
  task: BmoTaskId;
  /** The model version of its latest turn. */
  version: string;
  created: string;
  updated: string;
  turns: BmoConversationTurn[];
  /** The next turn waiting for an answer, or null. A combine turn waits until every part of its split is answered. */
  next: number | null;
  /** An import in parts, and the last draft made from it. */
  about?: BmoImportAbout;
  draft?: BmoConversationDraft;
}

/** One line of the conversation list. */
export interface BmoConversationSummary {
  id: string;
  title: string;
  task: BmoTaskId;
  version: string;
  created: string;
  updated: string;
  turns: number;
  /** Turns still waiting for an answer. */
  waiting: number;
  /** As in `BmoConversation`. */
  about?: BmoImportAbout;
  draft?: BmoConversationDraft;
}

/** `GET /api/bmo/conversations`: the caller's own, newest first. */
export interface BmoConversationList {
  conversations: BmoConversationSummary[];
  /** Files in the caller's folder that dp did not write on this computer, or cannot read: they are not shown. */
  skipped: number;
  /** Why nothing can be stored or read here (dp's key file or the folder cannot be used), in words; null: it can. */
  problem: string | null;
}

// ------------------------------------------------------------------ Talk it through (Wave 20)

/** The limits of a talk: BMO goes through the system with one person in rounds and asks what the code cannot say (COD-13). */
export const BMO_TALK_LIMITS = {
  /** Rounds dp plans by itself; what is over is listed, and a person can add it. */
  rounds: 40,
  /** Rounds planned for the components of one container. */
  components: 3,
  /** Rounds a person can add. */
  added: 40,
  /** Questions in a round: the least, the most dp gives by itself, what "More questions" adds, and the most of all runs of a round. */
  questionsLeast: 3,
  questionsMost: 8,
  questionsMore: 4,
  questionsRound: 16,
  /** Characters of one typed answer. */
  answerChars: 4000,
  /** What the answers and kept statements of earlier rounds may take in one prompt, in characters; the oldest are left out whole. */
  toldChars: 40_000,
} as const;

export type BmoTalkKind = "system" | "container" | "component";

/** Why a part is tangled, which gives its round one more question each. */
export type BmoTalkTangle = "cycle" | "unmapped-code" | "unlabelled-lines" | "no-key-code";

/** What the person said to a question. `choice`: one of BMO's options, word for word; `text`: what they typed (with or without a choice). */
export type BmoTalkReply = { choice?: string; text?: string } | { skip: true } | { unknown: true };

/** A question that BMO asked in a round, after the check. */
export interface BmoTalkQuestion {
  /** From 1, in its turn: dp gives it. */
  n: number;
  text: string;
  kind: "choice" | "text";
  /** BMO's options; the person can always type something else. */
  options?: string[];
  /** What prompted it, as BMO says, checked like a statement. */
  why?: BmoStatement;
  /** "cited": a cite of `why` holds. "none": it has none ("no evidence given"). */
  evidence: "cited" | "none";
  /** The element or relationship it is about, when BMO named one that is in the material. */
  about?: { id: string; name: string };
  /** Files of the material that the question or an option names, also by their base name alone. They say later whether it is about code that is closed. */
  names?: string[];
}

/** The questions of a round's answer (`talk`), besides its statements. */
export interface BmoTalkAsked {
  questions: BmoTalkQuestion[];
  /** Questions whose reason cites something that is not there: shown apart, never to be answered. */
  heldBack: BmoTalkQuestion[];
  /** What dp left out: over the number of questions asked for, or asked before in this talk. */
  leftOut: { over: number; repeated: number };
}

/** One run of a round, as its owner gets it. */
export interface BmoTalkTurn {
  /** Its number in the conversation: permanent. */
  n: number;
  state: "waiting" | "answered";
  /** "More questions": another run about the same part. */
  more?: true;
  /** How many questions BMO may ask in it. */
  cap: number;
  /** It waits, and its prompt is in files for the person's own agent. */
  written?: true;
  answer?: BmoCitedAnswer;
  asked?: BmoTalkAsked;
  /** By question number. */
  replies?: Record<string, BmoTalkReply & { at: string }>;
  /** Statements (their `index`) that the person keeps for the next rounds. */
  kept?: number[];
  at?: string;
  model?: string | null;
  provider?: string | null;
  template?: string;
  leftOut?: BmoLeftOut[];
  problem?: BmoTurnProblem;
  /** The person's role sees other parts of the project than when this was asked: nothing else of the turn is there. */
  notShown?: true;
}

export interface BmoTalkRound {
  /** The element's ID: a round is about one part of the main model. */
  id: string;
  name: string;
  kind: BmoTalkKind;
  /** The part it is inside of. */
  parent?: { id: string; name: string };
  /** Why there is a round for it, in one sentence. */
  why: string;
  by: "plan" | "person";
  /** open: not asked yet. waiting: asked for, no answer yet. asked: BMO asked, and questions wait for the person. done: nothing waits (each question has a reply, or the person said enough). */
  state: "open" | "waiting" | "asked" | "done" | "skipped";
  /** The part is not in the main model any more (or the person does not see it now): what was said stays. */
  gone?: true;
  /** What the plan went by. Null: not counted (no scan, or the person does not see all of the project). */
  counts: { children: number; lines: number; files: number | null };
  tangles: BmoTalkTangle[];
  /** Questions in its next run; 0 when the round has had the most there can be. */
  cap: number;
  turns: BmoTalkTurn[];
  /** Parts inside it that have no round of their own yet. */
  deeper: { id: string; name: string; kind: BmoTalkKind }[];
}

/** `GET /api/bmo/talk`, and the answer to each `PATCH`: the plan, worked out from the main model at each look, with what the caller's own talk holds. */
export interface BmoTalk {
  /** The stored conversation; null: nothing was said yet. `DELETE /api/bmo/conversations/:id` starts again. */
  conversation: string | null;
  /** Goes up with each change; a `PATCH` names the one it was made on (0: no conversation yet). */
  rev: number;
  rounds: BmoTalkRound[];
  /** Parts with no round because the plan has the most it makes. */
  listed: { id: string; name: string; kind: BmoTalkKind }[];
  /** Rounds that are done or skipped. */
  finished: number;
  /** The person said it is enough for now. */
  enough: boolean;
  /** Folders of the code that no part of the model has, so that no round reads them, and single files beside those that a part has (at most 20 in all); null: not known. */
  unread: string[] | null;
  /** Whether a scan of the code was used. "not-shown": the person does not see all of the project, so nothing of the scan is used. */
  scan: "used" | "none" | "not-shown";
  /** Why nothing can be stored here, in words; null: it can. */
  problem: string | null;
  /** There is the file of a talk that dp cannot read, so this one starts from nothing. The file stays where it is. */
  notRead?: true;
}

/** `PATCH /api/bmo/talk`: one change to the caller's own talk. The first one makes it. */
export type BmoTalkChange = { rev: number } & (
  | { do: "open"; round: string; more?: true } // gives the round a waiting turn with all that was said so far; the turn is then previewed and run
  | { do: "reply"; turn: number; question: number; reply: BmoTalkReply | null } // null: takes the reply back
  | { do: "keep"; turn: number; statement: number; keep: boolean }
  | { do: "add"; round: string }
  | { do: "skip"; round: string; skip: boolean }
  | { do: "done"; round: string; done: boolean }
  | { do: "enough"; enough: boolean }
);

/** What storing the answer of a run did. `stored: false` with the reason: the answer is shown all the same. */
export type BmoStoredTurn = { stored: true; conversation: string; turn: number } | { stored: false; reason: string };

/** The answer of a run the provider refused as too long (413): the turn stays open. */
export interface BmoTooLongFailure {
  detail: string;
  /** A smaller context window to try for this model, or null. */
  suggestedWindow: number | null;
}

/** What every run result reports besides its output. */
export interface BmoRunInfo {
  usage: { inputTokens?: number; outputTokens?: number } | null;
  model: string | null;
  /** From the prices the person entered and the usage the provider reported; null without either. */
  estCost: BmoCost | null;
  /** A pasted reply that had text around its JSON (Wave 25b): what dp did about it, to show with the answer. */
  pasteNotes?: string[];
  /** Wave 33: a run made in a conversation: where the answer was stored, or why it was not. */
  conversation?: BmoStoredTurn;
}

// ------------------------------------------------------------------ cited answers (Wave 1)

/** What a cite points into: an object of the model, a code file, a decision record, an object's notes, a Markdown doc under the code root, a scan fact,
 *  a sticky note, a comment thread, an attached file (Wave 16a: by its name or its sha256). "answer" (Wave 33): a statement of
 *  an earlier part of a split question ("2.3": part 2, statement 3); only the template that combines the parts takes it. "call" (Wave 29):
 *  the "request" or the "reply" of an observed call; only the template of such a call takes it, and it opens nothing. */
export type BmoCiteKind = "model" | "file" | "decision" | "note" | "doc" | "fact" | "sticky" | "comment" | "attachment" | "answer" | "call";

/** One cite as BMO wrote it (the citation contract). `lines` is "a" or "a-b"; `quote` must be found in the cited item. */
export interface BmoCite {
  kind: BmoCiteKind;
  ref: string;
  lines?: string;
  quote?: string;
}

/** Where a valid cite leads, resolved by the server from the material sent. Never a URL: a chip only moves inside dp. */
export type BmoCiteTarget =
  | { to: "object"; id: string; name: string; kind: string }
  | { to: "file"; path: string; from: number; to_: number }
  /** A section of dp's own help (the help task): `id` is the section ID (`README.md#install`), the chip opens the help card on it. */
  | { to: "doc"; id: string; heading: string }
  | { to: "decision"; id: string; title: string }
  /** A comment thread that was sent (REC-03): the chip opens the thread. */
  | { to: "comment"; id: string }
  /** A sticky note that was sent: the chip opens `diagram` and shows the note there. */
  | { to: "sticky"; id: string; diagram: string }
  /**
   * An attached file the attached-files block listed (Wave 16a): `name` as listed; `hash` for a stored file (the chip may open
   * it from the project's store), none for a file on the person's computer. `from` and `to_`: the cited lines of a text file
   * whose contents were sent.
   */
  | { to: "attachment"; name: string; hash?: string; from?: number; to_?: number }
  /** Wave 33: a statement of an earlier part, with that statement's own checked cites (the combined answer shows them behind it). */
  | { to: "answer"; part: number; statement: number; text: string; cites: BmoCheckedCite[] };

/** A cite after dp checked it against the material sent. */
export interface BmoCheckedCite extends BmoCite {
  ok: boolean;
  /** Why the cite does not hold, in words (set when `ok` is false). */
  problem?: string;
  target?: BmoCiteTarget;
}

/**
 * cited: every cite holds. partly-cited: some hold, some do not. general: no cite and the statement names nothing in the material.
 * no-citation: names something in the material but has no cite. bad-cite: has cites, none holds. The last two are held back.
 */
export type BmoStatementStatus = "cited" | "partly-cited" | "general" | "no-citation" | "bad-cite";

export interface BmoStatement {
  /** Position in BMO's answer, from 0. */
  index: number;
  text: string;
  status: BmoStatementStatus;
  cites: BmoCheckedCite[];
  /** What the statement names from the material (names, ids, paths, decision numbers, numbers, counts), as matched. */
  refersTo: string[];
}

/** A text answer after the citation check: what is shown, what is held back, BMO's questions back. Labelled in the UI. Stored
 *  only as a turn of the asker's own conversation (Wave 33), never in the model. */
export interface BmoCitedAnswer {
  /** The template that built the prompt, `id@version`. */
  template: string;
  shown: BmoStatement[];
  heldBack: BmoStatement[];
  /** Questions BMO asks back. */
  unknowns: string[];
  counts: { total: number; cited: number; partly: number; general: number; heldBack: number };
}

/** What the context pack of a prompt holds: per block its items, tokens and budget; what was left out and why (never what a person may not see). */
export interface BmoPackInfo {
  /** sha1 over the pack's blocks. */
  hash: string;
  /**
   * `seenBy` (SEC-08): who can read in dp what the block holds. "some": it tells of an element that a role of the project does not see; "you":
   * only the person has it (their question, the earlier turns of their chat, a file from their computer). Absent with sign-in off, for a person
   * whose own role has a "Cannot see" list (but for "you"), and for what dp wrote itself.
   */
  blocks: { name: string; items: number; tokens: number; budget: number | null; seenBy?: SeenBy }[];
  leftOut: BmoLeftOut[];
}

/** One thing a prompt left out, and why. */
export interface BmoLeftOut {
  what: string;
  reason: string;
  /** Wave 33: set only when it was left out for its size and the same question can be asked again with it: what the `include`
   *  selector takes. */
  include?: string;
}

/** The summary that BMO wrote for the digest of a part (`digest-summary`, Wave 22), and whether dp keeps it for a person to accept. */
export interface BmoSummaryMade {
  /** The part. */
  id: string;
  /** The summary as it is kept, or as it would be. */
  text: string;
  /** It is kept: what accepting or discarding it takes (`POST /api/digests/:id/summary`). */
  hash?: string;
  /** The summary in the project's files that accepting this one would take the place of; null: there is none, or this one is not kept. */
  accepted: DigestSummaryText | null;
  /** The same, when dp does not show that one. */
  hiddenSummary?: DigestHiddenSummary;
  /** It is not kept, and why, in a sentence. */
  notKept?: string;
}

/** `POST /api/bmo/run`: text goes to the caller only (stored only as a turn of their own conversation, Wave 33); an import file becomes a draft, or suggestions on the cards of the guided import when it was asked for them (Wave 15b); a part of one is kept in the conversation and makes no draft; a decision is written into the selected draft as proposed.
 *  For text, `text` is the shown statements as Markdown (for Copy) and `answer` the checked statements. */
export type BmoRunResult = BmoRunInfo &
  (
    | {
        output: "text";
        text: string;
        answer: BmoCitedAnswer;
        /** propose-key-code (Wave 5a, COD-15): the rows made from the answer's verified file cites; only a verified row can be pinned. */
        proposals?: KeyCodeProposal[];
        /** resolve-imports (Wave 5b, COD-10): the rows made from the answer, each checked by dp; shown only, nothing is saved and no line is drawn from them. */
        imports?: ImportChoice[];
        /** antipattern-review and check-decisions (Wave 11): one row for each thing asked about, in the order asked. Shown only: nothing is stored. */
        review?: BmoReview;
        /** propose-ratings (Wave 11): one row for each characteristic BMO proposes stars for. A person accepts them one by one. */
        ratings?: BmoRatings;
        /** digest-summary (Wave 22): what became of the summary. */
        summary?: BmoSummaryMade;
        /** talk (Wave 20): BMO's questions to the person. */
        asked?: BmoTalkAsked;
      }
    | ({ output: "import-file" } & ImportDraftResult)
    | { output: "import-part"; proposal: BmoPartProposal }
    | ({ output: "import-cards" } & BmoCardsMade)
    | { output: "decision"; decision: { id: string; file: string; title: string } }
  );

/** The 422 answer when the answer cannot be used: nothing was repaired; `pasteBack` is the text to send back to BMO. */
export interface BmoRunFailure {
  detail: string;
  errors: FieldError[];
  pasteBack: string;
  warnings?: FieldError[];
  /** A pasted reply that is not usable as JSON at all (Wave 25b), or one an LLM gave to dp itself (Wave 15b): what is wrong with it (see `assistant/pasteCheck.ts`). */
  problem?: "empty" | "cut-off" | "prose-wrapped" | "not-json" | "several-blocks" | "too-large";
  /** `problem` in a whole sentence, for a reply an LLM gave to dp itself. For a pasted one `detail` says it, and what to say to the chat app. */
  problemText?: string;
  /** The answer to an Import hand-off that was cut off (`POST /api/import/handoff/result`): this can be asked for in parts, and `detail` says so. */
  split?: true;
}

/** The start of every refusal that means no LLM is connected (the UI shows the rest as the detail). */
export const NEEDS_LLM = "This needs an LLM: connect one.";

/** The refusal of everything that would build a prompt, send one or write a handoff file while "Use an LLM" (the BMO
 *  setting `enabled`) is off (COD-10). BMO itself stays: its fixed commands need no LLM. */
export const LLM_OFF = "LLM use is off in the BMO settings.";

/** The 409 answer of a run whose preview is out of date (the model, the code or the settings changed since): `stale` tells it
 *  apart from the other 409s (LLM use off, a settings problem), which say their own reason in `detail`. */
export interface BmoStaleFailure {
  detail: string;
  stale: true;
  /** The answer read back says itself that it is for another prompt (Wave 33): nothing changed since the preview. */
  otherPrompt?: true;
}

/** The 409 answer of `POST /api/bmo/handoff` when an answer that nobody has read lies in the folder and would be deleted.
 *  Nothing was written; the same request with `"replace": true` writes anyway. `detail` says neither whose the answer is nor what it is about. */
export interface BmoUnreadAnswer {
  detail: string;
  unread: true;
  /** It is an answer to this very prompt, and dp cannot tell that the person's own agent wrote it: the same request with `"keep": true` keeps it, to be read. */
  same?: true;
}

/** The answer of `DELETE /api/bmo/conversations/:id`. */
export interface BmoConversationDeleted {
  ok: true;
  /** The folder where a prompt of it, with what the person said, still waits for their agent: a read-only server changes no file of the project, or dp could not remove it. */
  left?: string;
}

// ------------------------------------------------------------------ system testing mode (RUN-06)

/**
 * A local port of dp that a calling service is pointed at instead of the real target. Calls that arrive are
 * forwarded to `target`, and can be paused, changed or answered on the way. It covers every relationship from
 * the calling service to the same target address (`members`): a caller has one base URL per target.
 */
export interface InterceptPoint {
  id: string;
  /** The relationship it was opened from; a call that matches no endpoint is put down to this one. */
  relationshipId: string;
  /** Set when the point stands in front of one stage of the relationship's pipeline. */
  stageId?: string;
  members: string[];
  callerId: string;
  /** The element whose address the point forwards to. */
  targetElementId: string;
  target: string;
  port: number | null;
  /** The base URL to put in the caller's settings (null while the point is not open). */
  url: string | null;
  /** "saved": its port is remembered, but nothing listens until someone starts it. */
  state: "open" | "saved" | "error";
  error?: string;
}

export interface BreakpointCondition {
  /** `body.<dotted path>`, `header.<name>`, `query.<name>`, `status`, `method` or `path`. */
  field: string;
  op: "=" | "!=" | "contains" | ">" | "<" | "exists";
  value: string;
}

export type BreakpointTarget = { type: "relationship" | "element"; id: string } | { type: "step"; flow: string; order: string } | { type: "stage"; relationshipId: string; stageId: string };

export interface Breakpoint {
  id: string;
  on: BreakpointTarget;
  /** Pause the request on its way out, the reply on its way back, or both. A step breakpoint follows its step instead. */
  phase: "request" | "response" | "both";
  method?: string;
  path?: string;
  conditions: BreakpointCondition[];
  enabled: boolean;
  /** Who set it or last changed it: the server's word, never a request's. Not there with sign-in off. */
  by?: string;
}

/** A request or a reply as shown in the browser: secret-looking values are "•••" (`masked` lists where: at most 1,000 names, each cut at 200 characters). */
export interface CallMessage {
  method?: string;
  /** Path and query of a request, whole. */
  path?: string;
  status?: number;
  headers: [string, string][];
  /** The text of the body; null when it is binary, absent, or no longer kept. */
  body: string | null;
  bodyKind: "json" | "form" | "text" | "binary" | "none" | "dropped";
  bytes: number;
  masked: string[];
}

export type TestCallState = "held-request" | "forwarded" | "held-response" | "done" | "dropped" | "replied" | "passed" | "failed";

/** What a person did with a call. A call that dp let go on by itself has no such entry: its note says why. */
export interface TestCallAct {
  do: "paused" | "changed" | "released" | "answered" | "dropped" | "resent";
  /** Milliseconds since 1970. */
  at: number;
  /** The person's name; not there with sign-in off. */
  by?: string;
  /** "paused" only: a breakpoint did it, and `by` is who set that. Else `by` asked for this pause ("Pause next", Step, "pause on reply"). */
  breakpoint?: true;
  /** The message that was changed: with "changed", and with "resent" when the request is not as the program sent it, also when an earlier call had the change. */
  message?: "request" | "reply";
}

/** One call that came through an intercept point (a row of the run log). */
export interface TestCall {
  id: string;
  seq: number;
  pointId: string;
  relationshipId: string;
  stageId?: string;
  method: string;
  /** Path and query. The state has the start of a long one ("…" at its end), as it has of `suggested`; the call itself (TestCallDetail) has all of it. */
  path: string;
  /** The endpoint of the relationship the call matched; null when the model has none for it. */
  endpoint: Endpoint | null;
  /** For a call that matched nothing: an endpoint to add to the relationship. */
  suggested: Endpoint | null;
  state: TestCallState;
  /** Why it was not paused, how it was released, or what went wrong. */
  note?: string;
  start: number;
  durationMs: number | null;
  status: number | null;
  traceId: string | null;
  /** The call this one repeats (Resend). */
  resentFrom?: string;
  edited: boolean;
  /** What people did with it, oldest first. */
  acts: TestCallAct[];
  /** When a held call is released by itself (milliseconds since 1970). */
  heldUntil?: number;
  breakpointId?: string;
}

export interface TestCallDetail extends TestCall {
  request: CallMessage;
  response: CallMessage | null;
}

export interface Watch {
  id: string;
  /** As in a breakpoint condition: `body.<path>`, `header.<name>`, `query.<name>`, `status`. */
  field: string;
}

export interface TestingOptions {
  /** A held call is released unchanged after this many seconds. */
  holdSeconds: number;
  /** How many calls may be paused at once (1 to 200). */
  maxHeld: number;
  /** Whether a line about each call is written to `.dp/testing-log.jsonl`: never a body, a header or a query. */
  logFile: boolean;
}

/** How many of the last values of a watch the state holds: as many as the page shows. */
export const WATCH_VALUES_MAX = 12;

export interface TestingState {
  available: boolean;
  /** Why the mode is not available here. */
  reason?: string;
  version: number;
  points: InterceptPoint[];
  breakpoints: Breakpoint[];
  watches: Watch[];
  /** The run log, oldest first. */
  calls: TestCall[];
  /** IDs of the calls that are paused, oldest first. */
  held: string[];
  /** True while the next call that arrives will be paused. */
  stepping: boolean;
  options: TestingOptions;
  /** Why the log file is not written although it is on; not there while all is well. */
  logProblem?: string;
  /** Per watch ID: the last `WATCH_VALUES_MAX` values, oldest first (in a call the request first, then the reply). */
  watchValues: Record<string, { callId: string; value: string }[]>;
}

/** What a person does with a paused call. */
export type ReleaseAction =
  | { do: "continue"; request?: Partial<CallMessage>; pauseOnReply?: boolean; step?: boolean }
  | { do: "drop" }
  | { do: "reply"; status: number; headers?: [string, string][]; body?: string; delayMs?: number }
  | { do: "continue-response"; response?: Partial<CallMessage>; step?: boolean };

/** What of an observed call goes to BMO ("Send this call to BMO"): all of it when left out; its lines without the bodies; or one numbered piece of it. */
export type BmoCallPart =
  | "no-bodies"
  | {
      n: number;
      of: number;
      /** Names the cutting that the piece belongs to (`BmoCallPreview.cut`). A piece of another one is refused as stale; without it only the number of pieces is compared. */
      cut?: string;
    };
/** The most pieces a call is cut into. */
export const BMO_CALL_PIECES_MAX = 20;
/** Said wherever a call stands in a prompt or a preview. */
export const OBSERVED_CALL_LABEL = "observed, masked by field name only";

/** In the preview of an `explain` about an observed call: what of it is in, and what can be asked when it is too large. */
export interface BmoCallPreview {
  /** What of the call this prompt holds; null: all of it. */
  part: BmoCallPart | null;
  /** The call as a whole is too large: how many pieces it can be asked in; null: it fits, or it would take more than `BMO_CALL_PIECES_MAX`. */
  pieces: number | null;
  /**
   * Names how the call is cut now: a short hash of the pieces' bounds and the call's text. Sent back with a piece, so that pieces of two cuttings
   * are never mixed; null when it is not cut.
   */
  cut: string | null;
  /** Whether the call without its bodies fits; asked only when this prompt is too large. */
  withoutBodies: boolean;
  /** The folder the masked call is written to for this run (the hand-off and the command backend), until its answer is read; null: no file. */
  folder: string | null;
}

// ------------------------------------------------------------------ static export (PRO-18, Wave 21a)

/** What the banner of an exported page shows, and what made it. Never a clock value: the same input gives the same bytes. */
export interface ExportMeta {
  /** The project's name as the banner shows it. */
  project: string;
  /** The version exported: "main" or "ref:<git ref>" as given. */
  ref: string;
  /** The commit hash when a git ref was exported, else null. */
  commit: string | null;
  /** YYYY-MM-DD: given with --date, or the commit's date for a git ref; null for main without --date (the banner shows none). */
  date: string | null;
  /** The role the export was made as (--as), or null. */
  role: string | null;
  /** "designPerspectives <version>". */
  generator: string;
}

/**
 * `window.__DP_EXPORT__` in an exported page (`data/index.js`): the API answers of a snapshot, keyed by the path after
 * `/api` (e.g. "/state", "/diagrams/landscape" with the key URI-encoded as `api.ts` sends it). `lazy` names the data
 * file that adds each diagram's answer to `answers` when it is loaded with a script tag.
 *
 * An export as one file (`--single-file`) has the same names, but no files: the value of each data file is the JSON text of a
 * `<script type="application/json">` whose `id` is that name, and the layout engine is the text of a `<script type="text/plain">`
 * whose `id` is "assets/diagram-layout.js". Neither runs by itself.
 */
export interface ExportData {
  format: 1;
  meta: ExportMeta;
  answers: Record<string, unknown>;
  /** Path → data file relative to the page, e.g. "data/d-0123456789abcdef.js". With `--with attachments` also "/attachments/<sha256>" → an `ExportedFile`. */
  lazy: Record<string, string>;
}

/** A stored file in an export (`--with attachments`), under the path "/attachments/<sha256>". */
export interface ExportedFile {
  /** The Content-Type the server serves it with (ATTACHMENT_TYPE_INFO `mime`). */
  mime: string;
  base64: string;
}

/** What is in an export unless it is left out by one of these names (`--without`, `ExportAsk.without`). What each does: src/export/options.ts. */
export const EXPORT_WITHOUT = ["notes", "decisions", "comments", "costs", "links", "owners", "addresses", "local-paths", "library", "keycode", "findings", "contracts"] as const;
export type ExportWithoutName = (typeof EXPORT_WITHOUT)[number];

/** What is in an export only when it is added by one of these names (`--with`, `ExportAsk.with`). */
export const EXPORT_WITH = ["attachments", "code", "checklist", "import-review", "bmo-runs", "metrics"] as const;
export type ExportWithName = (typeof EXPORT_WITH)[number];

/** The names of EXPORT_WITH that no export can hold yet: they are refused. */
export const EXPORT_NOT_YET: readonly ExportWithName[] = ["code", "import-review", "bmo-runs"];

/** POST /api/export (PRO-18, Wave 38b): make the export as one file. The server keeps it for the person who asked until it is downloaded, at most 10 minutes. */
export interface ExportAsk {
  /** "main" (default) or "ref:<git ref>"; never a draft. */
  version?: string;
  /** The role the export is for: its ID or its name. Needed as soon as a role of the project has a "Cannot see" list. */
  role?: string;
  with?: ExportWithName[];
  without?: ExportWithoutName[];
  /** The date the page shows, YYYY-MM-DD. Without it: the commit's for a git version, none for main. */
  date?: string;
}

/** The answer of POST /api/export. */
export interface ExportMade {
  /** Names the file for POST /api/export/file: the SHA-256 of its bytes. */
  hash: string;
  /** What the file is called when it is downloaded. */
  name: string;
  report: ExportFacts;
}

/** POST /api/export/file: the file that was reported, given once. */
export interface ExportFileAsk {
  hash: string;
  /** The field of every `ExportFacts.refused`: what the person ticked. No other name. */
  allow: string[];
}

/** What an export holds, by numbers. */
export interface ExportCounts {
  elements: { label: string; count: number }[];
  relationships: number;
  diagrams: number;
  flows: number;
  decisions: { status: string; count: number }[];
  notes: number;
  commentThreads: number;
  commentReplies: number;
  /** The reference notes (the library); 0 with `without: ["library"]`. */
  referenceNotes: number;
  /** The attached files the export lists (each once: a stored file by its sha256, one on someone's computer by its path), and with
   *  `with: ["attachments"]` also the stored files that are only shown or linked in a text (listed by the start of their hash). */
  attachments: number;
  /** With `attachments`: how many of these are in the export, with their size, and why the others are not. Null without it: none is. */
  attachedFiles: { held: number; bytes: number; missing: number; changed: number; local: number } | null;
  /** Null when the checklist is not in the export (`with: ["checklist"]` adds it). */
  checklistItems: number | null;
  /** The design reviews on the checklist and their rows, which `checklistItems` leaves out; null as `checklistItems`. */
  designReviews: { reviews: number; rows: number } | null;
  /** The elements with figures on the Metrics page; null when it is not in the export (`with: ["metrics"]` adds it). */
  measuredElements: number | null;
}

/** One kind of thing in an export that commonly should not leave a team. */
export interface ExportConcern {
  heading: string;
  /** How many there are. */
  count: number;
  /** The first of them, as "object: value" with the value shortened, and never one that looks like a secret. */
  examples: string[];
  /** What there is to know about them, in whole sentences, or null. */
  about: string | null;
  /** The name of `without` that leaves them out ("local-paths" leaves the file names). Null: there is none, only a change of the model leaves them out. */
  leaveOut: ExportWithoutName | null;
  /** What leaving them out does not change, as a whole sentence, or null. */
  stays: string | null;
}

/** What is not in an export, and what stays in it although something else was left out. */
export interface ExportLeftOut {
  /** By the person's choice. */
  byChoice: { name: ExportWithoutName; what: string }[];
  /** Without a choice. `add`: the name of `with` that adds it, or null when nothing does; `notYet`: that name is in EXPORT_NOT_YET. */
  byDefault: { what: string; add: ExportWithName | null; notYet: boolean }[];
  /** In the export, though it can repeat what is left out. `leaveOut`: the name of `without` that leaves it out, or null. */
  stillIn: { what: string; leaveOut: ExportWithoutName | null }[];
  /** Never in any export. */
  never: string[];
}

/** What a text of an export belongs to. "project": the workspace itself; "settings": designperspectives.json. */
export type ExportPlaceKind = "project" | "element" | "relationship" | "diagram" | "decision" | "reference" | "comment" | "checklist" | "settings";

/**
 * Where a text of an export stands, so that the page can lead to it: IDs, names of fields and numbers, never a text. For an ID that may be a secret
 * itself `hidden-` and the first 12 digits of its SHA-256 stand here: the page has the IDs, and finds the one that is meant (`knownPlaces`).
 */
export interface ExportPlace {
  kind: ExportPlaceKind;
  /** The ID of the thing: a diagram's key, a decision's file, a note's file without ".md". "" for the project and its settings. */
  id: string;
  /**
   * The way to the text in it. The field is first ("dp.notes"); then, in a field that holds more than a text, the names of its parts, with the `id`
   * or `key` of an item of a list, or its number where it has none. A step of a flow is `steps`, its order, its relationship and `description`. It
   * can end early, and is empty when only the thing is known.
   */
  path: (string | number)[];
  /** The line of the text that it is about, from 1, when the text has several. */
  line?: number;
}

/** A text of an export that looks like it holds a secret. */
export interface ExportSecret {
  /** A stable name, e.g. `element:payment-api.dp.notes` or `data:/state.elements[api].description`. One that starts with `attachment:` is the text of an attached file. */
  field: string;
  /** Why it was flagged, in words; never the value. */
  reason: string;
  /** Null: dp made this text itself, out of others. The command does not print it. */
  place: ExportPlace | null;
  /**
   * The same for the same text under the same name, for as long as this dp runs, and another one as soon as the text changes: so a tick is known to be
   * about this very text. Made with a key that never leaves dp, so it says nothing about the text.
   */
  mark: string;
}

/** The report of an export as the page shows it before the file is downloaded: no path of this computer but those that stand in the model, and no option of a command. */
export interface ExportFacts {
  /** The project's name; null: it looks like a secret, so it is not repeated here. */
  project: string | null;
  /** "main" or "ref:<git ref>". */
  version: string;
  commit: string | null;
  date: string | null;
  counts: ExportCounts;
  mayNotLeave: ExportConcern[];
  /** Who it is for. */
  audience: { role: string | null; lines: string[] };
  leftOut: ExportLeftOut;
  /** The texts that look like a secret: the file is given only when every one of them was ticked. */
  refused: ExportSecret[];
  /** What stands for the IDs of elements, relationships and diagrams that may be secrets themselves, as in `ExportPlace`: no address may hold one. */
  hiddenIds: string[];
  bytes: number;
  /** Many mail servers refuse a file this large. */
  largeForMail: boolean;
  /** The SHA-256 of the file. */
  hash: string;
}

// ---------------------------------------------------------------- notes page (Wave 2a): GET /api/notes

/** What a note is attached to: people and software systems are "landscape" (shown from the landscape and context diagrams). */
export type NoteObjectLevel = "landscape" | "container" | "component" | "relationship";

export interface NoteObject {
  id: string;
  name: string;
  kind: "person" | "softwareSystem" | "container" | "component" | "relationship";
  level: NoteObjectLevel;
  /** The element that holds it (containers, components); a relationship's source element; none for people and systems. */
  parent?: string;
  text: string;
}

export interface NoteSticky {
  /** Key of the diagram or flow that holds the note. */
  diagram: string;
  title: string;
  level: DiagramLevel;
  sticky: Sticky;
  /** The name of what the sticky is stuck to, when `sticky.on` is set and still exists. */
  onName?: string;
}

/** Every object note and every sticky note of the version shown, in model order. */
export interface NotesResponse {
  objects: NoteObject[];
  stickies: NoteSticky[];
}

// ---------------------------------------------------------------- BMO's fixed commands (Wave 2b, COD-10): find, help, show, notes, decisions about

/** What a search result is: a box or line of the model, a sticky note, a decision, a comment thread, a role of the project, a reference note, or a section of dp's own docs. In the order of a tie. */
export const FIND_KINDS = ["element", "relationship", "sticky", "decision", "comment", "role", "reference", "doc"] as const;
export type FindKind = (typeof FIND_KINDS)[number];
/** The most hits that `GET /api/find` gives: of all kinds together, and when it is asked for one kind alone. And the most files with `files=all`. */
export const FIND_MAX = 50;
export const FIND_KIND_MAX = 1000;
export const FIND_FILES_MAX = 200;
/** How many hits there are of each kind that was looked for, with those that the limit left out. A kind with none is not in it. */
export type FindCounts = Partial<Record<FindKind, number>>;

/** One search result (`dp find`, `GET /api/find`, the chat's `find`). Ranked by score, ties by kind then id. */
export interface BmoFindHit {
  kind: FindKind;
  /** An element or relationship ID, a sticky ID, a decision number, a thread ID, a role ID, a reference note's slug, or a doc section ID. */
  id: string;
  title: string;
  snippet: string;
  score: number;
  /** Where a chip leads (an object, a decision, a thread, a sticky note); none for a role, a reference note or a doc section. */
  target?: BmoCiteTarget;
}

/** What `find` found in a file by its words (Wave 14b): a piece of the code or of a document in the code folder, or an attached file. Masked. */
export interface FindFile {
  kind: "code" | "doc" | "attachment";
  /** Relative to the code folder; none for an attached file. */
  path?: string;
  /** An attached file: its sha256. */
  hash?: string;
  /** The path, or the attached file's name. */
  name: string;
  /** First and last line of the piece, from 1; none for an attached file found by its name alone. */
  from?: number;
  to?: number;
  /** The definitions that start in the piece, the one it is inside, or its heading; for an attached file found by its name, what kind of file it is. */
  title: string;
  /** The line with most of the words, and its text (at most 200 characters). */
  line?: number;
  text: string;
  /** The words of the search that are in the piece or in the file's name, in small letters. */
  words: string[];
  /** In how many places of this file the words are, when that is more than are listed. */
  places?: number;
}

/** The files behind a `find`, best first: pieces of the code folder, then attached files. */
export interface FindFiles {
  files: FindFile[];
  /** How many files match, of those that were gone through, when that is more than are listed. */
  total?: number;
  /** Why not every file was gone through, in words; null when all were. Files too large to index, minified and binary ones count as gone through. */
  cut: string | null;
  /** Why the code folder, or the attached files, could not be searched, in words. */
  problem?: string;
}

/** A chip in a command's result: it reveals something inside dp, as a cite chip does. */
export interface BmoCommandChip {
  label: string;
  target: BmoCiteTarget;
}

/** One line of a command's result; `chip` reveals the object the line is about. */
export interface BmoCommandLine {
  text: string;
  chip?: BmoCommandChip;
  /** The line is the heading of those below it. */
  head?: true;
  /** The line is no result: it says something about them, such as what a search left out. */
  note?: true;
}

/**
 * The answer of a fixed command. Always class "computed": dp worked it out by fixed rules and no BMO label is shown.
 * The same input gives the same bytes.
 */
export interface BmoCommandResult {
  command: "find" | "help" | "show" | "notes" | "decisions" | "usage" | "where";
  /** What was asked, after the command word (find: the words searched; show: the object as typed). */
  query: string;
  class: "computed";
  /** Free text that is not a command, run as `find` ("Searched; no LLM is on."). */
  searchedInstead: boolean;
  /** False: nothing found, an unknown or ambiguous object, or a command used wrongly (the lines say why). */
  found: boolean;
  lines: BmoCommandLine[];
  /** find and help: the ranked results behind the lines. */
  hits: BmoFindHit[];
  /** where (Wave 5a): the files that hold the name, as `GET /api/code/search` gives them; the lines carry file chips. */
  code?: CodeSearchResult;
  /** find (Wave 14b): what was found in files, behind the lines under "In files". */
  files?: FindFiles;
}

/** `GET /api/help/news`: what is new in the dp that runs, or in the newest version that dp's list of changes has when that one is not in it. */
export interface HelpNewsResponse {
  /** The version that `text` is about. */
  version: string;
  /** The day it was released (YYYY-MM-DD); null when dp cannot read it. */
  date: string | null;
  /** Markdown: a heading for each kind of change, with a list below it. */
  text: string;
}

/** `GET /api/help/search`: the best sections of dp's own docs for a query. */
export interface HelpSearchResponse {
  query: string;
  hits: HelpSearchHit[];
}
export interface HelpSearchHit {
  id: string;
  file: string;
  heading: string;
  /** A short excerpt, as plain text. */
  snippet: string;
  score: number;
  /** The section's text as its file has it (Markdown, or a command's help), at most `HELP_TEXT_MAX` characters (helpText.ts). */
  text?: string;
  /** The section is longer than `text`. */
  textCut?: true;
}

/** `GET /api/find`: the ranked results of a search over the version shown. */
export interface FindResponse {
  query: string;
  hits: BmoFindHit[];
  counts: FindCounts;
  /** Wave 14b: pieces of the code and the docs in the code folder, and attached files. */
  files: FindFiles;
}

/** The same with `files=0`: the files were not searched. */
export interface FindResponseNoFiles extends Omit<FindResponse, "files"> {
  files: null;
}

/** `GET /api/context?format=json` (and `dp context --json`): the context pack of an object or diagram, without the system text. */
export interface ContextResponse {
  /** The role whose rule left parts out of this pack (SEC-04); absent when the person sees everything. */
  builtFor?: string;
  target: { type: "element" | "relationship" | "diagram"; id: string; name: string };
  /** The kind of pack: explain (the default), review (the challenge pack of a diagram), code (explain with the code excerpts), agent (for a coding agent that has the code itself: no excerpts, and who uses what). */
  for: "explain" | "review" | "code" | "agent";
  /** The diagram the pack was built for when `for` is review. */
  diagram: string | null;
  hash: string;
  blocks: { name: string; text: string }[];
  leftOut: { what: string; reason: string }[];
}

/** `GET /api/context?format=json` with no target and no file (Wave 36): the overview of the version shown, for a coding agent. */
export interface ContextOverviewResponse {
  /** As in `ContextResponse`. */
  builtFor?: string;
  /** The overview as Markdown, as the answer without `format=json` has it. */
  text: string;
  /** How many of what there was no room for, and where they are. */
  leftOut: { what: string; reason: string }[];
}

/** A part of the model that a file belongs to: an element or a relationship with a code path that holds it. */
export interface ContextFilePart {
  type: "element" | "relationship";
  id: string;
  name: string;
  /** person, softwareSystem, container, component or relationship. */
  kind: string;
  /** What it is in, the nearest first; of a relationship its two ends, from and to. */
  parents: { id: string; name: string; kind: string }[];
  /** The code path that holds the file, the longest one. */
  codePath: string;
  /** Whether the file is key code of it. */
  isKeyCode: boolean;
}

/** A relationship that names a file as its contract. */
export interface ContextFileContract {
  /** The relationship. */
  id: string;
  name: string;
  /** Its two ends, from and to. */
  ends: { id: string; name: string; kind: string }[];
  /** What it says of the file, once for each thing in it: the kind of contract (openapi, jsonschema, sample), and the whole in words. */
  contracts: { kind: string; text: string }[];
}

/** `GET /api/context?file=&format=json` (Wave 36): which part of the model a file or folder of the code belongs to, and whose contract it is. */
export interface ContextFileResponse {
  builtFor?: string;
  /** The path as it was asked for. */
  file: string;
  /** The parts whose code path above the file is the longest. None: no part has it, it is not there or it is closed, which reads the same. */
  parts: ContextFilePart[];
  /** How many more there are than those. */
  more?: number;
  /** The relationships that name this file as their contract; not there when none does. */
  contracts?: ContextFileContract[];
  /** How many more there are than those. */
  moreContracts?: number;
  /** The answer as Markdown, with the text of `context`. */
  text: string;
  /**
   * The context pack for a coding agent that `text` ends with: of the one relationship that names the file as its contract, else of the one part.
   * Null when there is no such one; for a contract of several relationships `text` has who makes it and everybody who uses it.
   */
  context: ContextResponse | null;
}

// ------------------------------------------------------------------ code search and key code (Wave 5a, COD-06, COD-15)

/** How a search hit matched: the name as a whole token, the same words in another naming style, or as part of a longer token. */
export type CodeSearchMatch = "whole" | "style" | "part";

/** One line of a file that matched: its number (from 1), its text after masking (at most 200 characters), and where the match is in it. */
export interface CodeSearchLine {
  line: number;
  text: string;
  /** The match in `text` as [start, end) character offsets, found again in the masked text. */
  at: [number, number];
  /** The line looks like the definition of the name (Wave 5b): a pattern matched it, nothing was parsed. Absent otherwise, and for a language with no patterns. */
  def?: true;
}

/** One file that holds the name. Every number is counted on the masked text. */
export interface CodeSearchFile {
  /** Relative to the code root, with `/`. */
  path: string;
  /** The best way any line of the file matched. */
  match: CodeSearchMatch;
  /** The words as they were found, in the style that matched (`parse_order` for a search of `parseOrder`). */
  matched: string;
  /** The name is in the file's path too. */
  inPath: boolean;
  /** How many lines matched. */
  hits: number;
  /** Up to `CODE_SEARCH_LINES` of them, a line that looks like the definition first (Wave 5b). */
  lines: CodeSearchLine[];
  /** One of its lines looks like the definition of the name; such files come first. */
  def?: true;
}

/** `GET /api/code/search`, `dp find --code` and the chat's `where`: the files that hold a name. Computed: the same input gives the same bytes. */
export interface CodeSearchResult {
  query: string;
  /** The element whose code paths bounded the search, or null for the whole code folder. */
  scope: string | null;
  files: CodeSearchFile[];
  /** More files matched than the limit let through. */
  more: boolean;
  /**
   * Files read, and files the search could read; equal unless a cap or the time budget cut it. When the time ran out before
   * every file was counted, `total` is a lower bound (the cut says "of at least").
   */
  searched: number;
  total: number;
  /** What cut the search, in words, with how many files it searched ("Searched N of M files: ..."), or null. */
  cut: string | null;
}

/** Search limits (COD-06): results by default and at most, lines per file, characters per line, query length. */
export const CODE_SEARCH_LIMIT = 20;
export const CODE_SEARCH_LIMIT_MAX = 100;
export const CODE_SEARCH_LINES = 3;
export const CODE_SEARCH_LINE_CHARS = 200;
export const CODE_SEARCH_QUERY_MAX = 200;
/** A partial match ("part of a longer name") needs at least this many characters. */
export const CODE_SEARCH_PART_MIN = 3;

/** The most key-code entries one element holds (`dp.code.key`, COD-15). */
export const KEY_CODE_MAX = 12;

/**
 * One entry of an element's key code (`dp.code.key`, COD-15): a main file (no `name`), or something named in that file (a
 * function, a class, a type). `line` is where the name was when it was pinned; `note` is the person's own words.
 */
export interface KeyCodeEntry {
  path: string;
  name?: string;
  line?: number;
  note?: string;
}

/**
 * A key-code entry checked against the code shown: ok; moved (the name is on another line now); file-missing; name-missing;
 * not-checked (no code folder, a closed file, or a code path that is itself missing); outside-paths (the file is not under the
 * element's code paths any more).
 */
export type KeyCodeStatus = "ok" | "moved" | "file-missing" | "name-missing" | "not-checked" | "outside-paths";

/** The rule IDs of the key-code checks, kept stable for Wave 6's findings. */
export const KEY_CODE_RULES = { fileMissing: "key-code/file-missing", nameMissing: "key-code/name-missing", outsidePaths: "key-code/outside-paths" } as const;

export interface KeyCodeCheck {
  /** The entry as stored. */
  entry: KeyCodeEntry;
  status: KeyCodeStatus;
  /** ok and moved: the line the name is on now. */
  line?: number;
  /** ok and moved: the line looks like the definition of the name (Wave 5b, see `CodeSearchLine.def`). */
  def?: true;
  /** The result in words ("moved to line 42", "the file is gone"). */
  text: string;
  /** file-missing, name-missing and outside-paths: the rule ID (KEY_CODE_RULES); none for ok, moved and not-checked. */
  rule?: (typeof KEY_CODE_RULES)[keyof typeof KEY_CODE_RULES];
}

/** Why a file is suggested as key code (a heuristic, never saved without a click). */
export type KeyCodeHintSignal = "name" | "folder" | "entry" | "used" | "longest";

/** A file dp suggests as a component's key code, with the signal that put it there. */
export interface KeyCodeHint {
  path: string;
  signal: KeyCodeHintSignal;
  /** The signal in words ("its name is the component's name"). */
  why: string;
}

/**
 * `GET /api/code/key?owner=`: an element's key code, each entry checked; with `&hints=1` also up to 5 hints (they read the
 * element's code up to the search caps, so they are made only when asked; without it `hints` is empty and `hintsCut` null).
 */
export interface KeyCodeResponse {
  owner: string;
  entries: KeyCodeCheck[];
  hints: KeyCodeHint[];
  /** The hints were found within the search caps and a cap cut them ("searched N of M files"), or null. */
  hintsCut: string | null;
  /** The element's code files per language, most files first (Wave 5b); counted from file names, only the files dp may open. */
  languages: LanguageCount[];
  /** The count stopped at its cap, in words, or null. */
  languagesCut: string | null;
}

/** A row BMO proposed for an element's key code (propose-key-code), after dp checked it. */
export interface KeyCodeProposal {
  /** The entry as it would be pinned: the path of the excerpt the cite names, never a path the answer wrote. */
  entry: KeyCodeEntry;
  /** BMO's reason, shown as plain text; never copied into the entry. */
  why: string;
  /** Only a verified row can be pinned. */
  verified: boolean;
  /** Why the row could not be verified, in words. */
  problem?: string;
}

/** What BMO says an import with several matches means (resolve-imports, Wave 5b), after dp checked it. */
export interface ImportChoice {
  /** The import, one of those dp listed in the prompt. */
  file: string;
  line: number;
  spec: string;
  /** The file BMO says it means, always one of dp's candidates; null when the row does not hold. */
  target: string | null;
  /** BMO's reason, shown as plain text. */
  why: string;
  /** True when the cite covers the import's line and the file is one of dp's candidates. */
  verified: boolean;
  /** Why the row does not hold, in words. */
  problem?: string;
}

// ---- BMO's reviews (Wave 11): antipattern-review, check-decisions, propose-ratings

/** What one request of BMO's reviews may ask about (the words and rules around the answers are in `shared/bmoReview.ts`). */
export const BMO_REVIEW_LIMITS = {
  /** Problems or decisions in one request: each needs a verdict with reasons, and a reply has a limit. */
  asked: 20,
  /** Selected elements and lines that make one scope. */
  refs: 50,
} as const;

/** What BMO says about a decision. */
export const DECISION_VERDICTS = ["holds", "possibly-violated", "cannot-tell"] as const;
export type DecisionVerdict = (typeof DECISION_VERDICTS)[number];
export type BmoReviewVerdict = DesignReviewVerdict | DecisionVerdict;

/** The part of the design a request was about. */
export interface BmoReviewScope {
  type: "element" | "diagram" | "refs" | "changes";
  /** In words: the element's name, the diagram's title, "3 boxes", "What the draft \"x\" changes". */
  name: string;
  /** element: its ID. diagram: its key. */
  id?: string;
}

/** One thing BMO was asked about, with its verdict after dp's checks. BMO's own texts are the statements of the answer, by their index. */
export interface BmoReviewRow {
  /** As the `from` of a design review's row. */
  from: { type: "list" | "note" | "decision"; id: string };
  /** dp's text of the row, which names the problem; for a decision "Not followed: <title>". */
  text: string;
  /** Null: the answer says nothing about it. */
  verdict: BmoReviewVerdict | null;
  /** Its reasons: `index` of the statements of `BmoCitedAnswer`, those held back included. */
  statements: number[];
  /** What BMO would do about it, or why it suggests `status` (check-decisions): the `index` of a statement, which can be one that is held back. */
  remedy?: number;
  /** check-decisions: BMO suggests this status for the decision. Shown with a question mark, never applied. */
  status?: "superseded" | "deprecated";
  /** Whether the verdict may be used: a verdict that says something is wrong needs a reason with a valid cite. */
  ok: boolean;
  /** Why it may not, or why there is no verdict, in words. */
  problem?: string;
  /** What dp's own checks say about the same thing in the same part of the design. */
  dp: DesignReviewCheck;
  /** Where dp and BMO do not agree, as a sentence (`disagreement` in shared/bmoReview.ts). */
  disagreement?: string;
}

export interface BmoReview {
  scope: BmoReviewScope;
  rows: BmoReviewRow[];
  /** Results of the answer that dp left out, in words: about something that was not asked, or a second one about the same thing. */
  ignored: string[];
}

/** The stars BMO proposes for one characteristic of the element, after dp's checks. */
export interface BmoRatingRow {
  /** As the project's list writes it. */
  name: string;
  /** Null: BMO proposes none. */
  current: number | null;
  needed: number | null;
  /** Its reasons: `index` of the statements of `BmoCitedAnswer`, those held back included. */
  statements: number[];
  /** Only such a row can be accepted: at least one proposed value, and a reason with a valid cite. */
  ok: boolean;
  problem?: string;
}

export interface BmoRatings {
  /** The element the stars are for. */
  element: string;
  rows: BmoRatingRow[];
  /** As in `BmoReview`. */
  ignored: string[];
}

// ------------------------------------------------------------------ reference notes (Wave 3)

export const REFERENCE_KINDS = ["pattern", "anti-pattern", "principle", "checklist", "note"] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];
export const REFERENCE_KIND_LABEL: Record<ReferenceKind, string> = {
  pattern: "Pattern",
  "anti-pattern": "Anti-pattern",
  principle: "Principle",
  checklist: "Checklist",
  note: "Note",
};
/** Where an entry lives: the project's `architecture/reference/` or the hub's `reference/`. */
export type ReferenceScope = "project" | "hub";

/** One reference note (`<slug>.md`). Unknown front matter keys and unknown `##` sections are kept (`extraMeta`, `extra`) and written back in order. */
export interface ReferenceEntry {
  slug: string;
  title: string;
  kind: ReferenceKind;
  tags: string[];
  characteristics: string[];
  /** Ids of the rules (Wave 8) that point at this note; free text until then. */
  rules: string[];
  sources: string[];
  /** Pre-selected for BMO's review (Wave 11). */
  check: boolean;
  /** Text between the title and the first `##` heading. */
  intro: string;
  summary: string;
  /** "Signs to look for". */
  signs: string;
  /** "Why it hurts" (anti-pattern) or "Why it helps" (pattern): see `whyHeading`. */
  why: string;
  whyHeading: "Why it hurts" | "Why it helps";
  /** "What to do instead". */
  instead: string;
  example: string;
  /** "My notes". */
  notes: string;
  /** `##` sections dp does not know, in order. */
  extra: { heading: string; body: string }[];
  /** Front matter keys dp does not know, with their text as written. */
  extraMeta: [string, string][];
  /** `#` lines of the front matter, each after the key it follows (null: before the first key). */
  metaNotes: { after: string | null; text: string }[];
  /** The order of keys and sections as read, so a rewrite keeps it. */
  layout?: { meta: string[]; sections: string[] };
  scope: ReferenceScope;
  /** A project entry with the same slug as a hub entry (it wins). */
  overridesHub?: boolean;
  /** A hub entry that a project entry of the same slug hides. */
  overridden?: boolean;
}

/** What a person (or a starter) gives to make or change an entry; absent fields stay as they are (a change) or empty (a new entry). */
export interface ReferenceEntryInput {
  slug?: string;
  title?: string;
  kind?: ReferenceKind;
  tags?: string[];
  characteristics?: string[];
  rules?: string[];
  sources?: string[];
  check?: boolean;
  intro?: string;
  summary?: string;
  signs?: string;
  why?: string;
  whyHeading?: "Why it hurts" | "Why it helps";
  instead?: string;
  example?: string;
  notes?: string;
}

/** An entry in the list: no sections except a short `summary`. */
export interface ReferenceSummary {
  slug: string;
  title: string;
  kind: ReferenceKind;
  tags: string[];
  characteristics: string[];
  rules: string[];
  sources: string[];
  check: boolean;
  /** The Summary section, cut to 300 characters. */
  summary: string;
  scope: ReferenceScope;
  overridesHub?: boolean;
  overridden?: boolean;
}

/** `GET /api/reference` (the project's entries with the hub's) and `GET /api/hub/reference` (the hub's entries only). */
export interface ReferenceListResponse {
  entries: ReferenceSummary[];
  /** Present only when some file in the project's reference folder could not be read. */
  unreadable?: UnreadableFile[];
  /** Present only when some file in the hub's reference folder could not be read. */
  hubUnreadable?: UnreadableFile[];
  /** The shipped starter set: how many entries it has and how many of them are in this folder. */
  starters: { total: number; added: number };
  /** The person may change this project's entries (`reference`). */
  canEdit: boolean;
  /** The person may change the hub's entries (`hub.admin`). */
  canEditHub: boolean;
  /** This project is in a hub that has reference notes of its own. */
  inHub: boolean;
  /** Hub reference answer only: why the hub's notes are off (a project is in the folder "reference"). */
  off?: string;
}
