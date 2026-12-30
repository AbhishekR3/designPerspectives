/**
 * What a diagram draws, and in words: the rows of its key (MOD-15) and the heading of a downloaded picture. Pure. A row is there only when
 * the diagram draws the thing, with the look the canvas gives it (canvas/looks.ts). Everything comes from what the server sent to this person
 * and from what is drawn of it, so a part that a role does not see adds no row (SEC-04).
 */
import { boxLook, colourOf, CUSTOM_HEADS, dashFor, edgeColor, FADED, lineLook, OUTLINE_SHAPES, type MarkLook } from "../canvas/looks.js";
import type { Colours } from "../colours.js";
import { bandRange, changeColour, CHANGE_LABEL, legendItems, NONE, noValueLabel, specLabel, type Filter, type OverlaySpec } from "../colourOverlays.js";
import { lineOffDiagram, onlyOffDiagram, REMOVED_OR_OFF } from "../drafts/ghostText.js";
import { autoLine, CONNECTION_LOOK, stageAccent, type AutoLine } from "../lineColours.js";
import { conditionChipText, lineFilterKeeps, type LineFilter } from "../../../src/shared/conditions.js";
import { HIDDEN_LINKS, VISIBLE_ONLY } from "../../../src/shared/hidingWords.js";
import { logoOf } from "../../../src/shared/logos.js";
import { FIGURES } from "../../../src/shared/metricFigures.js";
import type { AppState, Diagram, DiagramEdge, DiagramNode, EdgeConditions, ExportMeta, Lens, NodeKind } from "../../../src/shared/types.js";
import { badgeWords, STATE_ICON, type ContractMarkKind, type DiagramContractMarks } from "./contractsText.js";
import type { KeyHead, KeyRow, KeySampleData, PictureHeading } from "./keyTypes.js";
import { STATUS_ICON, STATUS_SENTENCE, type PillStatus } from "./draftStatus.js";
import { plural } from "./plural.js";

// ---- what is drawn

/** What the overlay, the filters and the lens make of one box: the part of the canvas's `NodeDecor` that says how it is drawn. */
export interface BoxDecor {
  hidden: boolean;
  outOfFocus: boolean;
  costLabel: string | null;
  /** `lit`: no value, and the box does not fade. */
  overlay: { value: string | null; color: string | null; lit?: boolean } | null;
  status?: PillStatus | null;
}

/** Whether a box is drawn: no filter hides it. */
export const boxDrawn = (d: Pick<BoxDecor, "hidden">): boolean => !d.hidden;

/** The lines that are drawn between the boxes `shown`, and how many of them the line filter leaves out. */
export function linesDrawn<E extends { source: string; target: string; conditions?: EdgeConditions }>(
  edges: readonly E[],
  shown: ReadonlySet<string>,
  filter: LineFilter,
): { lines: E[]; filtered: number } {
  const lines: E[] = [];
  let filtered = 0;
  for (const e of edges) {
    if (!shown.has(e.source) || !shown.has(e.target)) continue;
    if (lineFilterKeeps(filter, e.conditions)) lines.push(e);
    else filtered++;
  }
  return { lines, filtered };
}

export interface DrawnBox {
  node: DiagramNode;
  decor: BoxDecor;
}
export interface DrawnParts {
  boxes: DrawnBox[];
  lines: DiagramEdge[];
  /** Boxes that a Hide filter leaves out. */
  hiddenBoxes: number;
  /** Files of a code diagram that are left out ("Only files on a line to another element"). */
  hiddenFiles: number;
  /** Lines that the line filter leaves out. */
  hiddenLines: number;
}

