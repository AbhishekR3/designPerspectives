// The right-click menus: the same actions as the quick bar, keyboard shortcuts, toolbar and panel,
// gathered where the user clicked.
import { useCallback, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { api } from "./api";
import type { CanvasHandle, ContextTarget } from "./canvas/Canvas";
import type { NodeActions } from "./canvas/BoxesAndLines";
import { keys, tidy, type MenuItem } from "./canvas/ContextMenu";
import { stickableLine } from "./canvas/anchors";
import { canBePinned } from "./common/diagramNames";
import { iconFor } from "./common/icons";
import { defaultSize } from "./canvas/layout";
import { addBlockedReason } from "./canvas/connectRequired";
import { automaticLabel } from "./canvas/lineShapes";
import { paletteItems, type PaletteItem } from "./canvas/Palette";
import { edgeCommentTarget } from "./common/comments";
import { inDraft, markOf, mayOfferMark } from "./common/draftStatus";
import { selectedNodeIds, type AppState, type CommentTarget, type Diagram, type DiagramEdge, type DiagramNode, type EdgeLayout, type Pt, type Selection, type Style } from "./types";
import type { Clipboard } from "./hooks/useClipboard";
import { stepRefusal } from "./drafts/undoText";

/** Choices in the line menus; labels match the panel. */
const LINE_SHAPES: ["auto" | NonNullable<EdgeLayout["routing"]>, string][] = [
  ["auto", ""], // the label names the diagram's default: see automaticLabel
  ["straight", "Straight"],
  ["curved", "Curved"],
  ["smooth", "Smooth S-curve"],
  ["orthogonal", "Right angles (elbow)"],
  ["rounded", "Rounded right angles"],
];
const ARROWS: [NonNullable<Style["arrow"]>, string][] = [
  ["end", "Arrow at the end"],
  ["start", "Arrow at the start"],
  ["both", "Arrows at both ends"],
  ["none", "No arrows"],
];
const ARROW_HEADS: [NonNullable<Style["arrowHead"]>, string][] = [
  ["filled", "Filled arrowhead"],
  ["open", "Open arrowhead"],
  ["diamond", "Diamond"],
  ["diamond-open", "Open diamond"],
  ["circle", "Circle"],
  ["bar", "Bar"],
];

/** The open right-click menu: where it was opened and on what. */
export interface MenuState {
  x: number;
  y: number;
  target: ContextTarget;
  seq: number;
  /** Opened from the keyboard: the first row starts highlighted. */
  keyboard?: boolean;
}

/** What a right-click on a box or line selects: a box that is one of several selected keeps them all (the menu then acts on all of them). */
export function menuSelection(cur: Selection, target: Exclude<ContextTarget, { type: "pane" }>): Selection {
  return cur?.type === "nodes" && target.type === "node" && cur.ids.includes(target.id) ? cur : target;
}

export function useContextMenu(p: { setFocusName: (on: boolean) => void; setSelection: Dispatch<SetStateAction<Selection>>; setExportOpen: Dispatch<SetStateAction<boolean>> }) {
  const { setFocusName, setSelection, setExportOpen } = p;
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuSeq = useRef(0);
  const closeMenu = useCallback(() => setMenu(null), []);
  /** Right-click: a box or line is selected too (as a click would), then the menu opens at the pointer. */
  const openMenu = useCallback((target: ContextTarget, at: Pt, keyboard = false) => {
    if (target.type !== "pane") {
      setFocusName(false);
      // A box that is one of several selected keeps the selection: the menu then acts on all of them.
      setSelection((cur) => menuSelection(cur, target));
    }
    setExportOpen(false);
    setMenu({ x: at.x, y: at.y, target, seq: ++menuSeq.current, keyboard });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setExportOpen, setFocusName, setSelection are stable (state setters or refs), so it is safe to leave out of the dependencies
  }, []);
  return { menu, setMenu, closeMenu, openMenu };
}

/** False in read-only mode and in views that are frozen (the removed side of a comparison). */
/** Make room / Spread out: boxes can be moved here (not a flow, a read-only model or a removed diagram) and there are at least two. */
export function canSpread(state: AppState, diagram: Diagram | null): boolean {
  return diagramEditable(state, diagram) && !!diagram && diagram.level !== "flow" && diagram.nodes.length > 1;
}

/** Names of the two actions: with two or more boxes selected they act on those boxes only, and say so. */
export function spreadLabels(selection: Selection): { room: string; out: string; scope: "selected" | "all" } {
  const scoped = selectedNodeIds(selection).length >= 2;
  return scoped ? { room: "Make room (selected boxes)", out: "Spread out (selected boxes)", scope: "selected" } : { room: "Make room", out: "Spread out", scope: "all" };
}

export function diagramEditable(state: AppState, diagram: Diagram | null): boolean {
  return !state.readOnly && !diagram?.compare?.removed;
}

/**
 * The relationship a line stands for, when it may be deleted from here: not derived, not a file or stage
 * (`conn:`) line, and only on the diagrams the relationship is drawn on (not flows, connectors or code).
 * Shared by the right-click menu and the Delete key.
 */
export function relationshipToDelete(e: DiagramEdge, diagram: Diagram | null): string | null {
  if (e.ghost || e.derived || e.id.startsWith("file:") || e.id.startsWith("conn:")) return null;
  if (!["landscape", "context", "container", "component"].includes(diagram?.level ?? "")) return null;
  return e.relationshipIds[0] ?? null;
}

/** The setting of a downloaded picture, in both download menus. */
export const PICTURE_KEY_LABEL = "Title and key";

/** What the menus act on and with. */
export interface MenuContext {
  state: AppState;
  diagram: Diagram | null;
  key: string | null;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  open(k: string): void;
  /** What the box leads to besides the diagram inside, as rows of a menu; none: there is nothing else. */
  leadsTo?(n: DiagramNode): MenuItem[];
  select(s: Selection): void;
  setFocusName: (on: boolean) => void;
  /** Open the details panel for now: "Show details" is a request for it. */
  showDetails(): void;
  setRenameId: Dispatch<SetStateAction<string | null>>;
  setOpenFile: (path: string) => void;
  clip: Clipboard;
  nodeActions: NodeActions | null;
  deleteRelationship(relId: string): void;
  /** What is selected (several boxes: the box menu acts on all of them). */
  selection: Selection;
  /** Delete several boxes after one question. */
  deleteMany(ids: string[]): void;
  /** Open the "Move to…" dialog for a container or component. */
  openMove(id: string): void;
  addItem(item: PaletteItem, at?: Pt): Promise<string | null | undefined>;
  doHistory(dir: "undo" | "redo"): Promise<void>;
  canvasRef: RefObject<CanvasHandle | null>;
  /** Whether a downloaded picture gets its title and its key. */
  pictureKey: boolean;
  setPictureKey(on: boolean): void;
  /** Select the object (or none: the diagram) and start a comment on it in the details panel. */
  comment(target: CommentTarget, selectAs: Selection): void;
  /** The server takes comments. */
  canComment: boolean;
  /** Open the box that writes a new note on the diagram at this point (canvas units). */
  placeNote(at: Pt): void;
  /** The person may add sticky notes to this diagram (REC-03). */
  canSticky: boolean;
  /** Open the box that writes a new sticky note: free at `x, y` (canvas units), or stuck to `on` at that offset from it. */
  addSticky(d: { on?: string; x: number; y: number }): void;
  /** Open the checklist with a new item about this object or diagram (absent: the role cannot change the checklist). */
  addToChecklist?(target: CommentTarget, selectAs: Selection): void;
  /** Start a design review of a software system or a container (absent: the role cannot change the checklist, a git version, a static export). */
  reviewDesign?(id: string): void;
  /** The review form with a part chosen for BMO (absent: this person may not run BMO, a static export). */
  reviewWithBmo?(o: { pick?: "diagram" | "refs"; scope?: string }): void;
  /** "Talk about this part…" (Wave 20): a system, container or component (absent: this person may not run BMO, a static export). */
  talkAbout?(id: string): void;
  /** Open the characteristics table of a software system or a container (absent in a static export without it). */
  openCharacteristics?(id: string): void;
  /** Open the page with what uses an element and what it uses. */
  openDependencies(id: string): void;
  /** Open the BMO chat about an element or a relationship. */
  askBmo?(target: { element?: string; relationship?: string }): void;
}

/** The items of the open menu (empty when none is open or its box or line is gone). */
export function menuItems(menu: MenuState | null, c: MenuContext): MenuItem[] {
  const {
    state,
    diagram,
    key,
    mutate,
    open,
    select,
    setFocusName,
    setRenameId,
    setOpenFile,
    nodeActions,
    deleteRelationship,
    addItem,
    doHistory,
    canvasRef,
    pictureKey,
    setPictureKey,
    selection,
    deleteMany,
    openMove,
  } = c;
  const { clipboard, styleClip, pasteFrom, pasteStyle } = c.clip;
  const frozen = !!diagram?.compare?.removed;

  const styleItems = (target: string, style: Style, kind: "node" | "edge", canEdit: boolean): MenuItem[] =>
    [
      { label: "Copy style", icon: "brush", testId: "ctx-copy-style", onSelect: () => (styleClip.current = { ...style }) },
      canEdit && { label: "Paste style", icon: "brush", testId: "ctx-paste-style", disabled: !styleClip.current, onSelect: () => pasteStyle(target, kind) },
      canEdit && { label: "Reset style", testId: "ctx-reset-style", disabled: Object.keys(style).length === 0, onSelect: () => void mutate(() => api.style(target, null)) },
    ].filter(Boolean) as MenuItem[];

  /** Right-click on one of several selected boxes: only what makes sense for all of them. */
  const multiMenu = (ids: string[]): MenuItem[] => {
    const canEdit = !state.readOnly && !frozen;
    const deletable = ids.filter((id) => diagram?.nodes.some((n) => n.id === id && !n.ghost) && state.elements.some((x) => x.id === id));
    const askable = ids.some((id) => diagram?.nodes.some((n) => n.id === id && !n.ghost) && state.elements.some((x) => x.id === id && x.kind !== "person"));
    return tidy([
      askable && c.reviewWithBmo && { label: "Review the selection with BMO…", icon: "checklist", testId: "ctx-review-bmo", onSelect: () => c.reviewWithBmo!({ pick: "refs" }) },
      canEdit && deletable.length > 0 && { label: `Delete ${deletable.length} objects`, icon: "trash", shortcut: "Del", danger: true, testId: "ctx-delete", onSelect: () => deleteMany(deletable) },
      canEdit && { label: "Auto-layout", icon: "layout", testId: "ctx-auto-layout", onSelect: () => void canvasRef.current?.relayout() },
      canSpread(state, diagram) && { label: spreadLabels(selection).room, icon: "room", testId: "ctx-make-room", onSelect: () => void canvasRef.current?.spread("room") },
      canSpread(state, diagram) && { label: spreadLabels(selection).out, icon: "spread", testId: "ctx-spread-out", onSelect: () => void canvasRef.current?.spread("out") },
    ]);
  };

  const nodeMenu = (n: DiagramNode): MenuItem[] => {
    const el = state.elements.find((x) => x.id === n.id);
    const canEdit = !state.readOnly && !frozen && !n.ghost;
    const canEditEl = !!el && canEdit;
    const clip = clipboard.current && state.elements.some((x) => x.id === clipboard.current) ? clipboard.current : null;
    const leads = c.leadsTo?.(n) ?? [];
    return tidy([
      n.drillKey && { label: "Open", icon: "search", shortcut: "Double-click", testId: "ctx-open", onSelect: () => open(n.drillKey!) },
      leads.length > 0 && { label: "Leads to", icon: "forward", testId: "ctx-leads", submenu: leads },
      n.filePath && { label: "Open file", icon: "file", shortcut: "Double-click", testId: "ctx-open-file", onSelect: () => setOpenFile(n.filePath!) },
      { label: canEditEl ? "Edit details…" : "Show details", icon: "panel", testId: "ctx-details", onSelect: () => (select({ type: "node", id: n.id }), c.showDetails(), setFocusName(canEditEl)) },
      el && !n.ghost && c.canSticky && { label: "Add sticky note to this", icon: "comment", testId: "ctx-add-sticky", onSelect: () => c.addSticky({ on: n.id, x: (n.size?.w ?? 225) + 8, y: 0 }) },
      el && !n.ghost && c.canComment && { label: "Comment…", icon: "comment", testId: "ctx-comment", onSelect: () => c.comment({ type: "element", id: n.id }, { type: "node", id: n.id }) },
      el &&
        !n.ghost &&
        c.addToChecklist && { label: "Add to checklist…", icon: "checklist", testId: "ctx-checklist", onSelect: () => c.addToChecklist!({ type: "element", id: n.id }, { type: "node", id: n.id }) },
      el &&
        !n.ghost &&
        (el.kind === "softwareSystem" || el.kind === "container") &&
        c.reviewDesign && { label: "Review this design", icon: "checklist", testId: "ctx-review", onSelect: () => c.reviewDesign!(n.id) },
      el &&
        !n.ghost &&
        (el.kind === "softwareSystem" || el.kind === "container" || el.kind === "component") &&
        c.reviewWithBmo && { label: "Review with BMO…", icon: "checklist", testId: "ctx-review-bmo", onSelect: () => c.reviewWithBmo!({ scope: n.id }) },
      el &&
        !n.ghost &&
        !n.external &&
        (el.kind === "softwareSystem" || el.kind === "container" || el.kind === "component") &&
        c.talkAbout && { label: "Talk about this part…", icon: "comment", testId: "ctx-talk", onSelect: () => c.talkAbout!(n.id) },
      el && !n.ghost && { label: "Dependencies", icon: "flows", testId: "ctx-dependencies", onSelect: () => c.openDependencies(n.id) },
      el &&
        !n.ghost &&
        (el.kind === "softwareSystem" || el.kind === "container") &&
        c.openCharacteristics && { label: "Characteristics table", icon: "gauge", testId: "ctx-characteristics", onSelect: () => c.openCharacteristics!(n.id) },
      el && !n.ghost && c.askBmo && { label: "Ask BMO about this…", testId: "ctx-ask-bmo", onSelect: () => c.askBmo!({ element: n.id }) },
      { sep: true },
      canEditEl && { label: "Rename", icon: "edit", shortcut: "F2", testId: "ctx-rename", onSelect: () => setRenameId(n.id) },
      canEditEl &&
        n.kind !== "person" && {
          label: "Symbol",
          icon: "shapes",
          testId: "ctx-symbol",
          submenu: state.enums.archTypes.map((a) => ({
            label: a.label,
            checked: (n.archType || "box") === a.id,
            testId: `ctx-symbol-${a.id}`,
            onSelect: () => void mutate(() => api.updateElement(n.id, { archType: a.id })),
          })),
        },
      canEditEl &&
        (n.kind === "person" || n.kind === "softwareSystem") && {
          label: "External",
          checked: n.external,
          testId: "ctx-external",
          onSelect: () => void mutate(() => api.updateElement(n.id, { external: !n.external })),
        },
      canEditEl &&
        inDraft(state) &&
        (markOf(state, n.id) || mayOfferMark(n, state)) && {
          label: "Deprecated",
          checked: !!markOf(state, n.id),
          checkbox: true,
          testId: "ctx-deprecated",
          onSelect: () => void mutate(() => api.updateDraft(state.model.ref.slice("draft:".length), { deprecated: { id: n.id, on: !markOf(state, n.id) } })),
        },
      { sep: true },
      el && { label: "Copy", icon: "copy", shortcut: keys("Mod+C"), testId: "ctx-copy", onSelect: () => (clipboard.current = n.id) },
      el && canEdit && { label: "Paste", icon: "paste", shortcut: keys("Mod+V"), testId: "ctx-paste", disabled: !clip, onSelect: () => clip && void pasteFrom(clip) },
      canEditEl && { label: "Duplicate", icon: "copy", shortcut: keys("Mod+D"), testId: "ctx-duplicate", onSelect: () => void pasteFrom(n.id) },
      canEditEl &&
        (n.kind === "container" || n.kind === "component") && {
          label: "Move to…",
          icon: "forward",
          testId: "ctx-move",
          onSelect: () => openMove(n.id),
        },
      { sep: true },
      ...styleItems(n.id, n.style ?? {}, "node", canEdit),
      canEdit &&
        diagram?.level !== "flow" && {
          label: "Reset size",
          icon: "resize",
          testId: "ctx-reset-size",
          disabled: !n.size,
          onSelect: () => key && void mutate(() => api.layout(key, { sizes: { [n.id]: null } })),
        },
      { sep: true },
      canEditEl && {
        label: n.childCount ? `Delete (and ${n.childCount} inside)` : "Delete",
        icon: "trash",
        shortcut: "Del",
        danger: true,
        testId: "ctx-delete",
        onSelect: () => nodeActions?.remove(n.id),
      },
    ]);
  };

  const edgeMenu = (e: DiagramEdge): MenuItem[] => {
    const canEdit = !state.readOnly && !frozen && !e.ghost;
    const real = !e.derived && !e.id.startsWith("file:");
    const relId = real ? e.relationshipIds[0] : null;
    const styleTarget = e.id.startsWith("conn:") && relId ? relId : e.id;
    const deletable = canEdit && !!relationshipToDelete(e, diagram);
    const lineEditable = canEdit && diagram?.level !== "flow";
    const setLine = (layout: EdgeLayout) => key && void mutate(() => api.layout(key, { edges: { [e.id]: layout } }));
    const setStyle = (patch: Partial<Style>) => void mutate(() => api.style(styleTarget, { ...e.style, ...patch }));
    const commentTarget = edgeCommentTarget(e);
    const routing = e.layout.routing ?? "auto";
    const arrow = e.style.arrow ?? "end";
    const head = e.style.arrowHead ?? "filled";
    return tidy([
      c.canSticky &&
        stickableLine(e, diagram ?? { level: "flow" }) && { label: "Add sticky note to this", icon: "comment", testId: "ctx-add-sticky", onSelect: () => c.addSticky({ on: e.id, x: 8, y: 8 }) },
      e.detailKey && { label: "Open connector", icon: "search", shortcut: "Double-click", testId: "ctx-open", onSelect: () => open(e.detailKey!) },
      !e.detailKey && e.drillTargets.length === 1 && { label: "Open where it is drawn", icon: "search", shortcut: "Double-click", testId: "ctx-open", onSelect: () => open(e.drillTargets[0].key) },
      !e.detailKey &&
        e.drillTargets.length > 1 && {
          label: "Open where it is drawn",
          icon: "search",
          testId: "ctx-open",
          submenu: e.drillTargets.map((t) => ({ label: t.title, onSelect: () => open(t.key) })),
        },
      {
        label: relId && canEdit ? "Edit label…" : "Show details",
        icon: relId && canEdit ? "edit" : "panel",
        testId: "ctx-details",
        onSelect: () => (select({ type: "edge", id: e.id }), c.showDetails(), setFocusName(!!relId && canEdit)),
      },
      commentTarget && c.canComment && { label: "Comment…", icon: "comment", testId: "ctx-comment", onSelect: () => c.comment(commentTarget, { type: "edge", id: e.id }) },
      commentTarget && c.addToChecklist && { label: "Add to checklist…", icon: "checklist", testId: "ctx-checklist", onSelect: () => c.addToChecklist!(commentTarget, { type: "edge", id: e.id }) },
      relId && !e.ghost && c.askBmo && { label: "Ask BMO about this…", testId: "ctx-ask-bmo", onSelect: () => c.askBmo!({ relationship: relId }) },
      { sep: true },
      lineEditable && {
        label: "Line shape",
        icon: "line",
        testId: "ctx-line-shape",
        submenu: LINE_SHAPES.map(([v, label]) => ({
          label: v === "auto" ? automaticLabel(diagram?.lineShape ?? null) : label,
          checked: routing === v,
          testId: `ctx-line-${v}`,
          onSelect: () => {
            const next = { ...e.layout };
            if (v === "auto") delete next.routing;
            else next.routing = v;
            // Corners set by hand belong to the shape they were made in (right angles or straight).
            if (v !== routing) delete next.points;
            setLine(next);
          },
        })),
      },
      canEdit && {
        label: "Arrows",
        icon: "forward",
        testId: "ctx-arrows",
        submenu: [
          ...ARROWS.map(([v, label]): MenuItem => ({ label, checked: arrow === v, testId: `ctx-arrow-${v}`, onSelect: () => setStyle({ arrow: v }) })),
          { sep: true },
          ...ARROW_HEADS.map(([v, label]): MenuItem => ({ label, checked: head === v, testId: `ctx-head-${v}`, onSelect: () => setStyle({ arrowHead: v }) })),
        ],
      },
      lineEditable && {
        label: "Reset line shape",
        icon: "restart",
        testId: "ctx-reset-line-shape",
        disabled: !e.layout.points && !e.layout.control,
        onSelect: () => {
          const next = { ...e.layout };
          delete next.points;
          delete next.control;
          setLine(next);
        },
      },
      lineEditable && { label: "Reset line position", icon: "restart", testId: "ctx-reset-line", disabled: Object.keys(e.layout).length === 0, onSelect: () => setLine({}) },
      { sep: true },
      ...styleItems(styleTarget, e.style, "edge", canEdit),
      { sep: true },
      deletable && { label: "Delete", icon: "trash", shortcut: "Del", danger: true, testId: "ctx-delete", onSelect: () => deleteRelationship(relationshipToDelete(e, diagram)!) },
    ]);
  };

  const paneMenu = (at: Pt): MenuItem[] => {
    if (!diagram) return [];
    const canEdit = !state.readOnly && !frozen;
    const addable = canEdit && diagram.level !== "flow" && diagram.level !== "code" ? paletteItems(diagram) : [];
    const clip = clipboard.current ? state.elements.find((x) => x.id === clipboard.current) : undefined;
    // A copy lands where the original's parent is drawn, so only place it here when the original is on this diagram.
    const clipHere = clip && diagram.nodes.some((n) => n.id === clip.id);
    const pinned = state.pinned.includes(diagram.key);
    const up = diagram.breadcrumb.length > 1 ? diagram.breadcrumb[diagram.breadcrumb.length - 2] : null;
    return tidy([
      c.canSticky && { label: "Add sticky note here", icon: "comment", testId: "ctx-add-sticky", onSelect: () => c.addSticky({ x: Math.round(at.x), y: Math.round(at.y) }) },
      c.canComment && { label: "Add comment here…", icon: "comment", testId: "ctx-add-note", onSelect: () => c.placeNote(at) },
      c.canComment && { label: "Comment on this diagram…", icon: "comment", testId: "ctx-comment", onSelect: () => c.comment({ type: "diagram", id: diagram.key }, null) },
      c.addToChecklist && { label: "Add to checklist…", icon: "checklist", testId: "ctx-checklist", onSelect: () => c.addToChecklist!({ type: "diagram", id: diagram.key }, null) },
      !frozen && c.reviewWithBmo && { label: "Review this diagram with BMO…", icon: "checklist", testId: "ctx-review-bmo", onSelect: () => c.reviewWithBmo!({ pick: "diagram" }) },
      canEdit &&
        canBePinned(state, diagram) && {
          label: pinned ? "Unpin this diagram" : "Pin this diagram",
          icon: "pin",
          testId: "ctx-pin",
          onSelect: () => void mutate(() => api.pin(diagram.key, !pinned)),
        },
      addable.length > 0 && {
        label: "Add here",
        icon: "plus",
        testId: "ctx-add",
        submenu: addable.map((it) => ({
          // A person or system that needs a box to connect to (see connectRequired.ts) is off while there is none.
          label: addBlockedReason(diagram, it.kind) ? `${it.label} (add a box first)` : it.label,
          disabled: !!addBlockedReason(diagram, it.kind),
          icon: it.kind === "stage" ? "stage" : iconFor(it.kind, it.archType),
          testId: `ctx-${it.testId}`,
          onSelect: () => void addItem(it, canvasRef.current?.spotAt(at, defaultSize(it.kind))),
        })),
      },
      canEdit && {
        label: clipHere ? "Paste here" : "Paste",
        icon: "paste",
        shortcut: keys("Mod+V"),
        testId: "ctx-paste",
        disabled: !clip,
        onSelect: () => clip && void pasteFrom(clip.id, clipHere ? canvasRef.current?.spotAt(at, defaultSize(clip.kind)) : undefined),
      },
      { sep: true },
      canEdit && { label: "Undo", icon: "undo", shortcut: keys("Mod+Z"), testId: "ctx-undo", disabled: !state.canUndo || stepRefusal(state, "undo") !== null, onSelect: () => void doHistory("undo") },
      canEdit && {
        label: "Redo",
        icon: "redo",
        shortcut: keys("Mod+Shift+Z"),
        testId: "ctx-redo",
        disabled: !state.canRedo || stepRefusal(state, "redo") !== null,
        onSelect: () => void doHistory("redo"),
      },
      { sep: true },
      canEdit && diagram.nodes.length > 0 && { label: "Auto-layout", icon: "layout", testId: "ctx-auto-layout", onSelect: () => void canvasRef.current?.relayout() },
      canSpread(state, diagram) && { label: spreadLabels(selection).room, icon: "room", testId: "ctx-make-room", onSelect: () => void canvasRef.current?.spread("room") },
      canSpread(state, diagram) && { label: spreadLabels(selection).out, icon: "spread", testId: "ctx-spread-out", onSelect: () => void canvasRef.current?.spread("out") },
      { label: "Fit to screen", icon: "fit", shortcut: keys("Mod+0"), testId: "ctx-fit", onSelect: () => canvasRef.current?.fit() },
      { label: "Zoom in", icon: "zoomIn", shortcut: keys("Mod++"), onSelect: () => canvasRef.current?.zoom(1) },
      { label: "Zoom out", icon: "zoomOut", shortcut: keys("Mod+-"), onSelect: () => canvasRef.current?.zoom(-1) },
      { sep: true },
      up && { label: `Up to ${up.label}`, icon: "up", testId: "ctx-up", onSelect: () => open(up.key) },
      {
        label: "Download",
        icon: "download",
        testId: "ctx-download",
        submenu: [
          ...(["png", "svg"] as const).map((f) => ({ label: f.toUpperCase(), testId: `ctx-download-${f}`, onSelect: () => void canvasRef.current?.exportImage(f) })),
          { sep: true },
          { label: PICTURE_KEY_LABEL, testId: "ctx-picture-key", toggle: pictureKey, onSelect: () => setPictureKey(!pictureKey) },
        ],
      },
    ]);
  };

  if (!menu) return [];
  const t = menu.target;
  if (t.type === "pane") return paneMenu(t.at);
  if (t.type === "node") {
    const n = diagram?.nodes.find((x) => x.id === t.id);
    if (selection?.type === "nodes" && selectedNodeIds(selection).includes(t.id)) return multiMenu(selection.ids);
    return n ? nodeMenu(n) : [];
  }
  const e = diagram?.edges.find((x) => x.id === t.id);
  return e ? edgeMenu(e) : [];
}
