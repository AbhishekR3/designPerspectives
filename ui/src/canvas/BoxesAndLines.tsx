import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  NodeResizer,
  NodeToolbar,
  Position,
  useInternalNode,
  useNodeId,
  useReactFlow,
  useStore,
  type Edge,
  type EdgeProps,
  type InternalNode,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { boxFit, cornerOf, descSize, footOf, kindSize, mostOfMark, roomIn, techWidth, type MarkId } from "./boxFit";
import { canvasInsets } from "./coveredEdges";
import { detailSizes } from "./detail";
import { estimateLabelSize, textWidth } from "./labelSize";
import { NODE_H, NODE_W } from "./layout";
import { Icon, iconFor } from "../common/icons";
import { plural } from "../common/plural";
import { Technologies } from "../common/TechLogo";
import {
  defaultLabelT,
  handleBesideLabel,
  moveSegment,
  orthoRoute,
  routeThrough,
  sideOfAnchor,
  snapAxis,
  STRAIGHT_TOLERANCE,
  straightenJogs,
  tidyRoute,
  type Box,
  type Port,
  type PortPair,
  type RouteEnd,
} from "./routing";
import { Shape } from "./typeSymbols";
import { KIND_LABEL, type DiagramNode, type EdgeLayout, type Pt, type Section, type Style } from "../types";
import { pinKind, pinSummary, type CommentCount } from "../common/comments";
import { shownColour } from "../colours";
import { STATUS_ICON, STATUS_SENTENCE, STATUS_WORD, type PillStatus } from "../common/draftStatus";
import { useBarPlace } from "../hooks/useBarPlace";
import { useColours } from "../hooks/useTheme";
import { BAR_STEP, BAR_STEP_LARGE, gripCovered, keepInside, type BarPlace } from "./quickBarPlace";
import { boxLook, colourOf, lineLook, type Accent } from "./looks";
import type { LineFocus } from "./selectionFocus";
import { EdgeTestingBadges, NodeTestingBadges } from "../testing/TestingBadges";
import { badgeWords, STATE_ICON, type ContractMarkKind } from "../common/contractsText";
import type { EdgeMark, NodeMark } from "../testing/testingDecor";
import { HIDDEN_LINKS, VISIBLE_ONLY } from "../../../src/shared/hidingWords";
import { logoOf } from "../../../src/shared/logos";

const FREQ_ORDER = ["rarely", "monthly", "weekly", "daily", "hourly", "continuous"];

/** Which way a line leaves a box at an anchor (fractions of the box), for smooth curves. */
function outward(a: Pt | undefined, from: Pt, to: Pt): Pt {
  if (a) {
    if (a.x <= 0.001) return { x: -1, y: 0 };
    if (a.x >= 0.999) return { x: 1, y: 0 };
    if (a.y <= 0.001) return { x: 0, y: -1 };
    if (a.y >= 0.999) return { x: 0, y: 1 };
  }
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx) || 1, y: 0 } : { x: 0, y: Math.sign(dy) || 1 };
}

/** Polyline with rounded corners (radius r, never more than half a segment). */
function roundedPath(pts: Pt[], r = 14): string {
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
    const l1 = Math.hypot(b.x - a.x, b.y - a.y);
    const l2 = Math.hypot(c.x - b.x, c.y - b.y);
    const k = Math.min(r, l1 / 2, l2 / 2);
    if (k < 0.5) {
      d += ` L ${b.x} ${b.y}`;
      continue;
    }
    const p1 = { x: b.x + ((a.x - b.x) / l1) * k, y: b.y + ((a.y - b.y) / l1) * k };
    const p2 = { x: b.x + ((c.x - b.x) / l2) * k, y: b.y + ((c.y - b.y) / l2) * k };
    d += ` L ${p1.x} ${p1.y} Q ${b.x} ${b.y} ${p2.x} ${p2.y}`;
  }
  const z = pts[pts.length - 1];
  return `${d} L ${z.x} ${z.y}`;
}

export interface OverlayInfo {
  group: string;
  value: string | null; // null: no value
  chip: string;
  /** What the chip names, when that is technologies: each has its logo. */
  technologies?: readonly string[];
  color: string | null;
  /** The words of the chip's tooltip, when the value is not one (the findings overlay). */
  title?: string;
  /** What a screen reader says instead of the chip. */
  spoken?: string;
  /** The box has no value and still does not fade: something else on it is worth seeing (a mark of the draft, among the unchanged boxes). */
  lit?: boolean;
}

export type Rect4 = { x: number; y: number; width: number; height: number };

/** Edits offered on the canvas itself, next to the selected box. */
export interface NodeActions {
  rename(id: string, name: string): void;
  /** The inline rename of a box ended without a new name: it keeps its ID. */
  keepId(id: string): void;
  setArchType(id: string, archType: string): void;
  duplicate(id: string): void;
  remove(id: string): void;
  /** Delete several boxes after one question (one undo step). */
  removeMany(ids: string[]): void;
  open(key: string): void;
}

const MODEL_KINDS = new Set(["person", "softwareSystem", "container", "component"]);

export type C4NodeData = {
  el: DiagramNode;
  /** The diagram has its own colours (a tint per kind of box, a pipeline's hue on its stages); false: plain boxes. */
  colourful: boolean;
  /** The stage of a pipeline's inside view: the pipeline's hue, and how strongly it shows (stronger along the pipeline). */
  accent: Accent | null;
  w: number;
  h: number;
  overlay: OverlayInfo | null;
  showTechnology: boolean;
  /** How many elements use this one when it is a shared resource (MOD-02); 0: not shown. */
  usedBy: number;
  showDescriptions: boolean;
  sections: Section[];
  flowActive: boolean; // element takes part in the current flow step
  dimmed: boolean;
  /** While one box is selected (selectionFocus.ts): that box or a neighbour of it ("near"), or any other box. The app's own mark: not in a picture. */
  focus?: "near" | "faded" | null;
  focused: boolean; // matches an active Focus filter
  editable: boolean;
  costLabel: string | null;
  /** What will happen to this element when the draft is applied, where the box does not say it already. */
  status: PillStatus | null;
  /** Comment threads about this box (null: none, or the box is not an element). */
  comments: CommentCount | null;
  /** System testing mode: the breakpoint, point and trace marks of this box. */
  testing?: NodeMark | null;
  /** A line of this box uses a contract that changed since it was checked (Wave 13). */
  contract: ContractMarkKind | null;
  /** The box has a line to a part this person's role does not show them. */
  hiddenLinks: boolean;
  /** This person's role does not show everything: the figures of a box are of the visible parts only. */
  partial: boolean;
  onComments(id: string): void;
  /** The badge opens a menu of what the box leads to (off in System Testing). */
  menu: boolean;
  /** It leads to something besides the diagram inside. */
  more: boolean;
  onLeads(id: string, button: HTMLElement): void;
  actions: NodeActions | null;
  archTypes: { id: string; label: string }[];
  /** Part of a selection of several boxes: no quick bar, resize handles or click-to-rename. */
  multi: boolean;
  renameNow: boolean; // start inline rename (new box, or F2)
  onRenameStarted(): void;
  /** The name field of the box opened or closed. */
  onNaming(id: string, on: boolean): void;
  /** `from`: the box as it was when the resize began. */
  onResize(id: string, r: Rect4, from: Rect4): void;
  onResizeEnd(id: string, r: Rect4, from: Rect4): void;
};
export type C4NodeType = Node<C4NodeData, "c4">;

function typeLabel(el: DiagramNode): string {
  if (el.kind === "person") return el.external ? "External person" : "Person";
  if (el.kind === "softwareSystem") return el.external ? "External system" : el.inScope ? "System" : "System (other context)";
  return KIND_LABEL[el.kind];
}

/** Shortens a description for a tooltip (the full text is in the details panel). */
const brief = (t: string, n = 180) => (t.length > n ? `${t.slice(0, n).trimEnd()}…` : t);

function InlineName({ value, fontSize, onDone, onDouble }: { value: string; fontSize: number; onDone(v: string | null): void; onDouble?(untouched: boolean): boolean }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  // Enter (or Escape) and the blur that follows when the field goes away must report once.
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    onDone(save && v.trim() && v.trim() !== value ? v.trim() : null);
  };
  return (
    <input
      ref={ref}
      className="inline-name nodrag nopan"
      style={{ fontSize }}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key !== "Enter" && e.key !== "Escape") return;
        // Ended by a key: the box keeps the keyboard (the field, which had it, goes away).
        const box = e.currentTarget.closest<HTMLElement>(".react-flow__node");
        finish(e.key === "Enter");
        box?.focus({ preventScroll: true });
      }}
      onBlur={() => finish(true)}
      onDoubleClick={(e) => {
        // `onDouble` answers true when this double-click belongs to the box (it reached the field late): let it through.
        if (!onDouble?.(v === value)) e.stopPropagation();
      }}
      aria-label="Name"
      data-testid="inline-name"
    />
  );
}

/** Space between a box and the bar above (or below) it, and between the bar and the canvas edge. */
const BAR_OFFSET = 14;
/** A person less wide than this has no room for "leads to" beside the figure at the top: the mark is its icon. */
const NARROW_PERSON = 200;
const BAR_MARGIN = 8;

/**
 * The bar of quick edits next to the selected box. It sits above the box; when that would put it under the
 * top bars (or off the canvas) it goes below the box, and it is moved sideways when the box is near the left or
 * right edge, so it is always whole and inside the canvas. A person can move it by its grip: then it stays at that
 * place of the canvas, for every box, until it is put back (quickBarPlace.ts).
 */