/** The boxes and lines a diagram draws, as the canvas decides it. */
export function drawnParts(diagram: Pick<Diagram, "nodes" | "edges">, decorate: (n: DiagramNode) => BoxDecor, lineFilter: LineFilter): DrawnParts {
  const boxes: DrawnBox[] = [];
  let hiddenBoxes = 0;
  let hiddenFiles = 0;
  for (const node of diagram.nodes) {
    const decor = decorate(node);
    if (boxDrawn(decor)) boxes.push({ node, decor });
    else if (node.kind === "file") hiddenFiles++;
    else hiddenBoxes++;
  }
  const { lines, filtered } = linesDrawn(diagram.edges, new Set(boxes.map((b) => b.node.id)), lineFilter);
  return { boxes, lines, hiddenBoxes, hiddenFiles, hiddenLines: filtered };
}

// ---- the rows of the key

export interface KeyInput {
  diagram: Diagram;
  drawn: DrawnParts;
  /** "Colour by kind" is on. */
  colourful: boolean;
  relKinds: ReadonlyMap<string, string>;
  lens: Pick<Lens, "visibleSections">;
  /** The overlay that colours the boxes (null: none); the same one that `drawn` was decorated with. */
  overlay: OverlaySpec | null;
  state: AppState;
  /** The step of a flow that is played, from 0. */
  flowStep: number | null;
  /** Steps (from 1) that the variant compared with does not have. */
  onlyHereSteps: readonly number[] | null;
  contracts: DiagramContractMarks | null;
  /** The colours of the theme the diagram is drawn in. */
  colours: Colours;
}

/** The relationships of the steps of a flow before the one shown; all of them once the last step is over (`flowStep` is then the number of steps). */
export const stepsPlayed = (flow: Diagram["flow"], flowStep: number | null): Set<string> => new Set(flow && flowStep !== null ? flow.steps.slice(0, flowStep).map((s) => s.relationshipId) : []);

/** A line of the diagram with what decides its look. */
interface LineFacts {
  edge: DiagramEdge;
  auto: AutoLine | null;
  highlight: "current" | "past" | null;
  changeColor: string | null;
  /** The colour drawn is the line's own: not set by hand, and nothing else colours it now. */
  ownColour: boolean;
  /** The dash pattern drawn comes from what the line is: not from a style set by hand, nor from the compared version. */
  ownDash: boolean;
}

/** What `diagramKey` works out once for all its rows. */
interface Facts extends KeyInput {
  lines: LineFacts[];
  step: { response: boolean; ends: ReadonlySet<string> } | null;
}

function factsOf(p: KeyInput): Facts {
  const { diagram, drawn, flowStep } = p;
  const step = diagram.flow && flowStep !== null ? diagram.flow.steps[flowStep] : undefined;
  const past = stepsPlayed(diagram.flow, flowStep);
  const playing = step && diagram.edges.find((e) => e.id === step.relationshipId);
  const lines = drawn.lines.map((edge): LineFacts => {
    const highlight = step?.relationshipId === edge.id ? "current" : past.has(edge.id) ? "past" : null;
    const changeColor = p.overlay?.kind === "changes" && edge.change ? changeColour(edge.change, p.colours) : null;
    return {
      edge,
      auto: p.colourful ? autoLine(edge, diagram, p.colours, p.relKinds) : null,
      highlight,
      changeColor,
      ownColour: !colourOf(edge.style.stroke) && !highlight && !changeColor,
      ownDash: !dashFor(edge.style.strokeStyle) && !edge.ghost && highlight !== "current",
    };
  });
  return { ...p, lines, step: step ? { response: step.response, ends: new Set(playing ? [playing.source, playing.target] : []) } : null };
}

const KINDS: readonly [NodeKind, string][] = [
  ["person", "Person"],
  ["softwareSystem", "Software system"],
  ["container", "Container"],
  ["component", "Component"],
  ["stage", "Stage"],
  ["file", "File"],
];
/** The symbol that stages and files are drawn with when nobody chose another one: their own row shows it, so it is no symbol to explain. */
const KIND_SHAPE: Partial<Record<NodeKind, string>> = { stage: "pipeline", file: "document" };

