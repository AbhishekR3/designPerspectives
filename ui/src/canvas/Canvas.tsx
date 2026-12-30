import {
  Background,
  ConnectionMode,
  Controls,
  MarkerType,
  ReactFlow,
  applyNodeChanges,
  useReactFlow,
  useStore,
  useStoreApi,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type NodeSelectionChange,
  ViewportPortal,
} from "@xyflow/react";
import type { DiagramContractMarks } from "../common/contractsText";
import { leadsElsewhere, type LeadsTo } from "../common/leadsTo";
import { canvasInsets, fitInsets } from "./coveredEdges";
import { viewToShow } from "./viewToShow";
import { selectionFocus } from "./selectionFocus";
import { isMac } from "./ContextMenu";
import { autoLine, stageAccent } from "../lineColours";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import type { PillStatus } from "../common/draftStatus";
import { inPicture, pictureLines, pictureNodes } from "./asPicture";
import { joinBounds, saveBlob } from "./picture";
import { PictureHeads, pictureFile, pictureFont, takePicture } from "./PictureFrame";
import { useLayoutLimits } from "../hooks/useLayoutLimits";
import { useColours } from "../hooks/useTheme";
import { detailAt, type Detail } from "./detail";
import { CUSTOM_HEADS, edgeColor } from "./looks";
import {
  EdgeLights,
  FOCUS_WORDS,
  MarkerDefs,
  edgeTypes,
  layoutPoints,
  lineShape,
  nodeTypes,
  pointAlong,
  type C4EdgeData,
  type C4NodeData,
  type NodeActions,
  type OverlayInfo,
  type Rect4,
} from "./BoxesAndLines";
import { errorMessage, notify, run } from "../common/notify";
import { edgeCommentTarget, type CommentCount } from "../common/comments";
import type { KeyRow, PictureHeading } from "../common/keyTypes";
import { boxDrawn, linesDrawn, stepsPlayed } from "../common/diagramKey";
import { logosSettled } from "../common/logoDrawings";
import { changeColour } from "../colourOverlays";
import { DRAG_TYPE, type PaletteItem } from "./Palette";
import { isSharedResource } from "../../../src/shared/usedBy";
import { estimateLabelSize } from "./labelSize";
import { conditionChipText, type LineFilter } from "../../../src/shared/conditions";
import { plural } from "../common/plural";
import { edgeBadgeTexts } from "../testing/TestingBadges";
import type { EdgeMark, TestingDecor } from "../testing/testingDecor";
import { crowdedPairs, movePoints, selectionInput, spreadLayout, spreadSelected } from "./makeRoom";
import { carryLines, layoutLines, reusable, updateLines, type LineInput, type LinePrevious } from "./lineLayout";
import type { Box } from "./routing";
import { NODE_H, NODE_W, autoLayout, defaultSize, findFreeSpot, placeMissing, type Rect, type Size } from "./layout";
import { nodeSelection, selectedNodeIds, type CommentTarget, type Diagram, type DiagramNode, type EdgeLayout, type Lens, type PartialView, type Pt, type Selection } from "../types";

export interface CanvasHandle {
  freeSpot(size?: Size): Pt;
  /** The free spot nearest to a box of this size centred on `center` (diagram coordinates): its top-left. */
  spotAt(center: Pt, size: Size): Pt;
  relayout(): Promise<void>;
  /** Download a picture of the diagram, without what belongs to the app (the selection, comments, the testing mode). */
  exportImage(format: "svg" | "png"): Promise<void>;
  /** Move boxes by a step; several boxes are saved in one request. The new place is said to a screen reader. */
  nudge(ids: string[], dx: number, dy: number): void;
  /**
   * Add space between boxes. "room": only where boxes, lines or labels are too close (nothing is saved when nothing is).
   * "out": the same, and every gap grows by about 20%. All moved boxes are saved in one request (one undo step).
   * With two or more boxes selected only those boxes are spread among themselves (around their centre); boxes
   * that are then too close to an unselected box push it away just far enough. Otherwise the whole diagram.
   */
  spread(mode: "room" | "out"): Promise<void>;
  fit(): void;
  zoom(dir: 1 | -1): void;
  /** Where the right-click menu opens from the keyboard: on the selected box or line (its centre on
   *  screen), else the middle of the canvas. */
  menuSpot(selection: Selection): { target: ContextTarget; client: Pt } | null;
}

/** How overlays and filters show one element: colour/chip, hidden by a Hide filter, in or out of focus. */
export interface NodeDecor {
  overlay: OverlayInfo | null;
  hidden: boolean;
  focused: boolean;
  outOfFocus: boolean;
  costLabel: string | null;
  /** The status pill of a box in a draft; absent or null: none. */
  status?: PillStatus | null;
}

export interface LayoutPatch {
  sizes?: Record<string, Size | null>;
  edges?: Record<string, EdgeLayout | null>;
}

/** Where a connection point sits on a box, as fractions of the box. */
const HANDLE_ANCHOR: Record<string, Pt> = { t: { x: 0.5, y: 0 }, r: { x: 1, y: 0.5 }, b: { x: 0.5, y: 1 }, l: { x: 0, y: 0.5 } };

interface Props {
  diagram: Diagram;
  /** The diagram's own colours are on (lines by connection kind, pipeline hues, a tint per kind of box). */
  colourful: boolean;
  /** "Focus on the selected box" is on: see selectionFocus.ts. */
  focusOn: boolean;
  /** The kind of each relationship (see `relationshipKinds`), so a summary line can take the colour of the lines behind it. */
  relKinds: ReadonlyMap<string, string>;
  lens: Lens;
  /** Who uses each element (`usedByIndex`, MOD-02): three or more users show the box's "Used by N" badge. */
  usedBy: ReadonlyMap<string, readonly string[]> | null;
  decorate(n: DiagramNode): NodeDecor;
  /** What each box leads to; null: no menu on a box (System Testing). */
  leads: LeadsTo | null;
  /** The badge or the quick bar button of a box was pressed. */
  onLeads(id: string, button: HTMLElement): void;
  actions: NodeActions | null;
  archTypes: { id: string; label: string }[];
  renameId: string | null;
  onRenameStarted(): void;
  onDropItem(item: PaletteItem, topLeft: Pt): void;
  /** `at` in diagram coordinates, `client` the same point on screen (for a menu there). */
  onConnectToEmpty(sourceId: string, at: Pt, sourceAnchor: Pt | undefined, client: Pt): void;
  flowStep: number | null;
  /** Colour lines by change (the Changes overlay is on). */
  showChanges: boolean;
  selection: Selection;
  onSelect(sel: Selection): void;
  onDrill(key: string): void;
  onConnect(source: string, target: string, anchors: { sourceAnchor?: Pt; targetAnchor?: Pt }): void;
  onPositions(positions: Record<string, Pt>, auto?: boolean): void;
  /** `auto`: a detail of the edit just made (hand-set line corners carried along with moved boxes), not an undo step of its own. */
  onLayout(patch: LayoutPatch, auto?: boolean): void;
  /** A box was resized: its new size, and its new place when the resize moved it (null: it did not). One undo step for both. */
  onResized(id: string, size: Size, place: Pt | null): void;
  onOpenFile(path: string): void;
  onContextMenu(target: ContextTarget, client: Pt): void;
  handleRef: Ref<CanvasHandle>;
  /** Open comment threads per element and per relationship (badges), and a click on one. */
  commentCounts: { element: Record<string, CommentCount>; relationship: Record<string, CommentCount> };
  /** System testing mode: what is drawn on lines and boxes (points, breakpoints, paused calls, trace hops); null or absent when the mode is off. */
  testing?: TestingDecor | null;
  onComments(target: CommentTarget): void;
  /** The model shown cannot be changed by this person: no dragging, resizing, connecting or dropping, and nothing is saved. */
  readOnly: boolean;
  /** The model version shown (main, a draft, a git ref) and what it is compared with: when it changes, every line is planned again. */
  version: string;
  /** The line filter ("Show lines"): lines it does not keep are not drawn, and a notice says how many. Not saved. */
  lineFilter: LineFilter;
  onShowAllLines(): void;
  /** How many file boxes of a code diagram are not shown ("Only files on a line to another element"); a notice says so. */
  hiddenFiles?: number;
  onShowAllFiles?(): void;
  /** Flow steps (numbers from 1) that the variant compared with does not have: their lines are marked. Null: no comparison. */
  onlyHereSteps: number[] | null;
  /** The condition of each relationship in full words (`conditionText`), by relationship ID: the title of a chip. */
  conditionTexts: Record<string, string>;
  /** Lines and boxes that use a contract that changed (Wave 13); null where the lens shows no contracts. */
  contracts: DiagramContractMarks | null;
  /** A line's contract badge was pressed. */
  onContract(edgeId: string): void;
  /** The person's role does not show everything: which boxes connect to a part they cannot see (`AppState.partial`). */
  partial?: PartialView;
  /** The title and the key of a downloaded picture of what is shown now, asked for when it is taken; null: the picture has neither. */
  pictureFrame(): { heading: PictureHeading; rows: readonly KeyRow[] } | null;
  /** Extra layers drawn inside the canvas (the comment notes, which pan and zoom with the diagram). */
  children?: ReactNode;
}