function QuickBar({ visible, children }: { visible: boolean; children: React.ReactNode }) {
  const id = useNodeId();
  const node = useInternalNode(id ?? "");
  const dom = useStore((s) => s.domNode);
  const [vx, vy, zoom] = useStore((s) => s.transform);
  const bar = useRef<HTMLDivElement>(null);
  const grip = useRef<HTMLButtonElement>(null);
  const [place, setPlace] = useState<{ pos: Position; dx: number; dy: number }>({ pos: Position.Top, dx: 0, dy: 0 });
  const [kept, setKept] = useBarPlace();
  const [dragged, setDragged] = useState<BarPlace | null>(null);
  const held = useRef<{ pointer: number; dx: number; dy: number; from: Pt; active: boolean } | null>(null);
  /** The place nearest to `p` where the bar is whole inside the canvas, as the bar was measured last. */
  const inside = useRef((p: BarPlace) => p);
  /** Its own place is covered, so the bar stands beside the box for now. */
  const aside = useRef(false);
  const own = dragged ?? kept;
  // What a key or the button back did, for a screen reader. Counted, so that the same words twice are read out twice.
  const [said, setWords] = useState({ words: "", n: 0 });
  const say = (words: string) => setWords((s) => ({ words, n: s.n + 1 }));
  // A bar that comes back has nothing old to say.
  const [was, setWas] = useState(visible);
  if (was !== visible) {
    setWas(visible);
    setWords({ words: "", n: 0 });
  }
  const nx = node?.internals.positionAbsolute.x;
  const ny = node?.internals.positionAbsolute.y;
  const nw = node?.measured.width ?? node?.width ?? 0;
  const nh = node?.measured.height ?? node?.height ?? 0;
  useLayoutEffect(() => {
    const el = bar.current;
    if (!visible || !el || !dom || nx === undefined || ny === undefined) return;
    const area = dom.closest<HTMLElement>(".canvas-wrap") ?? dom;
    const canvas = dom.getBoundingClientRect();
    const ins = canvasInsets(area);
    const [W, H] = [el.offsetWidth, el.offsetHeight];
    const left = nx * zoom + vx;
    const top = ny * zoom + vy;
    const cx = left + (nw * zoom) / 2;
    const highest = ins.top - BAR_MARGIN * 2;
    const lo = BAR_MARGIN;
    const hi = Math.max(lo, canvas.width - BAR_MARGIN - W);
    const put = (pos: Position, dx: number, dy: number) => setPlace((p) => (p.pos === pos && p.dx === dx && p.dy === dy ? p : { pos, dx, dy }));
    inside.current = (p) => keepInside(p, { width: W, height: H }, { left: lo, top: Math.max(lo, highest), right: canvas.width - BAR_MARGIN, bottom: canvas.height - BAR_MARGIN });
    if (own) {
      const at = inside.current(own);
      // Under the open Add list, say, it could not be reached: then it stands beside the box until its place is free again.
      aside.current = !dragged && gripCovered(at, { width: grip.current?.offsetWidth ?? 0, height: H }, coversOf(area, canvas));
      if (!aside.current) {
        return put(Position.Top, Math.round(at.x - (cx - W / 2)), Math.round(at.y - (top - BAR_OFFSET - H)));
      }
    }
    const fitsAbove = top - BAR_OFFSET - H >= highest;
    const fitsBelow = top + nh * zoom + BAR_OFFSET + H <= canvas.height - BAR_MARGIN;
    put(fitsAbove || !fitsBelow ? Position.Top : Position.Bottom, Math.round(Math.min(hi, Math.max(lo, cx - W / 2)) - (cx - W / 2)), 0);
  }, [visible, dom, nx, ny, nw, nh, vx, vy, zoom, children, own, dragged]);

  /** Where the bar stands on the canvas now. */
  const standing = (): BarPlace | null => {
    const [b, c] = [bar.current?.getBoundingClientRect(), dom?.getBoundingClientRect()];
    return b && c ? { x: b.left - c.left, y: b.top - c.top } : null;
  };
  const drop = (e?: React.PointerEvent) => {
    const h = held.current;
    if (e && h?.pointer !== e.pointerId) return; // another finger
    held.current = null;
    setDragged(null);
    // From the pointer, not from the bar on screen: the last move may not be drawn yet.
    if (h?.active && e?.type === "pointerup") setKept(inside.current({ x: e.clientX + h.dx, y: e.clientY + h.dy }));
  };
  // Escape takes a drag back wherever the focus is: Safari takes it from a button that is pressed.
  const dragging = !!dragged;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      held.current = null;
      setDragged(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging]);
  const gripKeys = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const step = e.shiftKey ? BAR_STEP_LARGE : BAR_STEP;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    const at = d && standing();
    if (!d || !at) return;
    // The keys move the bar, not the box.
    e.preventDefault();
    e.stopPropagation();
    setKept({ x: at.x + d[0]!, y: at.y + d[1]! });
    // Said once the bar stands: at the edge of the canvas a key does not move it.
    requestAnimationFrame(() => {
      const now = standing();
      if (!now) return;
      // Only the key's own way counts: with the button back the bar is wider, and near the edge that moves it too.
      const along = ((now.x - at.x) * d[0]! + (now.y - at.y) * d[1]!) / step;
      say(aside.current ? "That place is covered. The buttons are beside the box" : along < 1 ? "The buttons cannot go further" : `Buttons moved ${e.key.slice(5).toLowerCase()}`);
    });
  };
  const back = () => {
    setKept(null);
    grip.current?.focus();
    say("Buttons are beside the box again");
  };
  return (
    <NodeToolbar isVisible={visible} position={place.pos} offset={BAR_OFFSET} className="quick-bar-wrap nodrag nopan" align="center">
      <div className="quick-bar nodrag nopan" ref={bar} style={place.dx || place.dy ? { transform: `translate(${place.dx}px, ${place.dy}px)` } : undefined}>
        <button
          className={`ghost icon quick-bar-grip${dragged ? " held" : ""}`}
          ref={grip}
          aria-label="Move these buttons"
          title="Drag to move these buttons, or use the arrow keys. They stay where you put them"
          data-testid="qb-grip"
          onKeyDown={gripKeys}
          onPointerDown={(e) => {
            const at = standing();
            if (e.button !== 0 || !at) return;
            e.preventDefault(); // else Safari takes the focus away again
            e.currentTarget.focus();
            e.currentTarget.setPointerCapture(e.pointerId);
            held.current = { pointer: e.pointerId, dx: at.x - e.clientX, dy: at.y - e.clientY, from: { x: e.clientX, y: e.clientY }, active: false };
          }}
          onPointerMove={(e) => {
            const h = held.current;
            if (!h || h.pointer !== e.pointerId) return;
            if (!h.active && Math.hypot(e.clientX - h.from.x, e.clientY - h.from.y) < 4) return;
            h.active = true;
            setDragged({ x: e.clientX + h.dx, y: e.clientY + h.dy });
          }}
          onPointerUp={drop}
          onPointerCancel={drop}
          onLostPointerCapture={drop}
        >
          <Icon name="grip" size={14} />
        </button>
        {kept && (
          <button className="ghost icon" onClick={back} title="Put these buttons back beside the box" aria-label="Put these buttons back beside the box" data-testid="qb-back">
            <Icon name="pin" size={13} />
          </button>
        )}
        {children}
        <span className="visually-hidden" aria-live="polite" data-testid="qb-said">
          <span key={said.n}>{said.words}</span>
        </span>
      </div>
    </NodeToolbar>
  );
}

/** What lies over the canvas at its sides, in pixels from the canvas's corner. */
const coversOf = (area: HTMLElement, canvas: DOMRect) =>
  [...area.querySelectorAll<HTMLElement>('[data-occludes]:not([data-occludes="top"]), .react-flow__controls')].map((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left - canvas.left, top: r.top - canvas.top, right: r.right - canvas.left, bottom: r.bottom - canvas.top };
  });

/**
 * The badge in the corner of a box. A button that opens what the box leads to, without a Tab stop of its own: the keyboard has the quick bar
 * and the right-click menu. A double-click still reaches the box.
 */
function Mark({ data, plain, className, title, testId, children }: { data: C4NodeData; plain?: boolean; className?: string; title: string; testId?: string; children: React.ReactNode }) {
  const cls = className ? `drill-mark ${className}` : "drill-mark";
  if (plain || !data.menu)
    return (
      <div className={cls} title={title} data-testid={testId}>
        {children}
      </div>
    );
  const { el } = data;
  const inside = el.childCount ? `, ${el.childCount} inside${data.partial ? `, ${VISIBLE_ONLY}` : ""}` : "";
  return (
    <button
      type="button"
      className={`${cls} nodrag nopan`}
      title={title}
      aria-label={`What ${el.name} leads to${inside}`}
      aria-haspopup="menu"
      tabIndex={-1}
      data-testid={testId ?? `drill-mark-${el.id}`}
      // The press takes the focus from nothing: Escape gives it back to what had it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        // The second click of a double-click that opens the diagram: the menu stays closed.
        if (e.detail > 1 && el.drillKey) return;
        data.onLeads(el.id, e.currentTarget);
      }}
    >
      {children}
    </button>
  );
}

/** A mark of a box: how it is drawn, and what "+2" says of it where the box has no room for it. */
interface BoxMark {
  id: MarkId;
  text: string;
  said: string;
  cls: string;
  /** `always`: beside its words too, not only where it stands for them. */
  icon?: { name: string; size: number; always: boolean };
  attrs: Record<string, string>;
}