type BoxSample = Extract<KeySampleData, { type: "box" }>;
const boxSample = (look: ReturnType<typeof boxLook>, more: Partial<BoxSample> = {}): BoxSample => ({
  type: "box",
  fill: look.fill,
  stroke: look.stroke,
  strokeWidth: look.strokeWidth,
  ...(look.dash ? { dash: look.dash } : {}),
  ...more,
});
/** Whether a box shows the colours of its kind: no overlay and no style set by hand covers them. */
const showsKind = (b: DrawnBox) => !b.decor.overlay?.color && !colourOf(b.node.style?.fill) && !colourOf(b.node.style?.stroke);
/** A box as it is drawn, without what was set on it by hand; `overlayColor`: in the colour of an overlay instead of its kind's. */
const cardOf = (b: DrawnBox, { colourful, colours }: Facts, overlayColor: string | null = null) =>
  boxLook({ kind: b.node.kind, archType: "", external: b.node.external }, { colourful: colourful && showsKind(b), overlayColor }, colours);
/** How much of a faded box its sample keeps. The box itself keeps less (`FADED.dimmed`), which nothing of a drawing this small would survive. */
const FADED_SAMPLE = 0.4;

function boxRows(p: Facts): KeyRow[] {
  const {
    diagram,
    drawn: { boxes },
    colourful,
    colours,
  } = p;
  const rows: KeyRow[] = [];
  for (const [kind, label] of KINDS) {
    const mine = boxes.filter((b) => b.node.kind === kind);
    if (!mine.length) continue;
    const el = { kind, archType: "", external: false };
    const accent = kind === "stage" && diagram.connector ? stageAccent(diagram.connector.relationshipId, 0, 1, colours) : null;
    const shape = KIND_SHAPE[kind];
    rows.push({
      id: `kind-${kind}`,
      group: "boxes",
      label,
      sample: boxSample(boxLook(el, { colourful: colourful && mine.some(showsKind), accent }, colours), {
        icon: kind,
        // The colour of the kind. On the diagram the icon has it too, but for a card on whose fill (an overlay's, or one set by hand) it would not show.
        iconColor: boxLook(el, { colourful }, colours).icon,
        ...(shape && mine.some((b) => b.node.archType === shape) ? { outline: shape } : {}),
      }),
    });
  }
  const external = boxes.filter((b) => b.node.external && !colourOf(b.node.style?.stroke) && !dashFor(b.node.style?.strokeStyle));
  if (external.length) {
    rows.push({ id: "external", group: "boxes", label: "External: outside our organisation", sample: boxSample(cardOf(external.find(showsKind) ?? external[0]!, p)) });
  }
  const outside = boxes.filter((b) => b.node.outside);
  if (outside.length) {
    const sample = boxSample(cardOf(outside.find(showsKind) ?? outside[0]!, p), { dash: "6 4", opacity: FADED.outside });
    rows.push({ id: "outside", group: "boxes", label: "Outside the code shown here", sample });
  }
  return rows;
}

function symbolRows({ drawn: { boxes }, state }: Facts): KeyRow[] {
  const drawn = new Set<string>();
  for (const { node } of boxes) {
    const type = node.archType;
    if (!type || type === "box" || node.kind === "person" || type === KIND_SHAPE[node.kind]) continue;
    // The icon of a stage or a file is that of its kind: only an outline tells its symbol.
    if ((node.kind === "stage" || node.kind === "file") && !OUTLINE_SHAPES.has(type)) continue;
    drawn.add(type);
  }
  return state.enums.archTypes.filter((a) => drawn.has(a.id)).map((a) => ({ id: `symbol-${a.id}`, group: "symbols", label: a.label, sample: { type: "symbol", archType: a.id } }));
}

/** What an overlay colours by, for a reader who has only the picture: a figure with its name, not only its letters. */
const overlayWords = (s: OverlaySpec): string => {
  if (s.kind === "metric" && s.name !== "cycle") return `${FIGURES[s.name].name} (${FIGURES[s.name].short})`;
  return s.kind === "cost" ? "Monthly cost" : specLabel(s);
};