type P = Record<string, Pt>;

/** What was right-clicked: a box, a line, or empty canvas (with the point, in diagram coordinates). */
export type ContextTarget = { type: "node"; id: string } | { type: "edge"; id: string } | { type: "pane"; at: Pt };

/** Room kept around the diagram, beyond the floating controls that cover the edges of the canvas. */
const FIT_PAD = 20;
/** The largest zoom of fitting the view: one or two boxes do not fill the canvas, and there is room to add the next. */
const FIT_MAX_ZOOM = 1.25;
const motion = (ms: number) => (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : ms);
/**
 * Fit-to-view options: the diagram is fitted into the part of the canvas that the top bars, the Add list,
 * the dock and the zoom buttons do not cover (measured now, so it follows the palette being open or collapsed). `diagram`: its size, for what
 * can be cleared in two ways (the card of a flow).
 */
function fitOptions(canvas: HTMLElement | null, duration: number, diagram: { width: number; height: number }) {
  const i = fitInsets(canvas?.closest<HTMLElement>(".canvas-wrap") ?? canvas, diagram, FIT_PAD);
  const px = (v: number): `${number}px` => `${Math.max(FIT_PAD, v + FIT_PAD)}px`;
  return { padding: { top: px(i.top), bottom: px(i.bottom), left: px(i.left), right: px(i.right) }, maxZoom: FIT_MAX_ZOOM, duration: motion(duration) };
}

/** What dp last said of a download and still stands there. Not of one canvas: another diagram has a canvas of its own. */
let toldOfPicture: string | null = null;

/** Two frames: what was changed is laid out and painted then. A page in the background paints no frames, and a picture is taken there all the same. */
const painted = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    window.setTimeout(resolve, 500);
  });

/** `f` as a function that stays the same from one render to the next and calls the newest `f`, so that what holds it is not made again. */
function useSteady<A extends unknown[], R>(f: (...args: A) => R): (...args: A) => R {
  const newest = useRef(f);
  newest.current = f;
  return useCallback((...args: A) => newest.current(...args), []);
}

/** The same for the edits offered on a box. Null stays null. */
function useSteadyActions(actions: NodeActions | null): NodeActions | null {
  const newest = useRef(actions);
  newest.current = actions;
  const there = !!actions;
  return useMemo(
    () =>
      there
        ? {
            rename: (id, name) => newest.current?.rename(id, name),
            keepId: (id) => newest.current?.keepId(id),
            setArchType: (id, type) => newest.current?.setArchType(id, type),
            duplicate: (id) => newest.current?.duplicate(id),
            remove: (id) => newest.current?.remove(id),
            removeMany: (ids) => newest.current?.removeMany(ids),
            open: (key) => newest.current?.open(key),
          }
        : null,
    [there],
  );
}

/** The copy of a box or a line that is drawn another way (selected, faded, coloured): the same object again for as long as neither changes. */
function variant<T extends object>(made: WeakMap<T, { key: string; value: T }>, base: T, key: string, make: () => T): T {
  const had = made.get(base);
  if (had?.key === key) return had.value;
  const value = make();
  made.set(base, { key, value });
  return value;
}

/** Kinds of box that can be part of a selection of several. */
const MULTI_KINDS = new Set(["person", "softwareSystem", "container", "component"]);

/** The zoom as --zoom on the diagram, for what must keep its size on screen (the keyboard focus ring). Only once it has settled: every box and line inherits it. */
function ZoomVar() {
  const dom = useStore((s) => s.domNode);
  const zoom = useStore((s) => s.transform[2]);
  useEffect(() => {
    const settled = window.setTimeout(() => dom?.style.setProperty("--zoom", String(zoom)), 100);
    return () => window.clearTimeout(settled);
  }, [dom, zoom]);
  return null;
}

/**
 * How much the boxes and lines say at this zoom (detail.ts), as `data-detail` on the canvas: the stylesheet shows and hides, and nothing is drawn again.
 * `whole`: everything, however far out: in a picture, and in System Testing.
 */
function DetailLevel({ whole }: { whole: boolean }) {
  const limits = useLayoutLimits();
  const dom = useStore((s) => s.domNode);
  const last = useRef<Detail>("near");
  const level = useStore((s) => detailAt(s.transform[2], last.current, limits));
  const shown = whole ? "near" : level;
  // Before the browser paints, and before a picture is measured.
  useLayoutEffect(() => {
    last.current = level;
    dom?.closest(".canvas")?.setAttribute("data-detail", shown);
  }, [dom, level, shown]);
  return null;
}

/** Between two dots of the canvas, in its own units. */
const DOT_GAP = 22;
/**
 * The dots of the canvas. On the screen they are of one size and 16 to 32 pixels apart, however far the diagram is zoomed: where they would come closer
 * or go further apart, every second one goes or a new one comes between. Whole pixels between them, else some would be drawn paler than others.
 */
function DotGrid() {
  const zoom = useStore((s) => s.transform[2]);
  const apart = DOT_GAP * zoom;
  return <Background gap={Math.round(apart * 2 ** Math.ceil(Math.log2(16 / apart))) / zoom} size={1.6 / zoom} color="var(--dots)" />;
}

const groupedIds = (d: Diagram) => (d.boundary ? d.nodes.filter((n) => n.inScope).map((n) => n.id) : []);
const BOUNDARY_PAD = 40;