/** The marks that a lens shows on a box, in the order in which they are drawn. */
function marksOf(data: C4NodeData): BoxMark[] {
  const { el } = data;
  const has = (s: Section) => data.sections.includes(s);
  const out: BoxMark[] = [];
  if (has("cost") && data.costLabel && !data.overlay) {
    const inside = `with everything inside it${data.partial ? ` (${VISIBLE_ONLY})` : ""}`;
    out.push({ id: "cost", text: data.costLabel, said: `${data.costLabel} ${inside}`, cls: "cost", attrs: { "data-tip": `Monthly cost, ${inside}` } });
  }
  const driving = (el.characteristics ?? []).filter((c) => c.driving).map((c) => c.name);
  if (has("characteristics") && driving.length > 0) {
    const said = `Driving characteristics: ${driving.join(", ")}`;
    const short = driving.length > 2 ? `${driving.slice(0, 2).join(", ")} +${driving.length - 2}` : driving.join(", ");
    out.push({ id: "characteristics", text: `★ ${short}`, said, cls: "subtle", attrs: { title: said } });
  }
  if (has("sensitive") && el.sensitivityLevel) {
    const text = `Sensitive: ${el.sensitivityLevel}`;
    const attrs = { "data-tip": `Data sensitivity: ${el.sensitivityLevel}`, "data-testid": `sensitive-${el.id}` };
    out.push({ id: "sensitive", text, said: text, cls: `sens-${el.sensitivityLevel}`, icon: { name: "lock", size: 11, always: false }, attrs });
  }
  const freq = el.usage.map((u) => u.frequency).sort((a, b) => FREQ_ORDER.indexOf(b) - FREQ_ORDER.indexOf(a))[0];
  if (has("usage") && freq) out.push({ id: "usage", text: `Used ${freq}`, said: `Used ${freq}`, cls: "subtle", attrs: { "data-tip": `How often it is used: ${freq}` } });
  if (has("usage") && data.usedBy > 0) {
    const tip = `Used by ${data.usedBy} elements: a shared resource (a library or a service)`;
    const attrs = { "data-tip": tip, "aria-label": tip, "data-testid": `used-by-${el.id}` };
    out.push({ id: "usedBy", text: `Used by ${data.usedBy}`, said: `Used by ${data.usedBy} elements`, cls: "subtle", attrs });
  }
  if (has("notes") && el.notes) {
    const attrs = { "data-tip": "Has notes: select the box and open Details to read them", "data-testid": `notes-${el.id}` };
    out.push({ id: "notes", text: "Notes", said: "Notes", cls: "subtle", attrs });
  }
  if (has("tradeoffs") && el.tradeoffs.length > 0) {
    const attrs = { "data-tip": el.tradeoffs.map((t) => `${t.kind}: ${t.text}`).join("\n") };
    out.push({ id: "tradeoffs", text: `Tradeoffs ${el.tradeoffs.length}`, said: plural(el.tradeoffs.length, "tradeoff"), cls: "subtle", attrs });
  }
  if (data.contract) {
    const said = badgeWords(data.contract);
    const tip = `${said}: select the box, open Details, then the relationship`;
    const attrs = { "data-tip": tip, "aria-label": said, role: "img", "data-testid": `contract-node-${el.id}`, "data-state": data.contract };
    out.push({ id: "contract", text: "Contract", said, cls: `contract-badge ${data.contract}`, icon: { name: STATE_ICON[data.contract], size: 10, always: true }, attrs });
  }
  if (has("code") && el.codePaths.length > 0 && el.kind !== "file")
    out.push({ id: "code", text: "Code", said: "Linked to code", cls: "subtle", attrs: { "data-tip": `Linked to code: ${el.codePaths.join(", ")}` } });
  return out;
}

/** The marks that a box shows, and "+2" for those it has no room for (boxFit.ts). `edge`: they stand on its lower edge, a mark that warns as its icon. */
function BoxMarks({ id, marks, left, rows, edge }: { id: string; marks: BoxMark[]; left: BoxMark[]; rows: number; edge: boolean }) {
  if (!marks.length && !left.length) return null;
  const more = `${left.length} more: ${left.map((m) => m.said).join(", ")}`;
  /** On the edge a mark is an icon, or stands beside the box. */
  const most = (m: BoxMark): CSSProperties | undefined => {
    const w = edge ? undefined : mostOfMark({ text: m.text, icon: m.icon?.always });
    return w === undefined ? undefined : { maxWidth: `min(100%, ${w}px)` };
  };
  return (
    <div className={edge ? "c4-badges on-edge" : "c4-badges"} style={edge ? undefined : ({ "--rows": rows } as CSSProperties)}>
      {marks.map((m) => (
        <span key={m.id} className={`badge ${m.cls}`} style={most(m)} {...m.attrs}>
          {m.icon && <Icon name={m.icon.name} size={m.icon.size} className={m.icon.always || edge ? undefined : "mark-icon"} />}
          {m.icon?.always ? ` ${m.text}` : m.text}
        </span>
      ))}
      {left.length > 0 && (
        <span className="badge subtle" role="img" aria-label={more} data-tip={more} data-testid={`more-marks-${id}`}>
          {`+${left.length}`}
        </span>
      )}
    </div>
  );
}

/**
 * What holds the lights on the lines of the selected box (`edge-lights` in Canvas.tsx): one <svg> for all of them, which the browser keeps as a layer of
 * its own, so that with each frame only the lights are drawn again, and no line and no box.
 */
export const EdgeLights = createContext<SVGSVGElement | null>(null);
function EdgeLight({ path, stroke, back }: { path: string; stroke: string; back: boolean }) {
  const lights = useContext(EdgeLights);
  return lights && createPortal(<path d={path} className={back ? "edge-glow back" : "edge-glow"} style={{ stroke }} />, lights);
}

const OPEN_HINT = "Double-click to open the connector detail";
/**
 * The label is not seen: the diagram is far (`DetailLevel` in Canvas.tsx), where only a few labels stay (canvas.css). Its place still takes a click, and
 * it cannot be dragged by accident. Asked when something happens, so that no line is drawn again for it.
 */
const isUnseen = (label: Element) => label.matches('.canvas[data-detail="far"] .edge-label:not(.current, .selected, .keyed, .focus-in, .focus-out, .focus-both)');

/** How long a click on a selected name waits for a second click before it renames (ms): longer than the usual double-click time. */
const RENAME_WAIT = 600;
const LATE_DOUBLE = 1500;