/** A box that is faded because of what the row says. */
const fadedSample = (b: DrawnBox, p: Facts): BoxSample => {
  const look = cardOf(b, p);
  return boxSample(look, { icon: b.node.kind, iconColor: look.icon, opacity: FADED_SAMPLE });
};

/** The colours of the overlay, and the boxes that a focus fades, with an overlay or without one. */
function colourRows(p: Facts): KeyRow[] {
  const faded = p.drawn.boxes.find((b) => b.decor.outOfFocus);
  return [...overlayRows(p), ...(faded ? [{ id: "out-of-focus", group: "colours" as const, label: "Faded: not in focus", sample: fadedSample(faded, p) }] : [])];
}

/** One row for each value of the overlay that colours a box, and one for the boxes without a value. The changes have rows of their own (`changeRows`). */
function overlayRows({ overlay, drawn: { boxes }, state, diagram, colours }: Facts): KeyRow[] {
  if (!overlay || overlay.kind === "changes") return [];
  const byValue = new Map<string, number>();
  let none = 0;
  for (const { decor } of boxes) {
    if (!decor.overlay) continue;
    if (decor.overlay.color && decor.overlay.value !== null) byValue.set(decor.overlay.value, (byValue.get(decor.overlay.value) ?? 0) + 1);
    else none++;
  }
  const what = overlayWords(overlay);
  const rows = legendItems(overlay, state, diagram, colours).flatMap((it, i): KeyRow[] => {
    const n = byValue.get(it.key);
    if (!n) return [];
    const range = overlay.kind === "cost" ? `, ${bandRange(i, state.costSettings)}` : "";
    const logo = overlay.kind === "tech" && logoOf(it.key) ? { logo: it.key } : {};
    return [{ id: `overlay-${it.key}`, group: "colours", label: `${what}: ${it.label}${range}`, sample: { type: "dot", color: it.color, ...logo }, n }];
  });
  if (none) rows.push({ id: `overlay-${NONE}`, group: "colours", label: `${what}: ${noValueLabel(overlay)} (faded)`, sample: { type: "dot", color: null }, n: none });
  return rows;
}

type LineSample = Extract<KeySampleData, { type: "line" }>;
const line = (c: Colours, more: Partial<LineSample> = {}): LineSample => ({ type: "line", colors: [c.line], width: 1.6, ...more });
const HEAD_WORDS: Record<(typeof CUSTOM_HEADS)[number], string> = { diamond: "Diamond end", "diamond-open": "Open diamond end", circle: "Circle end", bar: "Bar end" };

/** A line of a code diagram that stands for no relationship: a file imports another one. */
const isImport = (e: DiagramEdge, d: Pick<Diagram, "level">): boolean => d.level === "code" && e.relationshipIds.length === 0;

/** What the lines of one colour group are called. */
function groupWords(group: string, hues: number, { diagram, colourful, drawn }: Facts): string {
  if (group === "import") return "A file imports another file";
  if (group === "plain") return colourful ? "Of no known kind" : "Relationship";
  if (group !== "pipeline") return CONNECTION_LOOK[group]!.label;
  if (diagram.level === "connector") return drawn.boxes.some((b) => b.node.kind === "stage") ? "From stage to stage of this pipeline" : "This connection";
  return hues > 1 ? "Pipeline with stages (a colour for each)" : "Pipeline with stages";
}

