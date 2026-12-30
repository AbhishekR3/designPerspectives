/**
 * The way to one text of the page: a thing is marked with `data-spot`, its parts with `data-part` inside it, one in the other, and the head of a part
 * that can be folded with `data-unfold`. `showSpot` waits for the thing, goes from part to part, opens what is folded, scrolls to the last one, gives
 * it the focus and an outline for a moment. It moves nothing on the page. What leads here is in exportPlaces.ts.
 */

/** So long after it came on screen, what loads around a text can still move it. */
const SETTLE_MS = 4000;
/** What a person does: from then on nothing scrolls or takes the focus by itself. */
const ACTS = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
function onAct(stop: () => void): () => void {
  // A key that is still held down is the one that led here.
  const act = (e: Event) => !(e instanceof KeyboardEvent && e.repeat) && stop();
  for (const a of ACTS) window.addEventListener(a, act, true);
  return () => ACTS.forEach((a) => window.removeEventListener(a, act, true));
}

/**
 * Scrolls to something, and again each time what stands around it changes its size: figures that come from the server
 * after a panel is shown would push it out of sight. Only for a moment, and not once the person does something. Returns the end of it.
 */
export function keepInSight(el: HTMLElement): () => void {
  const show = () => el.scrollIntoView({ block: "nearest" });
  show();
  const sizes = new ResizeObserver(show);
  const around = el.closest(".panel")?.querySelectorAll(".panel-body") ?? [el.closest("[data-spot]") ?? el];
  for (const part of around) sizes.observe(part);
  const stop = () => {
    sizes.disconnect();
    window.clearTimeout(timer);
    off();
  };
  const timer = window.setTimeout(stop, SETTLE_MS);
  const off = onAct(stop);
  return stop;
}

/** How long the outline stays. */
const LIT_MS = 2400;
/** A thing can be on a page that is still loading. */
const THING_MS = 8000;
/** Once the thing is there, a part of it that does not come. */
const PART_MS = 1500;
/** A page gives the focus to its own heading when it opens, also after the text was found. */
const FOCUS_MS = 700;
const MARKED = "[data-spot], [data-part]";
const FIELD = "input, textarea, select";

export interface SpotAsk {
  /** `data-spot` of the thing. */
  spot: string;
  /** `data-part`s, from the outside in. */
  part: readonly string[];
  /** The line of a text field, from 1. */
  line?: number;
}

/** What in `node` belongs to it and not to a part of it. */
const ownOf = (node: Element, selector: string): HTMLElement[] => [...node.querySelectorAll<HTMLElement>(selector)].filter((x) => x.parentElement?.closest(MARKED) === node);
const seen = (el: Element): boolean => el.getClientRects().length > 0;

/** What takes the focus for `el`: its field, the head of a section, else `el` itself (never a button in it: Enter would press it). */
function focusOf(el: HTMLElement): HTMLElement {
  const [head] = ownOf(el, "[data-unfold]");
  const field = el.matches(FIELD) ? el : (el.querySelector<HTMLElement>("[data-part-focus]") ?? head ?? ownOf(el, FIELD).find(seen));
  if (field && !field.matches(":disabled")) return field;
  // A field that cannot be changed takes no focus: what stands around it does, with its label.
  const holder = field?.closest<HTMLElement>("label") ?? el;
  if (holder.tabIndex < 0) holder.tabIndex = -1;
  return holder;
}

/** Selects a line of a text field and scrolls the field to it. */
function selectLine(field: HTMLTextAreaElement, line: number): void {
  const lines = field.value.split("\n");
  if (line > lines.length) return;
  const from = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  field.setSelectionRange(from, from + lines[line - 1]!.length);
  // Long lines wrap: how high the text above is, a field of the same width says.
  const above = field.cloneNode() as HTMLTextAreaElement;
  above.value = field.value.slice(0, from);
  above.style.width = `${field.offsetWidth}px`;
  above.style.position = "absolute";
  above.style.visibility = "hidden";
  above.style.height = "0";
  field.after(above);
  field.scrollTop = Math.max(0, above.scrollHeight - field.clientHeight / 2);
  above.remove();
}

let ending: () => void = () => {};

/**
 * Leads to a text. `missing`: called when the thing is not on the page, or when the part asked for is not in it (the nearest part that is there is
 * shown then). A new call ends the one before, and so does anything that the person does.
 */
export function showSpot(ask: SpotAsk, missing: (what: "thing" | "part") => void = () => {}): () => void {
  ending();
  const start = Date.now();
  let foundThing = 0;
  /** What is shown, what of it has the focus, since when, and how often the focus was taken back. */
  let shown: { el: HTMLElement; focus: HTMLElement; at: number; back: number } | null = null;
  let told = false;
  let endSight: () => void = () => {};
  const opened = new WeakSet<Element>();

  /** The part asked for, or the last one on the way that is there. */
  const find = (): { el: HTMLElement; whole: boolean } | "wait" | null => {
    let el = [...document.querySelectorAll<HTMLElement>("[data-spot]")].find((x) => x.dataset.spot === ask.spot && seen(x));
    if (!el) return null;
    foundThing ||= Date.now();
    for (const name of ask.part) {
      const next: HTMLElement | undefined = ownOf(el, "[data-part]").find((x) => x.dataset.part === name);
      if (!next) return { el, whole: false };
      const closed = ownOf(next, '[data-unfold][aria-expanded="false"]').find((x) => !opened.has(x));
      if (closed) {
        opened.add(closed);
        closed.click();
        return "wait";
      }
      if (!seen(next)) return { el, whole: false };
      el = next;
    }
    return { el, whole: true };
  };
  const show = (el: HTMLElement) => {
    const focus = focusOf(el);
    if (ask.line !== undefined && focus instanceof HTMLTextAreaElement) selectLine(focus, ask.line);
    focus.focus({ preventScroll: true });
    shown = { el, focus, at: Date.now(), back: 0 };
    el.scrollIntoView({ block: el.offsetHeight > window.innerHeight / 2 ? "start" : "center" });
    endSight();
    endSight = keepInSight(el);
    // One at a time. Not a class: what React draws next would take it away.
    for (const x of document.querySelectorAll<HTMLElement>("[data-lit]")) delete x.dataset.lit;
    el.dataset.lit = "";
    window.setTimeout(() => delete el.dataset.lit, LIT_MS);
  };
  const seek = () => {
    const now = Date.now();
    // It can be made anew while the page fills in: then it is looked for again.
    if (shown?.el.isConnected && shown.focus.isConnected) {
      if (now - shown.at > SETTLE_MS) stop();
      else if (now - shown.at < FOCUS_MS && shown.back < 3 && !shown.focus.contains(document.activeElement)) {
        shown.back++;
        shown.focus.focus({ preventScroll: true });
      }
      return;
    }
    const at = find();
    if (at === "wait") return;
    if (at?.whole) show(at.el);
    else if (at && now - foundThing >= PART_MS) {
      show(at.el);
      if (!told) missing("part");
      told = true;
    } else if (!at && now - start >= THING_MS) {
      stop();
      missing("thing");
    }
  };
  const stop = () => {
    window.clearInterval(timer);
    endSight();
    off();
  };
  ending = stop;
  const off = onAct(stop);
  const timer = window.setInterval(seek, 50);
  return stop;
}