export function C4Node({ data, selected, dragging, isConnectable }: NodeProps<C4NodeType>) {
  const { el, overlay, w, h } = data;
  const colours = useColours();
  const resizeFrom = useRef<Rect4>({ x: 0, y: 0, width: w, height: h });
  const [renaming, setRenaming] = useState(false);
  const renameTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(renameTimer.current), []);
  // When the timer opened the rename field (not a double-click or F2): a double-click that is slower than RENAME_WAIT
  // (the OS double-click speed is not known) arrives on the field. Within LATE_DOUBLE of the opening, with nothing typed, it closes the field.
  const timerOpenedAt = useRef(0);
  // A pending rename is dropped when the box stops being selected, joins a multi-selection, or a drag starts.
  useEffect(() => {
    if (!selected || data.multi || dragging) window.clearTimeout(renameTimer.current);
  }, [selected, data.multi, dragging]);
  const { onNaming } = data;
  useEffect(() => {
    if (!renaming) return;
    onNaming(el.id, true);
    return () => onNaming(el.id, false);
  }, [renaming, onNaming, el.id]);
  const isModel = MODEL_KINDS.has(el.kind);
  const act = isModel && data.editable ? data.actions : null;
  // Start renaming once when asked (a new box, or F2); later re-renders must not reopen it.
  const canRename = !!act;
  useEffect(() => {
    if (data.renameNow && canRename) {
      setRenaming(true);
      data.onRenameStarted();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.renameNow]);
  const look = boxLook(el, { colourful: data.colourful, accent: data.accent, overlayColor: overlay?.color }, colours);
  const { type, outline, stroke } = look;
  // On a colour that a person set, or that an overlay or a pipeline gives, a logo stands on a tile.
  const onFill = !!(overlay?.color || colourOf(el.style?.fill) || (data.colourful && data.accent));
  const fs = el.style?.fontSize ?? 14;
  const isPerson = el.kind === "person";
  const techs = data.showTechnology && el.technologies?.length ? el.technologies : [];
  const kind = typeLabel(el);
  const more = el.kind === "stage" && el.linkedElementName ? `→ ${el.linkedElementName}` : el.kind === "file" && el.lineCount != null ? plural(el.lineCount, "line") : "";
  const description = data.showDescriptions ? el.description : "";
  const marks = marksOf(data);
  /** Its badge "3 inside" stands in the upper left corner. */
  const inside = el.drillKey ? el.childCount : 0;
  // What fits into the box close up, and the sizes of its texts where the diagram is zoomed out (`data-detail`). Worked out again only when one of its texts changes.
  const said = JSON.stringify([techs, marks.map((m) => [m.id, m.text])]);
  const { fit, sizes } = useMemo(() => {
    const room = roomIn(outline ? type : isPerson ? "person" : "box", w, h);
    // Large letters keep a little more air.
    const air = isPerson ? 0 : 4;
    const texts = { name: el.name, size: fs, symbol: !isPerson };
    return {
      fit: boxFit(
        { ...texts, description, more: !!more, kind, technologies: techs, marks: marks.map((m) => ({ id: m.id, text: m.text, icon: m.icon?.always })) },
        room,
        inside ? cornerOf(inside) : undefined,
      ),
      sizes: detailSizes({ ...texts, second: techs.length ? techWidth(techs) : textWidth(kind, 1), w: room.w, h: room.h - air, spare: room.spare * 2 + air }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [el.name, fs, isPerson, description, !more, kind, said, outline, type, w, h, inside]);
  const ofVisible = data.partial ? ` (${VISIBLE_ONLY})` : "";
  // What hovering a box says: kind and symbol, technology and a short description, then what a double-click or a click does.
  const symbol = el.kind !== "person" && el.archType ? data.archTypes.find((a) => a.id === el.archType)?.label : undefined;
  const symbolName = symbol ?? (type === "person" ? "Person" : KIND_LABEL[el.kind]);
  const hint = !act
    ? el.drillKey
      ? "Double-click to open the next level"
      : ""
    : selected
      ? "Press F2 to rename, or click the name close up"
      : el.drillKey
        ? "Double-click to open the next level; select, then press F2 to rename"
        : "Double-click to rename";
  const tip =
    [
      el.name.length > 28 ? el.name : "",
      [typeLabel(el), symbol && el.archType !== "box" ? symbol : ""].filter(Boolean).join(" · "),
      el.technologies?.length ? el.technologies.join(", ") : "",
      el.description ? brief(el.description) : "",
      hint,
    ]
      .filter(Boolean)
      .join("\n") || undefined;
  const cls = [
    "c4-node",
    "nokey", // Shift+click (or Ctrl/Cmd+click) on a box toggles it in the selection instead of starting a selection box
    `kind-${el.kind}`,
    outline ? "outline" : "card",
    selected ? "selected" : "",
    data.flowActive ? "flow-active" : "",
    data.dimmed ? "dimmed" : "",
    data.focus ?? "",
    data.focused ? "focused" : "",
    overlay && !overlay.color && !overlay.lit ? "no-value" : "",
    el.external ? "external" : "",
    el.outside ? "outside" : "",
    el.ghost ? "ghost" : "",
    look.byHand ? "on-own-fill" : "",
    sizes.second === null ? "name-only" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const style = {
    color: look.text,
    width: w,
    height: h,
    "--name-middle": `${sizes.middle.size}px`,
    "--lines-middle": sizes.middle.lines,
    "--width-middle": `${sizes.middle.width}px`,
    "--second-middle": `${sizes.second ?? 0}px`,
    "--name-far": `${sizes.far.size}px`,
    "--lines-far": sizes.far.lines,
    "--lines-near": fit.nameLines,
    "--width-near": fit.nameWidth ? `${fit.nameWidth}px` : "100%",
    ...(outline && footOf(type, h) && { "--foot": `${footOf(type, h)}px` }),
    ...(look.quiet && { "--on-fill": look.quiet }),
  } as CSSProperties;
  const boxMarks = <BoxMarks id={el.id} marks={marks.filter((m) => fit.marks.includes(m.id))} left={marks.filter((m) => fit.left.includes(m.id))} rows={fit.rows} edge={fit.onEdge} />;
  return (
    <div className={cls} style={style} data-testid={`node-${el.id}`} data-change={el.change} data-shape={type} data-tip={tip}>
      {outline ? (
        <Shape type={type} w={w} h={h} s={look} />
      ) : (
        <div className="card-bg" style={{ background: look.fill, borderColor: stroke, borderWidth: look.strokeWidth, borderStyle: look.dash ? "dashed" : "solid" }} />
      )}
      {el.kind === "person" && (
        <div className="person-badge" style={{ borderColor: stroke }} data-tip="Person">
          <Icon name="person" size={14} />
        </div>
      )}
      {el.drillKey && el.childCount > 0 && (
        <Mark data={data} title={`${el.childCount} inside${ofVisible}; double-click to open`}>
          <Icon name="search" size={11} /> {el.childCount}
        </Mark>
      )}
      {el.drillKey && el.childCount === 0 && (
        <Mark
          data={data}
          plain={!data.more}
          className="open-mark"
          title={el.kind === "component" ? "Double-click to open its code" : "Nothing inside yet; double-click to open and add"}
          testId={`open-mark-${el.id}`}
        >
          <Icon name="search" size={11} /> open
        </Mark>
      )}
      {!el.drillKey && data.more && (
        <Mark data={data} className={`open-mark leads-mark${isPerson && w < NARROW_PERSON ? " brief" : ""}`} title={`What ${el.name} leads to`} testId={`leads-mark-${el.id}`}>
          <Icon name="forward" size={11} /> leads to
        </Mark>
      )}
      {data.comments && data.comments.open > 0 && (
        <button
          className={`comment-pin ck-${pinKind(data.comments)}`}
          onClick={(e) => {
            e.stopPropagation();
            data.onComments(el.id);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          title={`${pinSummary(data.comments)}. Click to read.`}
          aria-label={`${data.comments.open} open comments`}
          data-testid={`comments-${el.id}`}
        >
          <Icon name="comment" size={11} /> {data.comments.open}
        </button>
      )}
      {data.hiddenLinks && (
        <span className="hidden-links" role="img" aria-label={HIDDEN_LINKS} data-tip={HIDDEN_LINKS} data-testid={`hidden-links-${el.id}`}>
          <Icon name="eyeOff" size={12} />
        </span>
      )}
      {data.testing && <NodeTestingBadges id={el.id} mark={data.testing} />}
      {overlay && (
        <div
          className={`ov-chip${overlay.color ? "" : " none"}`}
          data-testid={`badge-${el.id}`}
          title={`${overlay.group}: ${overlay.title ?? overlay.value ?? "no value"}`}
          {...(overlay.spoken ? { role: "img", "aria-label": overlay.spoken } : {})}
        >
          {overlay.color && <span className="dot" style={{ background: overlay.color }} />}
          {overlay.technologies ? (
            <span className="truncate">
              <Technologies names={overlay.technologies} />
            </span>
          ) : (
            overlay.chip
          )}
        </div>
      )}
      {data.status && (
        <span className={`status-pill ${data.status}`} title={STATUS_SENTENCE[data.status]} data-testid={`status-${el.id}`}>
          <Icon name={STATUS_ICON[data.status]} size={10} /> {STATUS_WORD[data.status]}
        </span>
      )}
      <div className="c4-content" style={{ paddingTop: fit.top, paddingBottom: fit.bottom, paddingLeft: fit.sideLeft, paddingRight: fit.sideRight }}>
        <div className="c4-title">
          {el.kind !== "person" && (
            <span className="c4-icon" style={{ color: look.icon }} data-tip={symbolName}>
              <Icon name={iconFor(el.kind, el.archType)} size={Math.round(fs + 2)} />
            </span>
          )}
          {renaming && act ? (
            <InlineName
              value={el.name}
              fontSize={fs}
              onDouble={(untouched) => {
                const late = Date.now() - timerOpenedAt.current < LATE_DOUBLE;
                if (!late || !untouched || !el.drillKey) return false;
                setRenaming(false);
                return true;
              }}
              onDone={(v) => {
                timerOpenedAt.current = 0;
                setRenaming(false);
                if (v) act.rename(el.id, v);
                else act.keepId(el.id);
              }}
            />
          ) : (
            <span
              className="c4-name"
              style={{ fontSize: fs }}
              onClick={(e) => {
                // Clicking the name of a box that is already selected renames it, unless the click
                // turns out to be part of a double-click (which opens the box, or renames on a box with nothing inside).
                // A second click (`detail` 2 or more) cancels the pending rename; the wait covers a slow double-click.
                // Far, the name fills the box, and a click on it only selects the box.
                window.clearTimeout(renameTimer.current);
                if (!act || !selected || data.multi || e.detail > 1 || e.currentTarget.closest('.canvas[data-detail="far"]')) return;
                renameTimer.current = window.setTimeout(() => {
                  timerOpenedAt.current = Date.now();
                  setRenaming(true);
                }, RENAME_WAIT);
              }}
              onDoubleClick={(e) => {
                window.clearTimeout(renameTimer.current);
                // Double-click opens a box that has a diagram inside; otherwise it renames.
                if (!act || el.drillKey) return;
                e.stopPropagation();
                setRenaming(true);
              }}
            >
              {el.name}
            </span>
          )}
        </div>
        {description && (
          <div className={`c4-desc${fit.descLines ? "" : " no-room"}`} style={{ fontSize: descSize(fs), WebkitLineClamp: fit.descLines || 1 }}>
            {description}
          </div>
        )}
        {more && <div className={`c4-type c4-more${fit.more ? "" : " no-room"}`}>{more}</div>}
        <div className={`c4-type${fit.kind ? "" : " no-room"}`} style={{ fontSize: kindSize(fs) }}>
          <span className={techs.length ? `c4-kind${fit.kindWord ? "" : " no-room"}` : undefined}>
            {kind}
            {techs.length > 0 && " "}
          </span>
          {techs.length > 0 && (
            <span className="c4-tech">
              <span className={`c4-kind${fit.kindWord ? "" : " no-room"}`}>· </span>
              <Technologies names={techs} onFill={onFill} />
            </span>
          )}
        </div>
        {!fit.onEdge && boxMarks}
      </div>
      {fit.onEdge && boxMarks}
      {act && (
        <QuickBar visible={selected && !renaming && !data.multi}>
          <button className="ghost icon" onClick={() => setRenaming(true)} title="Rename (or double-click the name)" aria-label="Rename" data-testid="qb-rename">
            ✎
          </button>
          {el.kind !== "person" && (
            <select value={el.archType || "box"} onChange={(e) => act.setArchType(el.id, e.target.value)} title="Symbol" aria-label="Symbol" data-testid="qb-symbol">
              {data.archTypes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          )}
          {el.drillKey && (
            <button className="ghost" onClick={() => act.open(el.drillKey!)} title="Open what is inside" data-testid="qb-open">
              <Icon name="search" size={13} /> Open
            </button>
          )}
          {data.more && (
            <button className="ghost" onClick={(e) => data.onLeads(el.id, e.currentTarget)} aria-haspopup="menu" data-testid="qb-leads">
              <Icon name="forward" size={13} /> Leads to
            </button>
          )}
          <button className="ghost icon" onClick={() => act.duplicate(el.id)} title="Duplicate (Ctrl/Cmd+D)" aria-label="Duplicate" data-testid="qb-duplicate">
            ⧉
          </button>
          <button className="ghost icon danger-text" onClick={() => act.remove(el.id)} title="Delete" aria-label="Delete" data-testid="qb-delete">
            <Icon name="close" size={14} />
          </button>
        </QuickBar>
      )}
      <NodeResizer
        isVisible={selected && data.editable && !data.multi}
        minWidth={120}
        minHeight={60}
        lineClassName="resize-line"
        handleClassName="resize-handle"
        onResizeStart={(_, p) => (resizeFrom.current = p)}
        onResize={(_, p) => data.onResize(el.id, p, resizeFrom.current)}
        onResizeEnd={(_, p) => data.onResizeEnd(el.id, p, resizeFrom.current)}
      />
      {(["t", "r", "b", "l"] as const).map((id) => (
        <Handle
          key={id}
          id={id}
          type="source"
          position={{ t: Position.Top, r: Position.Right, b: Position.Bottom, l: Position.Left }[id]}
          className={`connect-handle h-${id}`}
          isConnectable={isConnectable}
        />
      ))}
    </div>
  );
}

export type BoundaryData = { name: string; kind: string; description: string; width: number; height: number };
export type BoundaryNodeType = Node<BoundaryData, "boundary">;

export function BoundaryNode({ data }: NodeProps<BoundaryNodeType>) {
  return (
    <div className="boundary" style={{ width: data.width, height: data.height }} data-testid="boundary">
      <div className="boundary-label">
        <Icon name={data.kind === "container" ? "container" : "system"} size={12} /> <span title={data.name}>{data.name}</span>
      </div>
      <div className="boundary-foot">
        {data.description && <div>{data.description}</div>}
        <div>{KIND_LABEL[data.kind as keyof typeof KIND_LABEL]}</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ edges

export type R = { x: number; y: number; w: number; h: number };

function rectOf(n: InternalNode): R {
  const w = n.measured.width ?? n.width ?? NODE_W;
  const h = n.measured.height ?? n.height ?? NODE_H;
  return { x: n.internals.positionAbsolute.x, y: n.internals.positionAbsolute.y, w, h };
}
const centerOf = (r: R): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Where the line from the centre of `r` towards `to` leaves the rectangle. */
function borderPoint(r: R, to: Pt): Pt {
  const c = centerOf(r);
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const s = Math.min(r.w / 2 / Math.abs(dx || 1e-9), r.h / 2 / Math.abs(dy || 1e-9));
  return { x: c.x + dx * s, y: c.y + dy * s };
}

const anchorPoint = (r: R, a: Pt): Pt => ({ x: r.x + a.x * r.w, y: r.y + a.y * r.h });

/** Nearest point on the rectangle's border to `p`, as fractions of the rectangle. */
function toAnchor(r: R, p: Pt): Pt {
  const x = Math.min(Math.max(p.x, r.x), r.x + r.w);
  const y = Math.min(Math.max(p.y, r.y), r.y + r.h);
  const d = [x - r.x, r.x + r.w - x, y - r.y, r.y + r.h - y];
  const m = Math.min(...d);
  let fx = (x - r.x) / r.w;
  let fy = (y - r.y) / r.h;
  if (m === d[0]) fx = 0;
  else if (m === d[1]) fx = 1;
  else if (m === d[2]) fy = 0;
  else fy = 1;
  const snap = (v: number) => (Math.abs(v - 0.5) < 0.04 ? 0.5 : Math.round(v * 1000) / 1000);
  return { x: snap(fx), y: snap(fy) };
}

type Poly = Pt[];
const lengthOf = (pts: Poly) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0);

export function pointAlong(pts: Poly, t: number): { p: Pt; nx: number; ny: number } {
  const total = lengthOf(pts) || 1;
  let want = Math.min(Math.max(t, 0), 1) * total;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (want <= seg || i === pts.length - 1) {
      const k = seg ? Math.min(want / seg, 1) : 0;
      const dx = pts[i].x - pts[i - 1].x;
      const dy = pts[i].y - pts[i - 1].y;
      const len = Math.hypot(dx, dy) || 1;
      return { p: { x: pts[i - 1].x + dx * k, y: pts[i - 1].y + dy * k }, nx: -dy / len, ny: dx / len };
    }
    want -= seg;
  }
  return { p: pts[0], nx: 0, ny: 1 };
}

/** Parameter t (0..1 along the polyline) and signed distance of the polyline's nearest point to `q`. */
function project(pts: Poly, q: Pt): { t: number; dist: number } {
  const total = lengthOf(pts) || 1;
  let best = { t: 0.5, dist: 0, d2: Infinity };
  let walked = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const seg = Math.hypot(dx, dy) || 1;
    const k = Math.min(Math.max(((q.x - a.x) * dx + (q.y - a.y) * dy) / (seg * seg), 0), 1);
    const px = a.x + dx * k;
    const py = a.y + dy * k;
    const d2 = (q.x - px) ** 2 + (q.y - py) ** 2;
    if (d2 < best.d2) {
      const side = Math.sign((q.x - px) * -dy + (q.y - py) * dx) || 1;
      best = { t: (walked + seg * k) / total, dist: side * Math.sqrt(d2), d2 };
    }
    walked += seg;
  }
  return { t: best.t, dist: best.dist };
}

/** What the title of a line, and its name for a screen reader, begin with while its box is selected. */
export const FOCUS_WORDS: Record<LineFocus, string> = { in: "In: ", out: "Out: ", both: "In and out: ", faded: "" };

export type C4EdgeData = {
  label: string;
  technologies: string[];
  kind: string;
  derived: boolean;
  offset: number; // perpendicular offset for parallel edges
  /** Planned line ends for right-angle lines (computed for the whole diagram, not saved). */
  ports?: PortPair;
  /** The planned route of a right-angle line, and where its label sits when `layout.labelT` is not set (both from the whole diagram). */
  route?: Pt[];
  labelT?: number;
  /** Every box of the diagram (one array shared by all lines; `orthoRoute` skips the line's own two), for routes recomputed while dragging. */
  obstacles?: Box[];
  highlight: "current" | "past" | null;
  response: boolean;
  dimmed: boolean;
  /** While one box is selected: the direction of this line, or "faded". The app's own mark: not in a picture. */
  focus?: LineFocus | null;
  testId: string;
  style: Style;
  layout: EdgeLayout;
  /** The diagram's default line shape, for a line with no shape of its own (null: rounded right angles). */
  defaultRouting: EdgeLayout["routing"] | null;
  sensitivityLevel: string | null;
  hasNotes: boolean;
  stageCount: number;
  /** The condition chip of the line ("" for none; "N conditions" for several) and its full text, the chip's title. */
  chip?: string;
  chipTitle?: string;
  /** A flow step that the variant compared with does not have. */
  variantOnly?: boolean;
  /** The line has the keyboard: far out it then shows its label, as a selected one does. */
  keyed?: boolean;
  /** The numbers of its steps in a flow ("2, 5"): what is left of the label far out. */
  steps?: string;
  /** Open comment threads about the relationship, and whether one is a question. */
  comments: CommentCount | null;
  /** System testing mode: the marks of this line. */
  testing?: EdgeMark | null;
  /** While the line has marks of the testing mode: the line without them, for a downloaded picture. */
  untested?: Edge;
  /** It uses a contract that changed since it was checked; the badge is a button that opens the Contract section. */
  contract: ContractMarkKind | null;
  /** The two boxes of a line with a badge ("Web to Payments"), so that each badge has its own name. */
  contractEnds: string;
  onContract(id: string): void;
  hasDetail: boolean;
  editable: boolean;
  /** Only in the compared version (drawn faded, dotted). */
  ghost?: boolean;
  /** Colour by change, when the Changes overlay is on. */
  changeColor?: string | null;
  /** The colour the line has by itself (its connection kind, or its pipeline's hue), and a pattern that goes with it. */
  auto?: { color: string; dash?: string; group: string } | null;
  onGeom(id: string, layout: EdgeLayout): void;
  onSelect(id: string): void;
  onOpen(id: string): void;
  /** Asked in a double-click: this line was selected already when the first of its two presses came. */
  doubleClickBeganSelected(id: string): boolean;
  /** Right-click on the label (drawn in its own layer, so the line's own handler does not see it). */
  onContextMenu(id: string, client: Pt): void;
};

/**
 * Where a line that is not a right-angle line is drawn: its two ends on the box borders (towards the bend point, or towards the
 * middle shifted sideways for parallel lines), the sampled polyline and the SVG path. `flip` is 1 when source < target by id.
 * For right-angle lines only `p1`/`p2` (the centre-aimed ends) are meaningful; the route comes from the planner.
 */
export function lineShape(rs: R, rt: R, L: EdgeLayout, routing: NonNullable<EdgeLayout["routing"]>, flip: 1 | -1, offset: number): { p1: Pt; p2: Pt; pts: Pt[]; path: string } {
  const cs = centerOf(rs);
  const ct = centerOf(rt);
  const len = Math.hypot(ct.x - cs.x, ct.y - cs.y) || 1;
  const nx = (-(ct.y - cs.y) / len) * flip;
  const ny = ((ct.x - cs.x) / len) * flip;
  const parallel = { x: (cs.x + ct.x) / 2 + nx * offset, y: (cs.y + ct.y) / 2 + ny * offset };
  const aim = L.control ?? parallel;
  const p1 = L.sourceAnchor ? anchorPoint(rs, L.sourceAnchor) : borderPoint(rs, aim);
  const p2 = L.targetAnchor ? anchorPoint(rt, L.targetAnchor) : borderPoint(rt, aim);
  // A straight line with corners set by hand is a polyline through them (its ends aim at the nearest corner).
  const corners = routing === "straight" ? layoutPoints(L) : undefined;
  if (corners) {
    const a = L.sourceAnchor ? anchorPoint(rs, L.sourceAnchor) : borderPoint(rs, corners[0]);
    const z = L.targetAnchor ? anchorPoint(rt, L.targetAnchor) : borderPoint(rt, corners[corners.length - 1]);
    const pts = [a, ...corners, z];
    return { p1: a, p2: z, pts, path: `M ${pts.map((p) => `${p.x} ${p.y}`).join(" L ")}` };
  }
  if (routing === "smooth") {
    // S-curve that leaves and enters the boxes square to their sides (cubic Bezier).
    const o1 = outward(L.sourceAnchor, p1, p2);
    const o2 = outward(L.targetAnchor, p2, p1);
    const k = Math.max(40, Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.4);
    const c1 = { x: p1.x + o1.x * k, y: p1.y + o1.y * k };
    const c2 = { x: p2.x + o2.x * k, y: p2.y + o2.y * k };
    const pts = Array.from({ length: 33 }, (_, i) => {
      const u = i / 32;
      const m = 1 - u;
      return {
        x: m ** 3 * p1.x + 3 * m * m * u * c1.x + 3 * m * u * u * c2.x + u ** 3 * p2.x,
        y: m ** 3 * p1.y + 3 * m * m * u * c1.y + 3 * m * u * u * c2.y + u ** 3 * p2.y,
      };
    });
    return { p1, p2, pts, path: `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${p2.x} ${p2.y}` };
  }
  if (routing === "curved") {
    const c = { x: 2 * aim.x - (p1.x + p2.x) / 2, y: 2 * aim.y - (p1.y + p2.y) / 2 };
    const pts = Array.from({ length: 25 }, (_, i) => {
      const u = i / 24;
      return { x: (1 - u) ** 2 * p1.x + 2 * (1 - u) * u * c.x + u * u * p2.x, y: (1 - u) ** 2 * p1.y + 2 * (1 - u) * u * c.y + u * u * p2.y };
    });
    return { p1, p2, pts, path: `M ${p1.x} ${p1.y} Q ${c.x} ${c.y} ${p2.x} ${p2.y}` };
  }
  return { p1, p2, pts: [p1, p2], path: `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}` };
}

type Drag =
  | { kind: "source" | "target" | "bend"; value: Pt }
  | { kind: "label"; value: { t: number; offset: number } }
  /** The whole route of a right-angle line while one of its pieces is dragged. */
  | { kind: "segment"; value: Pt[] }
  /** The corners of a straight line while one of them is dragged. */
  | { kind: "points"; value: Pt[] };

/** Where a press on the line or a grip started, and the shape then (a drag starts only once the pointer has moved a little). */
type DragStart = { kind: Drag["kind"]; at: Pt; moved: boolean; route?: Pt[]; index?: number; ends?: { source: RouteEnd; target: RouteEnd }; bend?: Pt; points?: Pt[]; t?: number };

/** A piece of a right-angle line shorter than this (px) gets no handle of its own; the line itself can still be grabbed there. */
const MIN_HANDLE_PIECE = 28;

/** The pointer moves this far (screen px) before a press counts as a drag (a click only selects). */
const DRAG_START = 3;
const round1 = (p: Pt): Pt => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });

/** The exact fraction of a box a point on its border is at: a hand-set anchor that keeps a snapped end exactly where it was put. */
function anchorAt(r: R, p: Pt): Pt {
  const a = toAnchor(r, p);
  const fx = Math.round(Math.min(Math.max((p.x - r.x) / r.w, 0), 1) * 1e4) / 1e4;
  const fy = Math.round(Math.min(Math.max((p.y - r.y) / r.h, 0), 1) * 1e4) / 1e4;
  return a.x === 0 || a.x === 1 ? { x: a.x, y: fy } : { x: fx, y: a.y };
}

/** The corners set by hand on a line (`EdgeLayout.points`), when they are usable (a file edited by hand may hold anything). */
export function layoutPoints(L: EdgeLayout): Pt[] | undefined {
  const p: unknown = L.points;
  return Array.isArray(p) && p.length > 0 && p.every((q) => !!q && Number.isFinite(q.x) && Number.isFinite(q.y)) ? (p as Pt[]) : undefined;
}

/** Index of the piece of a polyline nearest to `q`. */
function nearestPiece(pts: Poly, q: Pt): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    const k = Math.min(Math.max(((q.x - a.x) * dx + (q.y - a.y) * dy) / len2, 0), 1);
    const d = Math.hypot(q.x - (a.x + dx * k), q.y - (a.y + dy * k));
    if (d < bestD) [best, bestD] = [i - 1, d];
  }
  return best;
}

export function C4Edge({ id, source, target, data, selected, markerEnd, markerStart }: EdgeProps & { data?: C4EdgeData }) {
  const colours = useColours();
  const s = useInternalNode(source);
  const t = useInternalNode(target);
  const rf = useReactFlow();
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const startRef = useRef<DragStart | null>(null);
  /** This render's move and end, for the window listeners a drag adds (see capture). */
  const live = useRef<{ move(e: { clientX: number; clientY: number }): void; end(): void }>({ move: () => {}, end: () => {} });
  // The label's drawn size (canvas units: offset sizes ignore the zoom), so piece handles keep clear of it. Measured only while the line has handles:
  // what another label shows can change with the zoom, and that must not draw its line again.
  const [labelDrawn, setLabelDrawn] = useState<{ w: number; h: number } | null>(null);
  const measureLabel = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const measure = () => setLabelDrawn((cur) => (cur && cur.w === el.offsetWidth && cur.h === el.offsetHeight ? cur : { w: el.offsetWidth, h: el.offsetHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (!s || !t || !data) return null;

  const L: EdgeLayout = { ...data.layout };
  if (drag?.kind === "source") L.sourceAnchor = drag.value;
  if (drag?.kind === "target") L.targetAnchor = drag.value;
  if (drag?.kind === "bend") L.control = drag.value;
  if (drag?.kind === "label") L.labelT = drag.value.t;
  if (drag?.kind === "points") L.points = drag.value;
  const manualPts = layoutPoints(L);
  if (!manualPts) delete L.points;

  const rs = rectOf(s);
  const rt = rectOf(t);
  const cs = centerOf(rs);
  const ct = centerOf(rt);
  const routing = L.routing ?? data.defaultRouting ?? "rounded";
  const rightAngles = routing === "orthogonal" || routing === "rounded";
  const flip = source < target ? 1 : -1;
  const shape = lineShape(rs, rt, L, routing, flip, data.offset);
  const { p1, p2 } = shape;

  // The planned ports spread the line ends along the box sides; a grip being dragged overrides its own end.
  const port = (r: R, anchor: Pt | undefined, planned: Port | undefined, other: Pt, dragging: boolean): Port => {
    if (anchor && (dragging || !planned)) return { ...anchorPoint(r, anchor), side: sideOfAnchor(anchor) };
    if (planned) return planned;
    const p = borderPoint(r, other);
    return { ...p, side: sideOfAnchor(toAnchor(r, p)) };
  };
  /** The route of a right-angle line with layout `lay`: the diagram-wide route, unless an end or the bend is being dragged (then it follows the pointer, through the hand-set points if there are any). */
  const routeFor = (lay: EdgeLayout, moving: Drag["kind"] | null): { pts: Pt[]; ends: { source: Port; target: Port } } => {
    if (data.route && data.ports && (!moving || moving === "label" || moving === "segment")) return { pts: data.route, ends: data.ports };
    const own = layoutPoints(lay);
    const man = own ? routeThrough(rs, rt, own, lay.sourceAnchor, lay.targetAnchor) : null;
    if (man) return { pts: man.pts, ends: { source: man.source, target: man.target } };
    const src = port(rs, lay.sourceAnchor, data.ports?.source, lay.control ?? ct, moving === "source");
    const dst = port(rt, lay.targetAnchor, data.ports?.target, lay.control ?? cs, moving === "target");
    return { pts: orthoRoute(src, dst, rs, rt, lay.control, data.obstacles), ends: { source: src, target: dst } };
  };

  let pts: Poly;
  let path: string;
  let ends: { source: Port; target: Port } | null = null;
  if (rightAngles) {
    const r = routeFor(L, drag?.kind ?? null);
    pts = drag?.kind === "segment" ? drag.value : r.pts;
    ends = r.ends;
    path = routing === "rounded" ? roundedPath(pts) : `M ${pts.map((p) => `${p.x} ${p.y}`).join(" L ")}`;
  } else {
    pts = shape.pts;
    path = shape.path;
  }

  // A label slides along its line only; it never leaves it (labelOffset saved by older versions is ignored).
  const lt = Math.min(0.95, Math.max(0.05, L.labelT ?? (rightAngles ? (data.labelT ?? defaultLabelT(pts)) : 0.5)));
  const at = pointAlong(pts, lt);
  const lx = at.p.x;
  const ly = at.p.y;
  // The label's box as drawn, or as the planner estimates it before it is drawn (handleBesideLabel).
  const labelSize =
    labelDrawn ?? estimateLabelSize({ text: data.label, technologies: data.technologies, badges: [], chip: data.chip, fontSize: data.style.fontSize ? data.style.fontSize - 2 : undefined });
  // The grip sits on the bend point when there is one, so it does not jump when released.
  const bend = L.control ?? pointAlong(pts, 0.5).p;

  const cls = [
    "c4-edge",
    data.derived ? "derived" : "",
    selected ? "selected" : "",
    data.highlight ?? "",
    data.dimmed ? "dimmed" : "",
    data.focus ? (data.focus === "faded" ? "faded" : `focus-${data.focus}`) : "",
    data.ghost ? "ghost" : "",
    data.variantOnly ? "variant-only" : "",
  ]
    .filter(Boolean)
    .join(" ");

  /** A dragged end, snapped so the line is straight when it nearly is (feature: a line a few px from straight becomes straight). */
  const snapEnd = (kind: "source" | "target", p: Pt): Pt => {
    const r = kind === "source" ? rs : rt;
    const key = kind === "source" ? "sourceAnchor" : "targetAnchor";
    let a = toAnchor(r, p);
    const lay: EdgeLayout = { ...data.layout, [key]: a };
    if (rightAngles) {
      const trial = routeFor(lay, kind);
      const end = (w: "source" | "target"): RouteEnd => ({ box: w === "source" ? rs : rt, side: trial.ends[w].side, fixed: w !== kind });
      const straight = straightenJogs(trial.pts, { source: end("source"), target: end("target"), obstacles: data.obstacles, moveInner: false });
      const [was, now] = kind === "source" ? [trial.pts[0], straight[0]] : [trial.pts[trial.pts.length - 1], straight[straight.length - 1]];
      if (now && was && (now.x !== was.x || now.y !== was.y)) a = anchorAt(r, now);
    } else if (routing === "straight") {
      const sh = lineShape(rs, rt, lay, routing, flip, data.offset).pts;
      const [mine, near] = kind === "source" ? [sh[0], sh[1]] : [sh[sh.length - 1], sh[sh.length - 2]];
      const q = snapAxis(mine, near);
      const side = sideOfAnchor(a);
      const onSide = side === "left" || side === "right" ? q.x === mine.x && q.y >= r.y && q.y <= r.y + r.h : q.y === mine.y && q.x >= r.x && q.x <= r.x + r.w;
      if (onSide && (q.x !== mine.x || q.y !== mine.y)) a = anchorAt(r, q);
    }
    return a;
  };
  /** A dragged bend of a curved line, put on the straight line between the ends when it is that close. */
  const snapBend = (c: Pt): Pt => {
    if (routing !== "curved") return c;
    const sh = lineShape(rs, rt, { ...L, control: c }, routing, flip, data.offset);
    const dx = sh.p2.x - sh.p1.x;
    const dy = sh.p2.y - sh.p1.y;
    const len2 = dx * dx + dy * dy;
    if (!len2) return c;
    const k = ((c.x - sh.p1.x) * dx + (c.y - sh.p1.y) * dy) / len2;
    const q = { x: sh.p1.x + dx * k, y: sh.p1.y + dy * k };
    return k > 0 && k < 1 && Math.hypot(c.x - q.x, c.y - q.y) <= STRAIGHT_TOLERANCE ? q : c;
  };
  /** A dragged corner of a straight line, made exactly horizontal or vertical to its neighbours when it nearly is (an end with no anchor counts from its box's middle). */
  const snapCorner = (list: Pt[], k: number, p: Pt): Pt => {
    const before = k > 0 ? list[k - 1] : L.sourceAnchor ? anchorPoint(rs, L.sourceAnchor) : cs;
    const after = k < list.length - 1 ? list[k + 1] : L.targetAnchor ? anchorPoint(rt, L.targetAnchor) : ct;
    return snapAxis(snapAxis(p, before), after);
  };

  const flowPoint = (e: { clientX: number; clientY: number }): Pt => rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
  /** Take the pointer for a drag (only the main button: a right-click opens the menu instead). */
  const capture = (e: React.PointerEvent): boolean => {
    if (!data.editable || e.button !== 0) return false;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    // The grip may be drawn again under another key while it is dragged (a piece handle, when the line gains corners),
    // which drops the pointer capture; the window still sees the moves and the release, so the drag always finishes.
    const id0 = e.pointerId;
    const onMove = (ev: PointerEvent) => ev.pointerId === id0 && live.current.move(ev);
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== id0) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      live.current.end();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    data.onSelect(id);
    return true;
  };
  const begin = (kind: "source" | "target" | "bend" | "label") => (e: React.PointerEvent) => {
    if (!capture(e)) return;
    startRef.current = { kind, at: flowPoint(e), moved: false, bend, t: lt };
  };
  const endsNow = (): { source: RouteEnd; target: RouteEnd } | undefined =>
    ends ? { source: { box: rs, side: ends.source.side, fixed: !!L.sourceAnchor }, target: { box: rt, side: ends.target.side, fixed: !!L.targetAnchor } } : undefined;
  /** A press on piece `i` of a right-angle line (its handle, or the line itself): drag that piece. */
  const grabPiece = (i: number) => (e: React.PointerEvent) => {
    if (!capture(e)) return;
    startRef.current = { kind: "segment", at: flowPoint(e), moved: false, route: pts.map((p) => ({ ...p })), index: i, ends: endsNow() };
  };
  /** A press on a straight or curved line (not on a grip): a straight line gets a new corner there, a curved one bends from there. */
  const grabLine = (e: React.PointerEvent) => {
    if (!capture(e)) return;
    const p = flowPoint(e);
    if (routing === "straight") {
      const j = nearestPiece(pts, p);
      const list = [...(manualPts ?? [])];
      list.splice(j, 0, p);
      startRef.current = { kind: "points", at: p, moved: false, points: list, index: j };
    } else startRef.current = { kind: "bend", at: p, moved: false, bend };
  };
  /** A press on a corner of a straight line. */
  const grabCorner = (k: number) => (e: React.PointerEvent) => {
    if (!capture(e) || !manualPts) return;
    startRef.current = { kind: "points", at: flowPoint(e), moved: false, points: [...manualPts], index: k };
  };
  const move = (e: { clientX: number; clientY: number }) => {
    const st = startRef.current;
    if (!st) return;
    const p = flowPoint(e);
    if (!st.moved && Math.hypot(p.x - st.at.x, p.y - st.at.y) < DRAG_START / (rf.getZoom() || 1)) return;
    st.moved = true;
    let next: Drag;
    if (st.kind === "source" || st.kind === "target") next = { kind: st.kind, value: snapEnd(st.kind, p) };
    else if (st.kind === "bend") next = { kind: "bend", value: snapBend({ x: st.bend!.x + p.x - st.at.x, y: st.bend!.y + p.y - st.at.y }) };
    else if (st.kind === "segment") {
      // The piece moves by as much as the pointer did (it does not jump to where the pointer is on the wide hit area).
      const from = st.route![st.index!]!;
      next = { kind: "segment", value: moveSegment(st.route!, st.index!, { x: from.x + p.x - st.at.x, y: from.y + p.y - st.at.y }, st.ends ?? {}) };
    } else if (st.kind === "points") {
      const list = [...st.points!];
      list[st.index!] = snapCorner(list, st.index!, p);
      next = { kind: "points", value: list };
    } else {
      const pr = project(pts, p);
      next = { kind: "label", value: { t: Math.min(0.95, Math.max(0.05, Math.round(pr.t * 100) / 100)), offset: 0 } };
    }
    dragRef.current = next;
    setDrag(next);
  };
  const end = () => {
    const st = startRef.current;
    const cur = dragRef.current;
    startRef.current = null;
    dragRef.current = null;
    if (!st) return;
    setDrag(null);
    if (!st.moved || !cur) return; // a click: nothing changes
    const next: EdgeLayout = { ...data.layout };
    if (cur.kind === "source") next.sourceAnchor = cur.value;
    else if (cur.kind === "target") next.targetAnchor = cur.value;
    else if (cur.kind === "bend") next.control = cur.value;
    else if (cur.kind === "label") {
      next.labelT = cur.value.t;
      delete next.labelOffset;
    } else if (cur.kind === "points") {
      next.points = cur.value.map(round1);
      delete next.control;
    } else if (cur.kind === "segment") {
      // The route's inner corners become the line's own; its ends follow from them (an end at a hand-set anchor stays).
      const route = tidyRoute(cur.value);
      const inner = route.slice(1, -1).map(round1);
      delete next.control;
      if (inner.length) next.points = inner;
      else {
        // A straight route moved sideways: no corners, so the ends where they slid to are kept as anchors.
        delete next.points;
        const [a, z] = [route[0], route[route.length - 1]];
        if (a && z && st.route) {
          if (a.x !== st.route[0].x || a.y !== st.route[0].y) next.sourceAnchor = anchorAt(rs, a);
          const last = st.route[st.route.length - 1];
          if (z.x !== last.x || z.y !== last.y) next.targetAnchor = anchorAt(rt, z);
        }
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(data.layout)) data.onGeom(id, next);
  };
  live.current = { move, end };
  // A grip's double-click must not reach the line's own (React events bubble through the label portal), which opens the connector detail. One that
  // began on the line before it was selected is the line's: the first click brought the grip up under the pointer, and nobody aimed at it.
  const forLine = () => !data.doubleClickBeganSelected(id);
  const reset = (key: keyof EdgeLayout) => (e: React.MouseEvent) => {
    if (forLine()) return;
    e.stopPropagation();
    const next = { ...data.layout };
    delete next[key];
    data.onGeom(id, next);
  };
  /** Back to the automatic shape: no corners set by hand and no bend point. */
  const resetShape = (e: React.MouseEvent) => {
    if (forLine()) return;
    e.stopPropagation();
    const next = { ...data.layout };
    delete next.points;
    delete next.control;
    if (JSON.stringify(next) !== JSON.stringify(data.layout)) data.onGeom(id, next);
  };
  const editing = !!selected && data.editable && !data.highlight;
  const look = lineLook(data, colours, !!selected);
  const way = data.focus ? FOCUS_WORDS[data.focus] : "";
  const ownText = colourOf(data.style.text);

  const techs = data.technologies.length ? data.technologies.join(", ") : "";
  // Far out the label is not seen, and its tip says it whole. Looked at with each move: zooming with the wheel changes this under a pointer that rests.
  const unseenTip = [`${way}${data.label}${techs && ` (${techs})`}`, data.chip && `Condition: ${data.chipTitle || data.chip}`, data.hasDetail && OPEN_HINT].filter(Boolean).join("\n");
  const sayUnseen = (label: HTMLElement) => {
    if (isUnseen(label)) label.dataset.tip = unseenTip;
    else delete label.dataset.tip;
  };
  const handleStyle = (p: Pt): React.CSSProperties => ({ transform: `translate(-50%, -50%) translate(${p.x}px, ${p.y}px)` });
  // Right-click on the label or a grip (drawn in their own layer, outside the line) opens the line's menu.
  const grab = {
    onPointerMove: move,
    onPointerUp: end,
    onPointerCancel: end,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      data.onContextMenu(id, { x: e.clientX, y: e.clientY });
    },
  };

  return (
    <>
      <BaseEdge id={id} path={path} className={cls} style={look} markerEnd={markerEnd} markerStart={markerStart} interactionWidth={18} />
      {data.focus && data.focus !== "faded" && <EdgeLight path={path} stroke={look.stroke} back={data.style.arrow === "start"} />}
      {editing &&
        (rightAngles ? (
          pts.slice(1).map((b, k) => {
            const a = pts[k];
            if (Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6) return null;
            return (
              <path
                key={k}
                d={`M ${a.x} ${a.y} L ${b.x} ${b.y}`}
                className="edge-hit nodrag nopan"
                style={{ stroke: "transparent", strokeWidth: 14, fill: "none", pointerEvents: "stroke", cursor: Math.abs(a.y - b.y) < 1e-6 ? "ns-resize" : "ew-resize" }}
                onPointerDown={grabPiece(k)}
                onPointerMove={move}
                onPointerUp={end}
                onPointerCancel={end}
                data-testid={`edge-hit-${k}`}
              />
            );
          })
        ) : (
          <path
            d={path}
            className="edge-hit nodrag nopan"
            style={{ stroke: "transparent", strokeWidth: 14, fill: "none", pointerEvents: "stroke", cursor: "move" }}
            onPointerDown={grabLine}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            data-testid="edge-hit"
          />
        ))}
      <EdgeLabelRenderer>
        <div
          className={`edge-label nodrag nopan ${cls}${data.keyed ? " keyed" : ""}${data.editable ? " movable" : ""}`}
          style={{
            // The stylesheet makes the few labels larger that are still there far out.
            transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px) scale(var(--label-scale, 1))`,
            fontSize: data.style.fontSize ? data.style.fontSize - 2 : undefined,
            color: ownText && shownColour(ownText, colours, colours.card, 4.5),
          }}
          data-testid={`edge-${data.testId}`}
          data-variant-only={data.variantOnly ? "true" : undefined}
          data-focus={data.focus ?? undefined}
          data-steps={data.steps}
          ref={editing ? measureLabel : undefined}
          onPointerEnter={(e) => sayUnseen(e.currentTarget)}
          onPointerDown={(e) => {
            if (!isUnseen(e.currentTarget)) begin("label")(e);
          }}
          onClick={() => data.onSelect(id)}
          onDoubleClick={() => data.onOpen(id)}
          {...grab}
          onPointerMove={(e) => {
            sayUnseen(e.currentTarget);
            move(e);
          }}
          title={
            [way || data.label.length > 40 ? way + data.label : "", data.hasDetail ? OPEN_HINT : data.editable ? "Drag to slide the label along the line" : ""].filter(Boolean).join("\n") || undefined
          }
        >
          <div className="edge-text">{data.label}</div>
          {techs && (
            <div className="edge-tech">
              {!logoOf(data.technologies[0]!) && <Icon name="code" size={10} />}
              <span>
                <Technologies names={data.technologies} />
              </span>
            </div>
          )}
          {data.chip && (
            <div className="edge-cond">
              <span className="badge cond-chip" title={data.chipTitle} aria-label={data.chipTitle ? `Condition: ${data.chipTitle}` : undefined} data-testid={`cond-chip-${data.testId}`}>
                {data.chip}
              </span>
            </div>
          )}
          {(data.kind || data.sensitivityLevel || data.hasNotes || data.stageCount > 0 || (data.comments?.open ?? 0) > 0 || data.testing || data.contract) && (
            <div className="edge-badges">
              {data.testing && <EdgeTestingBadges id={data.testId} mark={data.testing} />}
              {data.contract && (
                <button
                  type="button"
                  className={`badge contract-badge ${data.contract}`}
                  title={`${badgeWords(data.contract)}. Show the contract.`}
                  aria-label={`${badgeWords(data.contract)}: show the contract of ${data.contractEnds}`}
                  data-testid={`contract-edge-${data.testId}`}
                  data-state={data.contract}
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    data.onContract(data.testId);
                  }}
                >
                  <Icon name={STATE_ICON[data.contract]} size={10} /> Contract changed
                </button>
              )}
              {data.kind && <span className="badge subtle">{data.kind.replace(/-/g, " ")}</span>}
              {data.stageCount > 0 && <span className="badge subtle">{data.stageCount} stages</span>}
              {data.sensitivityLevel && (
                <span className={`badge sens-${data.sensitivityLevel}`}>
                  <Icon name="lock" size={11} className="mark-icon" />
                  Sensitive: {data.sensitivityLevel}
                </span>
              )}
              {data.hasNotes && <span className="badge subtle">Notes</span>}
              {data.comments && data.comments.open > 0 && (
                <span
                  className={`badge comments ck-${pinKind(data.comments)}`}
                  title={`${pinSummary(data.comments)}. Click the line and open Details to read.`}
                  data-testid={`comments-edge-${data.testId}`}
                >
                  <Icon name="comment" size={10} /> {data.comments.open}
                </span>
              )}
            </div>
          )}
        </div>
        {editing && (
          <>
            <div
              className="edge-grip end nodrag nopan"
              style={handleStyle(rightAngles ? pts[0]! : p1)}
              onPointerDown={begin("source")}
              onDoubleClick={reset("sourceAnchor")}
              {...grab}
              title="Drag to move where the line starts (double-click: automatic)"
              data-testid="grip-source"
            />
            <div
              className="edge-grip end nodrag nopan"
              style={handleStyle(rightAngles ? pts[pts.length - 1]! : p2)}
              onPointerDown={begin("target")}
              onDoubleClick={reset("targetAnchor")}
              {...grab}
              title="Drag to move where the line ends (double-click: automatic)"
              data-testid="grip-target"
            />
            {rightAngles &&
              pts.slice(1).map((b, k) => {
                const a = pts[k];
                if (Math.hypot(b.x - a.x, b.y - a.y) < MIN_HANDLE_PIECE) return null;
                const across = Math.abs(a.y - b.y) < 1e-6 ? "ns-resize" : "ew-resize";
                // A handle is never taken away while it may hold the pointer: when the label covers the whole piece it stays in the middle.
                const at = handleBesideLabel(a, b, { x: lx, y: ly, ...labelSize }) ?? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
                return (
                  <div
                    key={k}
                    className="edge-grip seg nodrag nopan"
                    style={{ ...handleStyle(at), cursor: across }}
                    onPointerDown={grabPiece(k)}
                    onDoubleClick={resetShape}
                    {...grab}
                    title="Drag to move this part of the line (double-click: automatic shape)"
                    data-testid={`grip-seg-${k}`}
                  />
                );
              })}
            {routing === "straight" &&
              manualPts?.map((p, k) => (
                <div
                  key={k}
                  className="edge-grip bend nodrag nopan"
                  style={handleStyle(p)}
                  onPointerDown={grabCorner(k)}
                  onDoubleClick={resetShape}
                  {...grab}
                  title="Drag to move this corner (double-click: straight line)"
                  data-testid={`grip-point-${k}`}
                />
              ))}
            {(routing === "curved" || routing === "smooth") && (
              <div
                className="edge-grip bend nodrag nopan"
                style={handleStyle(bend)}
                onPointerDown={begin("bend")}
                onDoubleClick={resetShape}
                {...grab}
                title="Drag to bend the line (double-click: straighten)"
                data-testid="grip-bend"
              />
            )}
          </>
        )}
      </EdgeLabelRenderer>
    </>
  );
}

export const nodeTypes = { c4: C4Node, boundary: BoundaryNode };
export const edgeTypes = { c4: C4Edge };

/** The arrowheads of `CUSTOM_HEADS`. They take the colour of their line. */
export function MarkerDefs() {
  const common = { viewBox: "0 0 20 20", markerWidth: 14, markerHeight: 14, orient: "auto-start-reverse", markerUnits: "userSpaceOnUse" } as const;
  return (
    <svg className="marker-defs" width="0" height="0" aria-hidden="true">
      <defs>
        <marker id="dp-head-diamond" refX="19" refY="10" {...common}>
          <path d="M1 10 L10 4 L19 10 L10 16 Z" style={{ fill: "context-stroke", stroke: "context-stroke" }} />
        </marker>
        <marker id="dp-head-diamond-open" refX="19" refY="10" {...common}>
          <path d="M1 10 L10 4 L19 10 L10 16 Z" style={{ fill: "var(--bg)", stroke: "context-stroke", strokeWidth: 1.5 }} />
        </marker>
        <marker id="dp-head-circle" refX="17" refY="10" {...common}>
          <circle cx="10" cy="10" r="6" style={{ fill: "context-stroke", stroke: "context-stroke" }} />
        </marker>
        <marker id="dp-head-bar" refX="17" refY="10" {...common}>
          <path d="M17 3 L17 17" style={{ fill: "none", stroke: "context-stroke", strokeWidth: 2.5 }} />
        </marker>
      </defs>
    </svg>
  );
}