/** The lines as they are drawn: their colours, the dash patterns that mean something, and what is at their ends. */
function lineRows(p: Facts): KeyRow[] {
  const { diagram, lines, colours: c } = p;
  const rows: KeyRow[] = [];
  const groups = new Map<string, { n: number; colors: Set<string>; own: LineFacts | null }>();
  for (const l of lines) {
    if (!l.ownColour) continue;
    // A grey line that sums up others is told by its pattern, below.
    const group = l.auto?.group ?? (isImport(l.edge, diagram) ? "import" : l.edge.derived ? null : "plain");
    if (group === null) continue;
    const g = groups.get(group) ?? { n: 0, colors: new Set<string>(), own: null };
    g.n++;
    g.colors.add(edgeColor({ derived: l.edge.derived, style: {}, auto: l.auto }, c));
    // The pattern of the kind itself comes before that of a line that sums up others.
    if (l.ownDash && (!g.own || (g.own.edge.derived && !l.edge.derived))) g.own = l;
    groups.set(group, g);
  }
  for (const id of [...Object.keys(CONNECTION_LOOK), "pipeline", "import", "plain"]) {
    const g = groups.get(id);
    if (!g) continue;
    const look = lineLook({ derived: g.own?.edge.derived ?? false, style: {}, auto: g.own?.auto }, c);
    rows.push({
      id: `line-${id}`,
      group: "lines",
      label: groupWords(id, g.colors.size, p),
      sample: line(c, { colors: [...g.colors], width: id === "pipeline" ? 2.2 : look.strokeWidth, ...(look.strokeDasharray ? { dash: look.strokeDasharray } : {}) }),
      n: g.n,
    });
  }
  const pattern = (id: string, label: string, is: (l: LineFacts) => boolean, sample: LineSample) => {
    const n = lines.filter(is).length;
    if (n) rows.push({ id, group: "lines", label, sample, n });
  };
  const summary = lineLook({ derived: true, style: {} }, c);
  pattern("line-derived", "Stands for relationships of parts inside the boxes", (l) => l.edge.derived && l.ownDash, line(c, { colors: [summary.stroke], dash: summary.strokeDasharray }));
  // The server draws these two with a dash of their own unless one was set by hand (`decorate` in src/core/diagrams.ts).
  pattern(
    "line-guessed",
    "The file at its end is guessed from the imports",
    (l) => l.edge.codeEnd === "guessed" && l.edge.style.strokeStyle === "dashed" && !l.edge.ghost,
    line(c, { dash: dashFor("dashed") }),
  );
  pattern("line-unknown", "The file at its end is not known", (l) => l.edge.codeEnd === "unknown" && l.edge.style.strokeStyle === "dotted" && !l.edge.ghost, line(c, { dash: dashFor("dotted") }));
  // Ends. A line whose arrow was turned round, taken away or doubled by hand has no row: dp does not know what was meant by it.
  const heads = new Set<KeyHead>();
  let ordinary: KeyHead | null = null;
  for (const l of lines) {
    const mode = l.edge.style.arrow ?? "end";
    const head = l.edge.style.arrowHead ?? "filled";
    // A reply that is played points back along its line, also where the line has no end of its own.
    const reply = l.highlight === "current" && !!p.step?.response;
    if (mode === "none" && !reply) continue;
    heads.add(head);
    if ((mode === "end" || mode === "both") && !reply && (head === "filled" || (head === "open" && !ordinary))) ordinary = head;
  }
  if (ordinary) rows.push({ id: "line-arrow", group: "lines", label: "The label reads in the direction of the arrow", sample: line(c, { head: ordinary }) });
  for (const head of CUSTOM_HEADS) if (heads.has(head)) rows.push({ id: `head-${head}`, group: "lines", label: HEAD_WORDS[head], sample: line(c, { head }) });
  return rows;
}

const mark = (look: MarkLook, more: { icon?: string; text?: string }): KeySampleData => ({ type: "mark", ...look, ...more });