/** Shift, or Ctrl (Cmd on a Mac), is held: a click adds a box to the selection or takes it out. On a Mac Ctrl+click is a right-click, so it is not used there. */
const addsToSelection = (e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => e.shiftKey || (isMac ? e.metaKey : e.ctrlKey);

export function Canvas({
  diagram,
  colourful,
  focusOn,
  relKinds,
  lens,
  usedBy,
  decorate,
  leads,
  onLeads: givenLeads,
  actions: givenActions,
  archTypes,
  renameId,
  onRenameStarted,
  onDropItem,
  onConnectToEmpty,
  flowStep,
  showChanges,
  selection,
  onSelect: givenSelect,
  onDrill: givenDrill,
  onConnect,
  onPositions,
  onLayout: givenLayout,
  onResized: givenResized,
  onOpenFile,
  onContextMenu: givenContextMenu,
  handleRef,
  commentCounts,
  testing,
  onComments: givenComments,
  contracts,
  onContract: givenContract,
  readOnly,
  version,
  lineFilter,
  onShowAllLines,
  hiddenFiles = 0,
  onShowAllFiles,
  onlyHereSteps,
  conditionTexts,
  partial,
  pictureFrame,
  children,
}: Props) {
  // The boxes and lines hold these: the page passes new functions on each of its renders, and a selection is one of them.
  const onSelect = useSteady(givenSelect);
  const onDrill = useSteady(givenDrill);
  const onLayout = useSteady(givenLayout);
  const onResized = useSteady(givenResized);
  const onContextMenu = useSteady(givenContextMenu);
  const onComments = useSteady(givenComments);
  const onContract = useSteady(givenContract);
  const onLeads = useSteady(givenLeads);
  const actions = useSteadyActions(givenActions);
  const rf = useReactFlow();
  const store = useStoreApi();
  const [positions, setPositions] = useState<P>({});
  const [sizeOverride, setSizeOverride] = useState<Record<string, Size>>({});
  const wrapper = useRef<HTMLDivElement>(null);
  const fitView = useCallback((ms: number) => void rf.fitView(fitOptions(wrapper.current, ms, rf.getNodesBounds(rf.getNodes().filter((n) => !n.hidden)))), [rf]);
  const fitFor = useRef<string | null>(null);
  // Selecting several boxes: the current selection (also right after a change, before the next render),
  // whether a selection box is being drawn, and whether an add-to-selection key was down when the pointer went down.
  const selRef = useRef(selection);
  selRef.current = selection;
  const boxing = useRef(false);
  const addDown = useRef(false);
  /** What was selected when each of the last two presses on the canvas began, oldest first: for a double-click, its two presses. */
  const pressedWith = useRef<[Selection, Selection]>([null, null]);
  const multiIds = useMemo(() => (selection?.type === "nodes" ? new Set(selection.ids) : null), [selection]);
  /** Ghosts (boxes of the compared version), stages and files cannot be part of a multi-selection. */
  const multiOk = useCallback(
    (id: string) => {
      const n = diagram.nodes.find((x) => x.id === id);
      return !!n && !n.ghost && MULTI_KINDS.has(n.kind);
    },
    [diagram],
  );
  const commitSelection = useCallback(
    (ids: string[]) => {
      const next = nodeSelection(ids);
      selRef.current = next;
      onSelect(next);
    },
    [onSelect],
  );

  /** The colours of the theme that is on. */
  const colours = useColours();

  const baseSizes = useMemo(() => {
    const m: Record<string, Size> = {};
    for (const n of diagram.nodes) m[n.id] = n.size ?? defaultSize(n.kind);
    return m;
  }, [diagram]);
  const sizeOf = useCallback((id: string): Size => sizeOverride[id] ?? baseSizes[id] ?? { w: NODE_W, h: NODE_H }, [sizeOverride, baseSizes]);
  const direction = diagram.level === "connector" ? "RIGHT" : "DOWN";
  // A diagram that only exists in the compared version, or a model this person cannot change, is shown, not edited.
  const frozen = !!diagram.compare?.removed || readOnly;
  const editable = diagram.level !== "flow" && !frozen;
  const canConnect = !frozen && ["landscape", "context", "container", "component"].includes(diagram.level);
  /** Ghosts (objects of the compared version) are never saved. */
  const ghosts = useMemo(() => new Set([...diagram.nodes.filter((n) => n.ghost).map((n) => n.id)]), [diagram]);
  const savable = useCallback((p: P): P => (frozen ? {} : Object.fromEntries(Object.entries(p).filter(([id]) => !ghosts.has(id)))), [frozen, ghosts]);

  useEffect(() => setSizeOverride({}), [diagram]);
  /** Line layouts saved a moment ago (hand-set corners carried along with moved boxes), shown until the diagram reloads with them. */
  const [edgeOverride, setEdgeOverride] = useState<Record<string, EdgeLayout>>({});
  useEffect(() => setEdgeOverride({}), [diagram]);
  const diagramEdges = useMemo(
    () => (Object.keys(edgeOverride).length ? diagram.edges.map((e) => (edgeOverride[e.id] ? { ...e, layout: edgeOverride[e.id] } : e)) : diagram.edges),
    [diagram, edgeOverride],
  );
  /**
   * Lines with corners set by hand (`EdgeLayout.points`) whose boxes moved: `map` gives their new corners (null: unchanged).
   * Saved as a detail of the move (`auto`), so the move and the corners are one undo step.
   */
  const carryPoints = useCallback(
    (map: (e: Diagram["edges"][number], pts: Pt[]) => Pt[] | null) => {
      if (frozen) return;
      const patch: Record<string, EdgeLayout> = {};
      for (const e of diagramEdges) {
        const pts = layoutPoints(e.layout);
        if (!pts || e.ghost) continue;
        const next = map(e, pts);
        if (!next) continue;
        const layout = { ...e.layout };
        if (next.length) layout.points = next;
        else delete layout.points;
        if (JSON.stringify(layout) !== JSON.stringify(e.layout)) patch[e.id] = layout;
      }
      if (!Object.keys(patch).length) return;
      setEdgeOverride((o) => ({ ...o, ...patch }));
      onLayout({ edges: patch }, true);
    },
    [diagramEdges, frozen, onLayout],
  );
  /** Box positions before a drag, to tell how far each dragged box went. */
  const dragFrom = useRef<P>({});

  // Resolve positions: saved ones, otherwise lay out and save.
  useEffect(() => {
    let cancelled = false;
    const saved: P = {};
    const missing: string[] = [];
    for (const n of diagram.nodes) {
      if (n.position) saved[n.id] = n.position;
      else missing.push(n.id);
    }
    if (missing.length === 0) {
      setPositions(saved);
      return;
    }
    (async () => {
      const place = () => placeMissing({ ...saved }, baseSizes, missing, diagram.edges);
      let add: P | undefined;
      try {
        add =
          Object.keys(saved).length === 0
            ? await autoLayout(
                diagram.nodes.map((n) => ({ id: n.id, size: baseSizes[n.id] })),
                diagram.edges,
                groupedIds(diagram),
                direction,
              )
            : place();
      } catch (e) {
        if (!cancelled) notify.error(`Could not lay out the diagram: ${errorMessage(e)}`);
      }
      if (cancelled) return;
      if (!add) {
        // Layout failed: still show every box, placed one by one; nothing is saved.
        setPositions({ ...saved, ...place() });
        return;
      }
      setPositions({ ...saved, ...add });
      const keep = savable(add);
      if (Object.keys(keep).length) onPositions(keep, true);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagram]);

  // Until the person moves or zooms the view themselves, a change of the canvas size (a side panel opened or
  // resized, a strip shown above the canvas, the window resized) fits the diagram into the new free area again.
  const touched = useRef(false);
  useEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    let last = `${el.clientWidth}x${el.clientHeight}`;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      const now = `${el.clientWidth}x${el.clientHeight}`;
      if (now === last) return;
      last = now;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!touched.current && fitFor.current === diagram.key) fitView(0);
      });
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [fitView, diagram.key]);

  // Fit the view once per diagram, after positions exist.
  useEffect(() => {
    if (fitFor.current !== diagram.key && Object.keys(positions).length >= diagram.nodes.length) {
      fitFor.current = diagram.key;
      requestAnimationFrame(() => fitView(0));
    }
  }, [positions, diagram, fitView]);

  // Choosing a lens can open or close the dock with its colours: fit into what is free now, unless the person moved the view.
  const fitLens = useRef(lens.id);
  useEffect(() => {
    if (fitLens.current === lens.id) return;
    fitLens.current = lens.id;
    if (!touched.current && fitFor.current === diagram.key) requestAnimationFrame(() => fitView(200));
  }, [lens.id, diagram.key, fitView]);

  // A box that a person just added is named on the canvas: bring it into view when it is not (a free spot can be beside the view).
  const broughtIn = useRef<string | null>(null);
  useEffect(() => {
    if (!renameId) broughtIn.current = null;
    const at = renameId ? positions[renameId] : undefined;
    const el = wrapper.current;
    // Once: a box that a filter hides is never named, and the view must not go after it while others are dragged.
    if (!renameId || !at || !el || broughtIn.current === renameId) return;
    broughtIn.current = renameId;
    const next = viewToShow(rf.getViewport(), { ...at, ...sizeOf(renameId) }, { w: el.clientWidth, h: el.clientHeight }, canvasInsets(el.closest<HTMLElement>(".canvas-wrap") ?? el));
    if (next) void rf.setViewport(next, { duration: motion(200) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a box is named and has its place, not when a size changes
  }, [renameId, positions, rf]);

  const flow = diagram.flow;
  const step = flow && flowStep !== null ? flow.steps[flowStep] : null;
  const stepRel = step ? flow!.steps[flowStep!].relationshipId : null;
  const activeNodes = useMemo(() => {
    if (!step) return new Set<string>();
    const e = diagram.edges.find((x) => x.id === step.relationshipId);
    return new Set(e ? [e.source, e.target] : []);
  }, [step, diagram.edges]);

  const onResize = useCallback((id: string, r: Rect4, from: Rect4) => {
    setSizeOverride((s) => ({ ...s, [id]: { w: Math.round(r.width), h: Math.round(r.height) } }));
    if (r.x !== from.x || r.y !== from.y) setPositions((p) => ({ ...p, [id]: { x: Math.round(r.x), y: Math.round(r.y) } }));
  }, []);
  const onResizeEnd = useCallback(
    (id: string, r: Rect4, from: Rect4) => {
      const moved = r.x !== from.x || r.y !== from.y;
      if (!moved && r.width === from.width && r.height === from.height) return; // a click on the edge: nothing to save
      onResized(id, { w: Math.round(r.width), h: Math.round(r.height) }, moved ? { x: Math.round(r.x), y: Math.round(r.y) } : null);
    },
    [onResized],
  );

  /** A box whose name is being typed on the canvas: the focus of the selection waits. */
  const [naming, setNaming] = useState<string | null>(null);
  const onNaming = useCallback((id: string, on: boolean) => setNaming((cur) => (on ? id : cur === id ? null : cur)), []);
  /** A box is being dragged: the focus waits for this too. */
  const [boxDragged, setBoxDragged] = useState(false);

  const nodes: Node[] = useMemo(() => {
    const out: Node[] = [];
    const inScope = diagram.nodes.filter((n) => n.inScope && positions[n.id]);
    if (diagram.boundary && inScope.length > 0) {
      const x = Math.min(...inScope.map((n) => positions[n.id].x)) - BOUNDARY_PAD;
      const y = Math.min(...inScope.map((n) => positions[n.id].y)) - BOUNDARY_PAD - 20;
      const width = Math.max(...inScope.map((n) => positions[n.id].x + sizeOf(n.id).w)) + BOUNDARY_PAD - x;
      const height = Math.max(...inScope.map((n) => positions[n.id].y + sizeOf(n.id).h)) + BOUNDARY_PAD - y;
      out.push({
        id: `boundary:${diagram.boundary.id}`,
        type: "boundary",
        position: { x, y },
        data: { name: diagram.boundary.name, kind: diagram.boundary.kind, description: diagram.nodes.find((n) => n.id === diagram.boundary!.id)?.description ?? "", width, height },
        width,
        height,
        measured: { width, height },
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: false,
        style: { pointerEvents: "none" },
        zIndex: -1,
      });
    }
    const stageNodes = diagram.nodes.filter((n) => n.kind === "stage").map((n) => n.id);
    for (const n of diagram.nodes) {
      const p = positions[n.id];
      if (!p) continue;
      const dec = decorate(n);
      if (!boxDrawn(dec)) continue;
      const sz = sizeOf(n.id);
      const stageAt = n.kind === "stage" && diagram.connector ? stageNodes.indexOf(n.id) : -1;
      const data: C4NodeData = {
        el: n,
        colourful,
        accent: colourful && stageAt >= 0 ? stageAccent(diagram.connector!.relationshipId, stageAt, stageNodes.length, colours) : null,
        w: sz.w,
        h: sz.h,
        overlay: dec.overlay,
        showTechnology: lens.showTechnology,
        usedBy: usedBy && n.kind !== "stage" && n.kind !== "file" && isSharedResource(usedBy, n.id) ? usedBy.get(n.id)!.length : 0,
        showDescriptions: lens.showDescriptions,
        sections: lens.visibleSections,
        multi: !!multiIds,
        flowActive: activeNodes.has(n.id),
        dimmed: (!!step && !activeNodes.has(n.id)) || dec.outOfFocus,
        focused: dec.focused,
        costLabel: dec.costLabel,
        status: dec.status ?? null,
        comments: n.ghost ? null : (commentCounts.element[n.id] ?? null),
        testing: testing?.nodes[n.id] ?? null,
        contract: n.ghost ? null : (contracts?.nodes.get(n.id) ?? null),
        hiddenLinks: !n.ghost && !!partial?.elements.includes(n.id),
        partial: !!partial,
        menu: !!leads,
        more: !!leads && leadsElsewhere(leads(n)),
        onLeads,
        onComments: (id) => onComments({ type: "element", id }),
        actions,
        archTypes,
        renameNow: renameId === n.id,
        onRenameStarted,
        onNaming,
        editable: editable && !n.ghost,
        onResize,
        onResizeEnd,
      };
      out.push({
        id: n.id,
        type: "c4",
        position: p,
        data,
        ariaLabel: n.name,
        width: sz.w,
        height: sz.h,
        selected: false, // set below, with the focus: selecting does not make the boxes again
        connectable: canConnect && !n.ghost,
        draggable: editable && !n.ghost,
        measured: { width: sz.w, height: sz.h },
      });
    }
    return out;
  }, [
    diagram,
    colourful,
    colours,
    positions,
    decorate,
    leads,
    onLeads,
    actions,
    archTypes,
    renameId,
    onRenameStarted,
    onNaming,
    lens,
    usedBy,
    activeNodes,
    step,
    multiIds,
    sizeOf,
    editable,
    canConnect,
    onResize,
    onResizeEnd,
    commentCounts,
    partial,
    testing,
    onComments,
    contracts,
  ]);

  const openEdge = useCallback(
    (id: string) => {
      const e = diagram.edges.find((x) => x.id === id);
      if (!e) return;
      if (e.detailKey) onDrill(e.detailKey);
      else if (e.drillTargets.length === 1) onDrill(e.drillTargets[0].key);
      else onSelect({ type: "edge", id });
    },
    [diagram.edges, onDrill, onSelect],
  );

  /** The routes and label rectangles of the lines as drawn now (filled by `edges`); spread() counts what lies in each gap. */
  const lineGeometry = useRef<{ routes: Pt[][]; labels: Rect[] }>({ routes: [], labels: [] });
  /** Boxes being dragged now (null: none), and a counter that changes when a drag ends so the moved boxes' lines are planned once more. */
  const dragging = useRef<Set<string> | null>(null);
  const [dragEpoch, setDragEpoch] = useState(0);
  /** The last complete planning of the lines (see lineLayout.ts), the version it was for, and the edges built from it. */
  const lineCache = useRef<{ deps: unknown[]; version: string; prev: LinePrevious; edges: Map<string, Edge> } | null>(null);
  /** Set by the layout actions a person asks for (Auto-layout, Make room, Spread out): the next planning covers every line. */
  const replanAll = useRef(false);
  const planFilter = useRef(lineFilter);
  const planTech = useRef(diagram.lineTechnology);
  const planContracts = useRef("");

  // A box that had the keyboard and is gone (deleted, or renamed to a new ID) takes the focus with it: the canvas takes
  // it, or the box that is selected now.
  const focusedBox = useRef<string | null>(null);
  useEffect(() => {
    const id = focusedBox.current;
    if (!id || nodes.some((n) => n.id === id)) return;
    focusedBox.current = null;
    // Later: the library takes the box off the page after this.
    window.setTimeout(() => {
      if (document.activeElement !== document.body || document.querySelector(".page")) return; // a page over the diagram has the keyboard
      const next = wrapper.current?.querySelector<HTMLElement>(".react-flow__node:has(.c4-node.selected)") ?? wrapper.current;
      next?.focus({ preventScroll: true });
    }, 100);
  }, [nodes]);

  /** How many lines the line filter leaves out (lines between boxes that are shown). */
  const hiddenByFilter = useMemo(() => {
    if (lineFilter === "all") return 0;
    return linesDrawn(diagramEdges, new Set(nodes.map((n) => n.id)), lineFilter).filtered;
  }, [nodes, diagramEdges, lineFilter]);

  const edges: Edge[] = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const e of diagramEdges) {
      const k = [e.source, e.target].sort().join("|");
      groups.set(k, [...(groups.get(k) ?? []), e.id]);
    }
    const pastSteps = stepsPlayed(flow, flowStep);
    const shown = new Set(nodes.map((n) => n.id));
    const unfocused = new Set(diagram.nodes.filter((n) => decorate(n).outOfFocus).map((n) => n.id));
    // A change of the line filter plans every line again: the lines that stay take the room the hidden ones leave.
    if (planFilter.current !== lineFilter) {
      planFilter.current = lineFilter;
      replanAll.current = true;
    }
    // The same when the diagram's "Technology on lines" setting changes: every label changes size.
    if (planTech.current !== diagram.lineTechnology) {
      planTech.current = diagram.lineTechnology;
      replanAll.current = true;
    }
    // And when a contract badge comes or goes: the label gets another size.
    const badged = [...(contracts?.edges.keys() ?? [])].sort().join(" ");
    if (planContracts.current !== badged) {
      planContracts.current = badged;
      replanAll.current = true;
    }
    // Technology on lines is a setting of the diagram (CAN-06): off, the labels have no technology, in size or in drawing.
    const lineTech = (e: { technologies: string[] }) => (diagram.lineTechnology === false ? [] : e.technologies);
    const visible = linesDrawn(diagramEdges, shown, lineFilter).lines;
    // Right-angle lines are planned together so lines that meet one side of a box get separate slots. The boxes are
    // the same rectangles React Flow measures for the nodes (position and the size set on them above).
    const boxes: Record<string, Box> = {};
    for (const n of nodes) if (!n.id.startsWith("boundary:")) boxes[n.id] = { x: n.position.x, y: n.position.y, w: n.width ?? NODE_W, h: n.height ?? NODE_H };
    const routed: LineInput[] = visible
      .filter((e) => {
        const r = e.layout.routing ?? diagram.lineShape ?? "rounded";
        return r === "orthogonal" || r === "rounded";
      })
      .map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceAnchor: e.layout.sourceAnchor,
        targetAnchor: e.layout.targetAnchor,
        control: e.layout.control,
        fixedT: e.layout.labelT,
        points: layoutPoints(e.layout),
      }));
    const commentsOf = (e: (typeof visible)[number]) => {
      const t = edgeCommentTarget(e);
      return t ? (commentCounts.relationship[t.id] ?? null) : null;
    };
    const labelOf = (e: (typeof visible)[number]) => {
      if (stepRel === e.id && step) return `${flowStep! + 1}. ${step.description || e.description}${step.response ? " (response)" : ""}`;
      return e.steps?.length ? `${e.steps.join(", ")}. ${e.description}` : e.description;
    };
    const labelSizeOf = (e: (typeof visible)[number]) => {
      const c = commentsOf(e);
      const badges = [
        ...(testing?.edges[e.id] ? edgeBadgeTexts(testing.edges[e.id]) : []),
        // The icon takes the room of two characters.
        contracts?.edges.has(e.id) && "Contract changed  ",
        e.kind && e.kind.replace(/-/g, " "),
        e.stageCount > 0 && `${e.stageCount} stages`,
        e.sensitivityLevel && `Sensitive: ${e.sensitivityLevel}`,
        e.hasNotes && "Notes",
        c && c.open > 0 && `${c.open}`,
      ].filter((b): b is string => !!b);
      return estimateLabelSize({ text: labelOf(e), technologies: lineTech(e), badges, chip: conditionChipText(e.conditions), fontSize: e.style.fontSize ? e.style.fontSize - 2 : undefined });
    };
    const byId = new Map(visible.map((e) => [e.id, e]));
    const offsetOf = (e: (typeof visible)[number]) => {
      const g = groups.get([e.source, e.target].sort().join("|"))!;
      return g.length > 1 && !e.layout.control ? (g.indexOf(e.id) - (g.length - 1) / 2) * 60 : 0;
    };
    // Every line is planned together only when the diagram (or another version of the model) opens, and after a layout
    // action a person asked for (Auto-layout, Make room, Spread out). After a change by hand (a box moved, a line added
    // or removed) only the lines it touches are planned again, and every other line stays exactly as it was (updateLines).
    // While boxes are dragged, only the lines at the dragged boxes are routed again (see lineLayout.ts), and the edge
    // objects of the lines that did not change are reused as they are.
    const edgeDeps = [
      diagram,
      colourful,
      relKinds,
      diagramEdges,
      decorate,
      flow,
      flowStep,
      step,
      stepRel,
      editable,
      onLayout,
      onSelect,
      openEdge,
      showChanges,
      onContextMenu,
      commentCounts,
      dragEpoch,
      testing,
      lineFilter,
      conditionTexts,
      onlyHereSteps,
      contracts,
    ];
    const cached = lineCache.current?.version === version ? lineCache.current : null;
    const sizeOfLabel = (id: string) => labelSizeOf(byId.get(id)!);
    const reuse =
      dragging.current && cached && cached.deps.length === edgeDeps.length && cached.deps.every((d, i) => d === edgeDeps[i]) && reusable(cached.prev, boxes, routed, dragging.current) ? cached : null;
    const base = cached && !replanAll.current ? cached.prev : null;
    // While both boxes of a line with corners set by hand are dragged together, the corners go along (saved on release).
    const layout = reuse
      ? layoutLines(boxes, routed, sizeOfLabel, { prev: reuse.prev, dragged: dragging.current!, from: dragFrom.current })
      : base
        ? updateLines(base, boxes, dragging.current ? carryLines(routed, dragFrom.current, boxes, dragging.current) : routed, sizeOfLabel)
        : layoutLines(boxes, routed, sizeOfLabel);
    if (!layout.partial) replanAll.current = false;
    const { ports, routes, labelTs } = layout;
    const obstacles = Object.values(boxes);
    if (!layout.partial) {
      // What spread() counts lying in a gap: every line's polyline and label, whatever its shape.
      const routes2: Pt[][] = layout.items.map((it) => it.pts);
      const labels: Rect[] = layout.items.flatMap((it) => {
        const t = labelTs[it.id];
        if (t === undefined) return [];
        const c = pointAlong(it.pts, t).p;
        return [{ x: c.x - it.size.w / 2, y: c.y - it.size.h / 2, w: it.size.w, h: it.size.h }];
      });
      for (const e of visible) {
        if (ports[e.id]) continue;
        const sb = boxes[e.source];
        const tb = boxes[e.target];
        if (!sb || !tb) continue;
        const routing = e.layout.routing ?? diagram.lineShape ?? "rounded";
        if (routing === "orthogonal" || routing === "rounded") continue; // a line the planner left out (a box to itself)
        const pts = lineShape(sb, tb, e.layout, routing, e.source < e.target ? 1 : -1, offsetOf(e)).pts;
        routes2.push(pts);
        const size = labelSizeOf(e);
        const c = pointAlong(pts, Math.min(0.95, Math.max(0.05, e.layout.labelT ?? 0.5))).p;
        labels.push({ x: c.x - size.w / 2, y: c.y - size.h / 2, w: size.w, h: size.h });
      }
      lineGeometry.current = { routes: routes2, labels };
    }
    const names = new Map(diagram.nodes.map((n) => [n.id, n.name]));
    const ends = (e: (typeof visible)[number]) => [e.source, e.target].map((id) => names.get(id) ?? id).join(" to ");
    /** A line as it is drawn. A call paused on it looks like the current flow step (and a paused reply runs backwards); a line a trace passed is drawn like a step already played. */
    const lineAs = (e: (typeof visible)[number], mark: EdgeMark | null): Edge => {
      const offset = offsetOf(e);
      const current = stepRel === e.id || !!mark?.paused;
      const label = labelOf(e);
      const auto = colourful ? autoLine(e, diagram, colours, relKinds) : null;
      const color = current ? colours.flowCurrent : edgeColor({ ...e, auto }, colours);
      const head = e.style.arrowHead ?? "filled";
      const arrow: Edge["markerEnd"] = (CUSTOM_HEADS as readonly string[]).includes(head)
        ? `dp-head-${head}`
        : { type: head === "open" ? MarkerType.Arrow : MarkerType.ArrowClosed, color, width: 18, height: 18 };
      const reverse = (stepRel === e.id && step?.response) || mark?.paused === "response";
      const mode = e.style.arrow ?? "end";
      const data: C4EdgeData = {
        label,
        technologies: lineTech(e),
        kind: e.kind,
        derived: e.derived,
        offset,
        ports: ports[e.id],
        route: routes[e.id],
        obstacles,
        labelT: labelTs[e.id],
        highlight: current ? "current" : pastSteps.has(e.id) || mark?.watched ? "past" : null,
        testing: mark,
        contract: e.ghost ? null : (contracts?.edges.get(e.id)?.kind ?? null),
        contractEnds: contracts?.edges.has(e.id) ? ends(e) : "",
        onContract,
        response: !!reverse,
        dimmed: (!!step && !current && !pastSteps.has(e.id)) || unfocused.has(e.source) || unfocused.has(e.target),
        testId: e.id,
        style: e.style,
        layout: e.layout,
        defaultRouting: diagram.lineShape,
        sensitivityLevel: e.sensitivityLevel,
        hasNotes: e.hasNotes,
        stageCount: e.stageCount,
        variantOnly: !!onlyHereSteps && !!e.steps?.some((n) => onlyHereSteps.includes(n)),
        steps: e.steps?.length ? e.steps.join(", ") : undefined,
        chip: conditionChipText(e.conditions),
        chipTitle: e.conditions.chips.length ? [...new Set(e.relationshipIds.map((id) => conditionTexts[id]).filter(Boolean))].join("; ") : undefined,
        comments: commentsOf(e),
        hasDetail: !!e.detailKey || e.drillTargets.length === 1,
        editable: editable && !flow && !e.ghost,
        ghost: !!e.ghost,
        changeColor: showChanges ? changeColour(e.change ?? undefined, colours) : null,
        auto,
        onGeom: (id, layout) => onLayout({ edges: { [id]: layout } }),
        onSelect: (id) => onSelect({ type: "edge", id }),
        onOpen: openEdge,
        doubleClickBeganSelected: (id) => {
          const first = pressedWith.current[0];
          return first?.type === "edge" && first.id === id;
        },
        onContextMenu: (id, client) => onContextMenu({ type: "edge", id }, client),
      };
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: "c4",
        data,
        ariaLabel: `Line from ${ends(e)}${label ? `: ${label}` : ""}`,
        markerEnd: reverse ? undefined : mode === "end" || mode === "both" ? arrow : undefined,
        markerStart: reverse || mode === "start" || mode === "both" ? arrow : undefined,
        selected: false, // set below, as for a box
      };
    };
    const built = visible.map((e): Edge => {
      if (reuse) {
        const old = reuse.edges.get(e.id);
        const routedBefore = reuse.prev.layout.routes[e.id];
        if (old && (routedBefore ? routes[e.id] === routedBefore : !routes[e.id])) return old;
      }
      const mark = testing?.edges[e.id] ?? null;
      const line = lineAs(e, mark);
      return mark ? { ...line, data: { ...line.data, untested: lineAs(e, null) } } : line;
    });
    if (!layout.partial) lineCache.current = { deps: edgeDeps, version, prev: { boxes, lines: routed, layout }, edges: new Map(built.map((e) => [e.id, e])) };
    return built;
  }, [
    diagram,
    colourful,
    colours,
    relKinds,
    diagramEdges,
    nodes,
    decorate,
    flow,
    flowStep,
    step,
    stepRel,
    editable,
    onLayout,
    onSelect,
    openEdge,
    showChanges,
    onContextMenu,
    commentCounts,
    dragEpoch,
    version,
    testing,
    lineFilter,
    conditionTexts,
    onlyHereSteps,
    contracts,
    onContract,
  ]);

  // What the selection changes is put on the finished boxes and lines, in one last step: no line is planned again, and a box or a line that
  // looks as before stays the same object, so it is not drawn again.
  /** An overlay's Focus filter fades boxes already: two kinds of fading at once would say nothing. */
  const filtering = useMemo(() => diagram.nodes.some((n) => decorate(n).outOfFocus), [diagram, decorate]);
  const noFocus = !focusOn || flowStep !== null || !!testing || filtering || boxDragged || naming !== null || renameId !== null;
  const focus = useMemo(() => {
    if (noFocus || selection?.type !== "node") return null;
    const drawn = edges.map((e) => ({ id: e.id, source: e.source, target: e.target, backwards: (e.data as C4EdgeData).style.arrow === "start" }));
    return selectionFocus(drawn, new Set(nodes.filter((n) => n.type === "c4").map((n) => n.id)), selection);
  }, [noFocus, selection, nodes, edges]);
  const selectedBox = selection?.type === "node" ? selection.id : null;
  /** Where the lights on the lines of the selected box are drawn (`EdgeLight`). */
  const [lights, setLights] = useState<SVGSVGElement | null>(null);
  /** The line that has the keyboard: far out its label is shown while it does. */
  const [keyedLine, setKeyedLine] = useState<string | null>(null);
  const madeNodes = useRef(new WeakMap<Node, { key: string; value: Node }>());
  const madeEdges = useRef(new WeakMap<Edge, { key: string; value: Edge }>());
  const shownNodes = useMemo(
    () =>
      nodes.map((n) => {
        if (n.type !== "c4") return n;
        const selected = selectedBox === n.id || !!multiIds?.has(n.id);
        const of = focus && (focus.near.has(n.id) ? "near" : "faded");
        if (!selected && !of) return n;
        return variant(madeNodes.current, n, `${selected} ${of}`, () => ({ ...n, selected, data: of ? { ...n.data, focus: of } : n.data }));
      }),
    [nodes, selectedBox, multiIds, focus],
  );
  const shownEdges = useMemo(
    () =>
      edges.map((e) => {
        const selected = selection?.type === "edge" && selection.id === e.id;
        const of = focus?.lines.get(e.id) ?? null;
        const keyed = keyedLine === e.id;
        if (!selected && !of && !keyed) return e;
        const lit = of !== null && of !== "faded";
        return variant(madeEdges.current, e, `${selected} ${of} ${keyed}`, () => {
          if (!of) return { ...e, selected, data: keyed ? { ...e.data, keyed } : e.data };
          const data: C4EdgeData = { ...(e.data as C4EdgeData), focus: of, keyed };
          if (!lit) return { ...e, selected, data };
          return { ...e, selected, data, ariaLabel: `${FOCUS_WORDS[of]}${e.ariaLabel}` };
        });
      }),
    [edges, selection, focus, keyedLine],
  );

  /** A picture is being taken: for that moment the boxes and lines are drawn as the picture shows them (asPicture.ts). `nodes`, `edges` and the planning behind them stay as they are, so afterwards everything is back. */
  const [capturing, setCapturing] = useState(false);
  const pictured = useMemo(() => (capturing ? { nodes: pictureNodes(shownNodes), ...pictureLines(shownEdges, colours) } : null), [capturing, shownNodes, shownEdges, colours]);
  /** What is drawn now, for a picture that waited until it was. */
  const drawnNow = useRef({ diagram, version, nodes, pictured, pictureFrame, colours });
  drawnNow.current = { diagram, version, nodes, pictured, pictureFrame, colours };
  /** The last picture asked for: the next one waits for it. */
  const lastPicture = useRef<Promise<void>>(Promise.resolve());

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      // Selecting is ours (see `selection`). Two cases take what React Flow reports: the box being drawn with
      // Shift+drag, and a plain press on a box while several are selected (so the press does not drag them along).
      const picks = changes.filter((c): c is NodeSelectionChange => c.type === "select");
      if (picks.length && (boxing.current || (selRef.current?.type === "nodes" && !addDown.current))) {
        const ids = new Set(selectedNodeIds(selRef.current).filter(multiOk));
        for (const c of picks) {
          if (c.selected && multiOk(c.id)) ids.add(c.id);
          else if (!c.selected) ids.delete(c.id);
        }
        commitSelection([...ids]);
      }
      const moves = changes.filter((c) => c.type === "position" && !c.id.startsWith("boundary:"));
      if (!moves.length) return;
      setPositions((prev) => {
        const asNodes = Object.entries(prev).map(([id, position]) => ({ id, position, data: {} }) as Node);
        const next = applyNodeChanges(moves, asNodes);
        return Object.fromEntries(next.map((n) => [n.id, n.position]));
      });
    },
    [multiOk, commitSelection],
  );

  const rects = useCallback(
    (except?: string): Rect[] =>
      Object.entries(positions)
        .filter(([id]) => id !== except)
        .map(([id, p]) => ({ x: p.x, y: p.y, w: sizeOf(id).w, h: sizeOf(id).h })),
    [positions, sizeOf],
  );

  useImperativeHandle(
    handleRef,
    () => ({
      freeSpot(size = { w: NODE_W, h: NODE_H }) {
        const r = wrapper.current?.getBoundingClientRect();
        const c = r ? rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { x: 0, y: 0 };
        return findFreeSpot({ x: c.x - size.w / 2, y: c.y - size.h / 2 }, size, rects());
      },
      spotAt(center, size) {
        return findFreeSpot({ x: Math.round(center.x - size.w / 2), y: Math.round(center.y - size.h / 2) }, size, rects());
      },
      async relayout() {
        const pos = await run(() =>
          autoLayout(
            diagram.nodes.map((n) => ({ id: n.id, size: sizeOf(n.id) })),
            diagram.edges,
            groupedIds(diagram),
            direction,
          ),
        );
        if (!pos) return; // the error is shown; the boxes stay where they are
        replanAll.current = true; // asked for: every line is planned again with the new places
        setPositions(pos);
        const keep = savable(pos);
        if (Object.keys(keep).length) {
          onPositions(keep);
          // Corners set by hand do not fit a new arrangement: those lines go back to automatic.
          carryPoints(() => []);
        }
        requestAnimationFrame(() => fitView(300));
      },
      nudge(ids, dx, dy) {
        if (!editable) return;
        const moved: P = {};
        for (const id of ids) {
          const n = nodes.find((x) => x.id === id);
          if (n && !ghosts.has(id)) moved[id] = { x: Math.round(n.position.x + dx), y: Math.round(n.position.y + dy) };
        }
        const [first] = Object.values(moved);
        if (!first) return;
        setPositions((prev) => ({ ...prev, ...moved }));
        onPositions(moved);
        // What the canvas library says after a step of its own, which it no longer makes (see useShortcuts).
        const direction = dx < 0 ? "left" : dx > 0 ? "right" : dy < 0 ? "up" : "down";
        store.setState({ ariaLiveMessage: store.getState().ariaLabelConfig["node.a11yDescription.ariaLiveMessage"]({ direction, ...first }) });
        const by = { x: Math.round(dx), y: Math.round(dy) };
        carryPoints((e, pts) => (moved[e.source] && moved[e.target] ? pts.map((p) => ({ x: p.x + by.x, y: p.y + by.y })) : null));
      },
      async spread(mode) {
        if (!editable) return;
        // Every placed box takes part, also those a lens or filter hides (their lines are not drawn, but the boxes are
        // still there and would be run over). Boxes that cannot be saved (the compared version's ghosts) stay where they are.
        const boxes = diagram.nodes.filter((n) => positions[n.id]).map((n) => ({ id: n.id, x: positions[n.id]!.x, y: positions[n.id]!.y, w: sizeOf(n.id).w, h: sizeOf(n.id).h }));
        const placed = new Set(boxes.map((b) => b.id));
        const input = { boxes, grouped: groupedIds(diagram).filter((id) => placed.has(id)), routes: lineGeometry.current.routes, labels: lineGeometry.current.labels };
        const picked = selectedNodeIds(selRef.current).filter((id) => placed.has(id) && !ghosts.has(id));
        const scoped = picked.length >= 2;
        const fixed = [...ghosts].filter((id) => placed.has(id));
        if (mode === "room" && crowdedPairs(scoped ? selectionInput(input, picked) : input, { fixed }) === 0) {
          notify.info("Nothing is too close.");
          return;
        }
        const opts = { fixed, ...(mode === "out" ? { factor: 1.2 } : {}) };
        const next = scoped ? spreadSelected(input, picked, opts) : spreadLayout(input, opts);
        const moved: P = {};
        for (const b of boxes) {
          const q = next[b.id];
          if (q && (q.x !== b.x || q.y !== b.y)) moved[b.id] = q;
        }
        if (!Object.keys(moved).length) {
          notify.info("Nothing is too close.");
          return;
        }
        // Asked for on the whole diagram: every line is planned again. On a selection only the lines of the moved boxes are.
        if (!scoped) replanAll.current = true;
        setPositions((prev) => ({ ...prev, ...moved }));
        const keep = savable(moved);
        if (Object.keys(keep).length) {
          onPositions(keep);
          // Corners set by hand move with the boxes: as their two boxes did when those moved together, else with the stretch around them.
          carryPoints((e, pts) => {
            const [a, b] = [boxes.find((x) => x.id === e.source), boxes.find((x) => x.id === e.target)];
            if (!a || !b) return null;
            const da = { x: (keep[a.id]?.x ?? a.x) - a.x, y: (keep[a.id]?.y ?? a.y) - a.y };
            const db = { x: (keep[b.id]?.x ?? b.x) - b.x, y: (keep[b.id]?.y ?? b.y) - b.y };
            if (da.x === db.x && da.y === db.y) return da.x || da.y ? pts.map((p) => ({ x: p.x + da.x, y: p.y + da.y })) : null;
            return movePoints(boxes, keep, pts, [e.source, e.target]);
          });
        }
        requestAnimationFrame(() => fitView(300));
      },
      fit() {
        fitView(200);
      },
      zoom(dir) {
        touched.current = true;
        if (dir > 0) rf.zoomIn({ duration: motion(150) });
        else rf.zoomOut({ duration: motion(150) });
      },
      menuSpot(selection) {
        const box = wrapper.current?.getBoundingClientRect();
        if (!box) return null;
        const inside = (r: DOMRect): Pt => ({
          x: Math.min(Math.max(r.left + r.width / 2, box.left + 8), box.right - 8),
          y: Math.min(Math.max(r.top + r.height / 2, box.top + 8), box.bottom - 8),
        });
        const find = (cls: string, id: string) => [...(wrapper.current?.querySelectorAll<HTMLElement | SVGElement>(`.${cls}`) ?? [])].find((e) => e.getAttribute("data-id") === id);
        if (selection?.type === "node" || selection?.type === "nodes") {
          const id = selection.type === "node" ? selection.id : selection.ids[0];
          const el = id ? find("react-flow__node", id) : undefined;
          if (id && el) return { target: { type: "node", id }, client: inside(el.getBoundingClientRect()) };
        } else if (selection?.type === "edge") {
          const el = find("react-flow__edge", selection.id);
          if (el) return { target: { type: "edge", id: selection.id }, client: inside(el.getBoundingClientRect()) };
        }
        const client = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        return { target: { type: "pane", at: rf.screenToFlowPosition(client) }, client };
      },
      exportImage(format) {
        // It stays until it is dismissed, or until the next download, whose result it is not.
        const tell = (message: string) => {
          toldOfPicture = message;
          notify.report(message);
        };
        const take = async () => {
          if (toldOfPicture) notify.clearReport(toldOfPicture);
          if (!nodes.length) return tell("There is nothing to download: the diagram shows no boxes.");
          let picture;
          await Promise.all([pictureFont(drawnNow.current.pictureFrame()), logosSettled()]);
          flushSync(() => setCapturing(true));
          try {
            await painted();
            const viewport = wrapper.current?.querySelector<HTMLElement>(".react-flow__viewport");
            const now = drawnNow.current;
            // Another diagram or version came in between: not the picture that was asked for. Another diagram has a canvas of its own, and this one is gone then.
            if (!viewport || !now.pictured || now.diagram.key !== diagram.key || now.version !== version)
              return tell("No picture was made: another diagram or version was opened before it was ready. Download it again.");
            const frame = now.pictureFrame();
            const boxes = now.nodes.map((n) => ({ ...n.position, w: n.width ?? NODE_W, h: n.height ?? NODE_H }));
            const { routes, labels } = lineGeometry.current;
            picture = await takePicture({
              viewport,
              bounds: joinBounds([...boxes, ...labels], routes),
              heading: frame?.heading ?? null,
              rows: frame?.rows ?? [],
              heads: now.pictured.heads,
              fallbackTitle: now.diagram.title,
              colours: now.colours,
              keep: inPicture,
            });
          } finally {
            setCapturing(false);
          }
          const file = await pictureFile(picture, format);
          if (!file) return notify.error("This browser could not draw the diagram as a PNG: it is too large. Download it as SVG instead.");
          saveBlob(file.blob, `${diagram.key}.${format}`);
          if (format === "png" && file.ratio < 2) tell("The diagram is too large for a PNG in full sharpness, so this one is less sharp. An SVG is sharp at any size.");
        };
        const said = (e: unknown) => {
          throw new Error(`The picture could not be made: ${errorMessage(e)}`);
        };
        const taken = lastPicture.current.then(() => run(() => take().catch(said))).then(() => undefined);
        lastPicture.current = taken;
        return taken;
      },
    }),
    [rf, fitView, store, diagram, version, nodes, positions, onPositions, rects, sizeOf, direction, editable, ghosts, savable, carryPoints],
  );

  return (
    <div
      className="canvas"
      ref={wrapper}
      tabIndex={-1}
      onFocusCapture={(e) => {
        focusedBox.current = e.target.closest(".react-flow__node")?.getAttribute("data-id") ?? null;
        setKeyedLine(e.target.matches(".react-flow__edge:focus-visible") ? e.target.getAttribute("data-id") : null);
      }}
      onBlurCapture={() => setKeyedLine(null)}
      role="group"
      aria-label="Diagram"
      data-testid="canvas"
      data-picture={capturing || undefined}
      onPointerDownCapture={(e) => {
        addDown.current = addsToSelection(e);
        pressedWith.current = [pressedWith.current[1], selRef.current];
      }}
      onKeyDown={(e) => {
        // Enter or Space on a box or a line that has the focus selects it and nothing else, as a click does. The canvas library only reports the key,
        // and selecting is ours (see onNodesChange); this runs after its report, so it also counts while several boxes are selected.
        if ((e.key !== "Enter" && e.key !== " ") || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
        const on = e.target instanceof Element && e.target.matches(".react-flow__node, .react-flow__edge") ? e.target : null;
        const id = on?.getAttribute("data-id");
        if (!id) return;
        e.preventDefault();
        onSelect({ type: on!.matches(".react-flow__edge") ? "edge" : "node", id });
      }}
    >
      <EdgeLights.Provider value={lights}>
        <ReactFlow
          nodes={pictured?.nodes ?? shownNodes}
          edges={pictured?.edges ?? shownEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onNodeDragStart={(_, __, dragged) => {
            dragging.current = new Set(dragged.filter((n) => !n.id.startsWith("boundary:")).map((n) => n.id));
            dragFrom.current = Object.fromEntries(dragged.map((n) => [n.id, { ...n.position }]));
            setBoxDragged(true);
          }}
          onNodeDragStop={(_, node, dragged) => {
            dragging.current = null;
            setBoxDragged(false);
            setDragEpoch((n) => n + 1);
            const moved: P = {};
            for (const n of dragged) if (!n.id.startsWith("boundary:") && !ghosts.has(n.id)) moved[n.id] = n.position;
            // A box dropped on top of (or too close to) another goes to the nearest free spot.
            if (dragged.length === 1 && moved[node.id]) {
              const sz = sizeOf(node.id);
              const spot = findFreeSpot(moved[node.id], sz, rects(node.id));
              if (spot.x !== Math.round(moved[node.id].x) || spot.y !== Math.round(moved[node.id].y)) {
                moved[node.id] = spot;
                setPositions((p) => ({ ...p, [node.id]: spot }));
              }
            }
            if (Object.keys(moved).length && !frozen) {
              onPositions(moved);
              // A line whose two boxes moved together keeps its corners set by hand where they were on it.
              const by = (id: string) => (moved[id] && dragFrom.current[id] ? { x: moved[id].x - dragFrom.current[id].x, y: moved[id].y - dragFrom.current[id].y } : null);
              carryPoints((e, pts) => {
                const [a, b] = [by(e.source), by(e.target)];
                if (!a || !b || Math.abs(a.x - b.x) > 0.5 || Math.abs(a.y - b.y) > 0.5 || (Math.abs(a.x) < 0.5 && Math.abs(a.y) < 0.5)) return null;
                return pts.map((p) => ({ x: Math.round((p.x + a.x) * 10) / 10, y: Math.round((p.y + a.y) * 10) / 10 }));
              });
            }
          }}
          onNodeClick={(e, n) => {
            const id = n.id.startsWith("boundary:") ? n.id.slice(9) : n.id;
            if (addsToSelection(e) && multiOk(id)) {
              // Shift+click, and Ctrl+click (Cmd+click on a Mac), add the box to the selection, or takes it out.
              const cur = selectedNodeIds(selRef.current).filter(multiOk);
              commitSelection(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
            } else onSelect({ type: "node", id });
          }}
          onNodeDoubleClick={(_, n) => {
            const el = diagram.nodes.find((x) => x.id === n.id);
            if (el?.filePath) onOpenFile(el.filePath);
            else if (el?.drillKey) onDrill(el.drillKey);
          }}
          onEdgeClick={(_, e) => onSelect({ type: "edge", id: e.id })}
          onEdgeDoubleClick={(_, e) => openEdge(e.id)}
          onPaneClick={() => onSelect(null)}
          onNodeContextMenu={(e, n) => {
            // Keep the browser's own menu inside a text field (e.g. while renaming).
            if ((e.target as HTMLElement).closest("input, textarea, select")) return;
            e.preventDefault();
            if (n.id.startsWith("boundary:")) return;
            onContextMenu({ type: "node", id: n.id }, { x: e.clientX, y: e.clientY });
          }}
          onEdgeContextMenu={(e, edge) => {
            e.preventDefault();
            onContextMenu({ type: "edge", id: edge.id }, { x: e.clientX, y: e.clientY });
          }}
          onPaneContextMenu={(e) => {
            e.preventDefault();
            onContextMenu({ type: "pane", at: rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }) }, { x: e.clientX, y: e.clientY });
          }}
          onConnect={(c: Connection) => {
            if (!c.source || !c.target || c.source === c.target || !canConnect) return;
            onConnect(c.source, c.target, {
              sourceAnchor: c.sourceHandle ? HANDLE_ANCHOR[c.sourceHandle] : undefined,
              targetAnchor: c.targetHandle ? HANDLE_ANCHOR[c.targetHandle] : undefined,
            });
          }}
          onConnectEnd={(event, cs) => {
            // A line dropped on empty canvas creates a new box there, connected to the box it came from.
            if (cs.isValid || !cs.fromNode || !canConnect || cs.fromNode.id.startsWith("boundary:")) return;
            const target = (event.target as HTMLElement | null)?.closest?.(".react-flow__node");
            if (target) return;
            const pt = "changedTouches" in event ? event.changedTouches[0] : (event as MouseEvent);
            const at = rf.screenToFlowPosition({ x: pt.clientX, y: pt.clientY });
            onConnectToEmpty(cs.fromNode.id, at, cs.fromHandle?.id ? HANDLE_ANCHOR[cs.fromHandle.id] : undefined, { x: pt.clientX, y: pt.clientY });
          }}
          onDragOver={(e) => {
            if (!editable || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          onDrop={(e) => {
            const raw = e.dataTransfer.getData(DRAG_TYPE);
            if (!raw || !editable) return;
            e.preventDefault();
            const item = JSON.parse(raw) as PaletteItem;
            const c = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
            const sz = defaultSize(item.kind);
            const spot = findFreeSpot({ x: c.x - sz.w / 2, y: c.y - sz.h / 2 }, sz, rects());
            onDropItem(item, spot);
          }}
          connectionMode={ConnectionMode.Loose}
          connectionRadius={90}
          deleteKeyCode={null}
          selectionKeyCode="Shift"
          multiSelectionKeyCode={null}
          onSelectionStart={() => {
            boxing.current = true;
          }}
          onSelectionEnd={() => {
            boxing.current = false;
          }}
          onMoveStart={(event) => {
            // A move with an event is the person's (drag, wheel, pinch); fitting the view has none.
            if (event) touched.current = true;
          }}
          zoomOnDoubleClick={false}
          minZoom={0.1}
          maxZoom={2.5}
          proOptions={{ hideAttribution: true }}
        >
          <MarkerDefs />
          <ViewportPortal>
            <svg ref={setLights} className="edge-lights" aria-hidden="true" />
          </ViewportPortal>
          {pictured && (
            <svg className="marker-defs" aria-hidden="true">
              <PictureHeads colours={colours} heads={pictured.heads} />
            </svg>
          )}
          <ZoomVar />
          <DetailLevel whole={capturing || !!testing} />
          <DotGrid />
          <Controls
            showInteractive={false}
            position="bottom-right"
            // The buttons zoom without an event for `onMove`.
            onZoomIn={() => void (touched.current = true)}
            onZoomOut={() => void (touched.current = true)}
            onFitView={() => fitView(200)}
          />
          {children}
        </ReactFlow>
      </EdgeLights.Provider>
      {(hiddenByFilter > 0 || hiddenFiles > 0) && (
        <div className="canvas-notices">
          {hiddenByFilter > 0 && (
            <div className="line-filter-notice float" role="status" data-testid="line-filter-notice">
              <span>{plural(hiddenByFilter, "line")} hidden by the line filter</span>
              <button
                className="ghost tiny"
                onClick={() => {
                  wrapper.current?.focus({ preventScroll: true });
                  onShowAllLines();
                }}
                data-testid="line-filter-show-all"
              >
                Show all
              </button>
            </div>
          )}
          {hiddenFiles > 0 && (
            <div className="line-filter-notice float" role="status" data-testid="hidden-files-notice">
              <span>
                {plural(hiddenFiles, "file")} not on a line to another element {hiddenFiles === 1 ? "is" : "are"} hidden
              </span>
              <button
                className="ghost tiny"
                onClick={() => {
                  // The notice goes away with its button: focus stays on the diagram.
                  wrapper.current?.focus({ preventScroll: true });
                  onShowAllFiles?.();
                }}
                data-testid="hidden-files-show-all"
              >
                Show all
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