function flowRows(p: Facts): KeyRow[] {
  const {
    lines,
    step,
    drawn: { boxes },
    onlyHereSteps,
    colours: c,
  } = p;
  const rows: KeyRow[] = [];
  const add = (id: string, label: string, sample: KeySampleData) => rows.push({ id, group: "flow", label, sample });
  if (step) {
    const current = lines.find((l) => l.highlight === "current")?.edge.style;
    if (current) {
      const { arrow, arrowHead: head = "filled" } = current;
      const look: Partial<LineSample> = { colors: [c.flowCurrent], width: lineLook({ derived: false, style: {}, highlight: "current" }, c).strokeWidth };
      add("flow-current", "The step shown", line(c, { ...look, ...(arrow === "none" && !step.response ? {} : { head }) }));
      if (step.response) add("flow-reply", "A reply: it runs back along the line", line(c, { ...look, head, backwards: true }));
    }
  }
  if (lines.some((l) => l.highlight === "past"))
    add("flow-past", "Steps already played", line(c, { colors: [c.flowPast], width: lineLook({ derived: false, style: {}, highlight: "past" }, c).strokeWidth }));
  if (step && boxes.length) {
    const faded = boxes.find((b) => !step.ends.has(b.node.id));
    if (faded || lines.some((l) => !l.highlight)) add("flow-faded", "Faded: not in this step", fadedSample(faded ?? boxes[0]!, p));
  }
  if (onlyHereSteps && lines.some((l) => l.edge.steps?.some((n) => onlyHereSteps.includes(n)))) {
    add("flow-variant-only", "A step that only this variant has", mark(c.marks["variant-only"], { text: "1. ..." }));
  }
  return rows;
}

const CHANGES = ["added", "changed", "inner", "removed"] as const;

function changeRows(p: Facts): KeyRow[] {
  const {
    overlay,
    lines,
    drawn: { boxes },
    state,
    colours: c,
  } = p;
  const rows: KeyRow[] = [];
  const coloured = overlay?.kind === "changes";
  for (const change of CHANGES) {
    // Without the overlay only what the other version had is drawn differently.
    const gone = change === "removed";
    if (!coloured && !gone) continue;
    // An overlay does not reach files and stages: a removed one is still drawn as what the other version had.
    const inBoxes = boxes.filter(({ node, decor: { overlay: o } }) => (coloured && o ? !!o.color && o.value === change : gone && !!node.ghost));
    const inLines = coloured ? lines.filter((l) => l.changeColor && l.edge.change === change) : lines.filter((l) => l.edge.ghost);
    const n = inBoxes.length + inLines.length;
    if (!n) continue;
    const color = coloured ? c.change[change] : null;
    // A box or a line can have left this diagram while the model shown still has it.
    const off = gone && (inBoxes.some((b) => onlyOffDiagram(b.node, state)) || inLines.some((l) => lineOffDiagram(l.edge, state)));
    const look = lineLook({ derived: false, style: {}, changeColor: color, ghost: gone }, c);
    rows.push({
      id: `change-${change}`,
      group: "changes",
      label: off ? REMOVED_OR_OFF : CHANGE_LABEL[change]!,
      sample: inBoxes.length
        ? boxSample(cardOf(inBoxes[0]!, p, inBoxes[0]!.decor.overlay?.color ? color : null), gone ? { dash: "6 4", opacity: FADED.ghost, struck: true } : {})
        : line(c, { colors: [look.stroke], width: look.strokeWidth, ...(gone ? { dash: look.strokeDasharray, opacity: look.opacity } : {}) }),
      n,
    });
  }
  // A box that is marked Deprecated is unchanged too, but does not fade: its mark has a row of its own.
  const same = coloured ? boxes.filter(({ decor: { overlay: o } }) => o && !o.color && !o.lit) : [];
  if (same.length) {
    const sample = boxSample(cardOf(same[0]!, p), { opacity: FADED.noValue });
    rows.push({ id: "change-none", group: "changes", label: `${noValueLabel({ kind: "changes" })} (faded)`, sample, n: same.length });
  }
  return rows;
}

const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The marks that say something of the design, each under the condition the box or the line draws it (`C4Node` and `C4Edge` in canvas/BoxesAndLines.tsx). */
function markRows({ drawn: { boxes }, lines, lens, contracts, state, colours: { marks } }: Facts): KeyRow[] {
  const rows: KeyRow[] = [];
  const add = (on: boolean, id: string, label: string, sample: KeySampleData) => on && rows.push({ id, group: "marks", label, sample });
  const has = (s: Lens["visibleSections"][number]) => lens.visibleSections.includes(s);

  add(
    lines.some((l) => !!conditionChipText(l.edge.conditions)),
    "mark-condition",
    "The condition under which the line is used",
    mark(marks.condition, { text: "a = b" }),
  );
  const contractKinds = new Set<ContractMarkKind | undefined>([
    ...boxes.map((b) => (b.node.ghost ? undefined : contracts?.nodes.get(b.node.id))),
    ...lines.map((l) => (l.edge.ghost ? undefined : contracts?.edges.get(l.edge.id)?.kind)),
  ]);
  for (const kind of ["breaking", "changed"] as const) add(contractKinds.has(kind), `mark-contract-${kind}`, badgeWords(kind), mark(marks[kind], { icon: STATE_ICON[kind] }));

  for (const status of ["future", "deprecated", "removed"] as const) {
    add(
      boxes.some((b) => b.decor.status === status),
      `mark-status-${status}`,
      STATUS_SENTENCE[status],
      mark(marks[`status-${status}`], { icon: STATUS_ICON[status] }),
    );
  }

  const levels = new Set<string | null>([...(has("sensitive") ? boxes.map((b) => b.node.sensitivityLevel) : []), ...lines.map((l) => l.edge.sensitivityLevel)]);
  for (const level of state.enums.sensitivity) {
    const look = `sens-${level}`;
    add(levels.has(level), `mark-${look}`, `Sensitive data: ${level}`, mark(look in marks ? marks[look as keyof typeof marks] : marks.subtle, { text: "Data" }));
  }
  add(
    has("cost") && boxes.some((b) => !!b.decor.costLabel && !b.decor.overlay),
    "mark-cost",
    `Monthly cost, with everything inside it${state.partial ? ` (${VISIBLE_ONLY})` : ""}`,
    mark(marks.cost, { text: "/mo" }),
  );
  add(has("characteristics") && boxes.some((b) => b.node.characteristics?.some((c) => c.driving)), "mark-driving", "Characteristics that drive its design", mark(marks.subtle, { text: "★" }));
  add((has("notes") && boxes.some((b) => !!b.node.notes)) || lines.some((l) => l.edge.hasNotes), "mark-notes", "The model has notes about it", mark(marks.subtle, { text: "Notes" }));
  const hidden = new Set(state.partial?.elements);
  add(
    boxes.some((b) => !b.node.ghost && hidden.has(b.node.id)),
    "mark-hidden-links",
    upperFirst(HIDDEN_LINKS),
    mark(marks["hidden-links"], { icon: "eyeOff" }),
  );
  return rows;
}

/** The rows of a diagram's key, in the order of `KEY_GROUPS`: one for each thing that is drawn and that dp knows the meaning of. A colour, border or size set by hand has none. */
export function diagramKey(input: KeyInput): KeyRow[] {
  const p = factsOf(input);
  return [boxRows, symbolRows, colourRows, lineRows, flowRows, changeRows, markRows].flatMap((rows) => rows(p));
}

/** The colours that lines are told apart by, for the small dots of the Key button. */
export const keyDots = (rows: readonly KeyRow[], c: Colours): string[] => {
  const grey = [c.line, c.derivedLine];
  return [...new Set(rows.flatMap((r) => (r.group === "lines" && r.sample.type === "line" ? r.sample.colors : [])))].filter((c) => !grey.includes(c));
};

// ---- the heading of a downloaded picture

/** The day on the clock of this computer, as 2026-12-28. */
export const localDay = (now: Date): string => [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((v) => String(v).padStart(2, "0")).join("-");

export interface HeadingInput {
  diagram: Diagram;
  drawn: DrawnParts;
  state: Pick<AppState, "workspace" | "model" | "compare" | "partial">;
  filters: readonly Filter[];
  lineFilter: LineFilter;
  flowStep: number | null;
  /** The day of the download (`localDay`). */
  day: string;
  /** What a static export says of itself (`exportMeta()`); null in the app. */
  snapshot: Pick<ExportMeta, "commit" | "date" | "role"> | null;
}

const LEVEL_WORDS: Record<Exclude<Diagram["level"], "flow">, string> = {
  landscape: "systems and people",
  context: "system context",
  container: "containers",
  component: "components",
  code: "code",
  connector: "inside a connection",
};

function headingTitle({ diagram: d, state }: HeadingInput): string {
  // The breadcrumb ends with the bare name of what the diagram is about.
  const name = d.boundary?.name || d.breadcrumb.at(-1)?.label || d.title;
  switch (d.level) {
    case "landscape":
      return state.workspace.name ? `System landscape of ${state.workspace.name}` : "System landscape";
    case "context":
      return `Context diagram of ${name}`;
    case "container":
      return `Container diagram of ${name}`;
    case "component":
      return `Component diagram of ${name}`;
    case "code":
      return `Code diagram of ${d.code?.ownerName || name}`;
    case "connector":
      return `Connector diagram: ${d.connector?.name || name}`;
    case "flow":
      return `Flow diagram: ${d.flow?.title || d.title}`;
  }
}

/** Which lines the line filter keeps, in words. */
const keptLines = (f: LineFilter): string => (f === "plain" ? "without a condition" : f === "with" ? "with a condition" : `with the flag "${f.slice("flag:".length)}"`);
/** The server's title of a version, inside a sentence. */
const inSentence = (title: string): string => title.replace(/^Main model/, "the main model");

/** What stands above the diagram in a downloaded picture: what it is, and what a reader away from dp cannot see in it. */
export function pictureHeading(p: HeadingInput): PictureHeading {
  const { diagram, drawn, state, filters, snapshot } = p;
  const lines: string[] = [];
  const add = (...parts: (string | false | null | undefined)[]) => {
    const text = parts.filter((x): x is string => !!x).join(" · ");
    if (text) lines.push(text);
  };
  add(diagram.level !== "flow" && `C4 level ${diagram.c4.replace(/\D/g, "")}, ${LEVEL_WORDS[diagram.level]}`, `Downloaded on ${p.day}`);
  if (snapshot) add("From a read-only snapshot", snapshot.commit && `commit ${snapshot.commit.slice(0, 7)}`, snapshot.date, snapshot.role && `as ${snapshot.role}`);
  const shown = state.model.ref !== "main" || state.compare ? state.model.title : "";
  add(shown && (state.compare ? `${shown}, compared with ${inSentence(state.compare.title)}` : shown));
  const flow = diagram.flow;
  add(flow?.variant && `Variant "${flow.variant}" of "${flow.variantOf}"`, flow && p.flowStep !== null && p.flowStep < flow.steps.length && `Step ${p.flowStep + 1} of ${flow.steps.length}`);
  const named = (mode: Filter["mode"]) => filters.filter((f) => f.mode === mode).map((f) => f.label);
  if (drawn.hiddenBoxes) add(`${plural(drawn.hiddenBoxes, "box", "boxes")} hidden by a filter (${named("hide").join("; ")})`);
  if (drawn.hiddenLines) add(`${plural(drawn.hiddenLines, "line")} hidden by the line filter: only lines ${keptLines(p.lineFilter)} are shown`);
  if (drawn.hiddenFiles) add(`${plural(drawn.hiddenFiles, "file")} not on a line to another element ${drawn.hiddenFiles === 1 ? "is" : "are"} hidden`);
  if (drawn.boxes.some((b) => b.decor.outOfFocus)) add(`Focus on ${named("focus").join(" or ")}: the other boxes are faded`);
  if (state.partial) add(upperFirst(VISIBLE_ONLY));
  return { title: headingTitle(p), lines };
}
