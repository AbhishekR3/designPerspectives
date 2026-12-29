import { useEffect, useState } from "react";
import { useLayoutLimits } from "./useLayoutLimits";
import { panelLayout, storedPanelWidth } from "../layoutLimits";
import { LEFT_KEY, LEFT_OPEN_KEY, RIGHT_KEY, RIGHT_OPEN_KEY, storage } from "../preferences";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const useWindowWidth = () => {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return w;
};

/**
 * The sidebar and the right panel: open or folded, and their widths, remembered in localStorage. In a browser with no choice
 * stored the right panel is folded, whatever the window's size: the diagram opens as large as it can.
 * Whatever was asked for, the canvas column keeps at least canvasMin px (layoutLimits.ts): the right panel gives way
 * first, then the sidebar (re-checked when the window is resized), and opening one panel closes the
 * other when both cannot fit. On a tiny window both are folded.
 */
export function usePanels() {
  const vw = useWindowWidth();
  const limits = useLayoutLimits();
  const [leftPref, setLeftPref] = useState(storage.get(LEFT_OPEN_KEY) !== "0");
  const [rightPref, setRightPref] = useState(() => storage.get(RIGHT_OPEN_KEY) === "1");
  // A stored width of 0, NaN or nothing means "no choice": the default rule applies (null).
  const [leftWant, setLeftWant] = useState<number | null>(() => storedPanelWidth(storage.get(LEFT_KEY), "left", limits));
  const [rightWant, setRightWant] = useState<number | null>(() => storedPanelWidth(storage.get(RIGHT_KEY), "right", limits));

  const { leftOpen, rightOpen, left, right, fitsBoth, gridTemplateColumns } = panelLayout({ vw, leftPref, rightPref, leftWant, rightWant }, limits);

  /** The sidebar gave way to a panel that opened for now (`showRight`): it comes back when that panel is folded. */
  const [leftGaveWay, setLeftGaveWay] = useState(false);
  const toggleLeft = () => {
    const next = !leftOpen;
    setLeftGaveWay(false);
    storage.set(LEFT_OPEN_KEY, next ? "1" : "0");
    setLeftPref(next);
    if (next && rightOpen && !fitsBoth) {
      storage.set(RIGHT_OPEN_KEY, "0");
      setRightPref(false);
    }
  };
  const toggleRight = () => {
    const next = !rightOpen;
    storage.set(RIGHT_OPEN_KEY, next ? "1" : "0");
    setRightPref(next);
    setLeftGaveWay(false);
    if (!next && leftGaveWay) setLeftPref(true);
    if (next && leftOpen && !fitsBoth) {
      storage.set(LEFT_OPEN_KEY, "0");
      setLeftPref(false);
    }
  };
  /**
   * Opens the right panel for now, because the person asked for something that is only there (a comment, the name of a line). Nothing
   * is stored: only a press on the panel's own button is a choice, so after a reload the panel is as the person last left it.
   */
  const showRight = () => {
    setRightPref(true);
    if (!leftOpen || fitsBoth) return;
    setLeftPref(false);
    setLeftGaveWay(true);
  };

  const startDrag = (side: "left" | "right") => (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = side === "left" ? left : right;
    const other = side === "left" ? right : left;
    const set = side === "left" ? setLeftWant : setRightWant;
    const lo = side === "left" ? limits.leftMin : limits.rightMin;
    const hi = side === "left" ? limits.leftMax : limits.rightMax;
    const k = side === "left" ? LEFT_KEY : RIGHT_KEY;
    // The canvas column keeps canvasMin px while dragging.
    const max = Math.max(lo, Math.min(hi, window.innerWidth - limits.canvasMin - 2 * limits.resizer - other));
    let last = start;
    let moved = false;
    const move = (ev: PointerEvent) => {
      // A press that moves 2 px or less is a click, not a drag: a click on a trackpad can drift by a pixel.
      if (!moved && Math.abs(ev.clientX - startX) <= 2) return;
      moved = true;
      last = clamp(start + (side === "left" ? ev.clientX - startX : startX - ev.clientX), lo, max);
      set(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      // Only a drag is a choice: a click leaves the stored width (or the default) as it was, so a width the window squeezed is not stored.
      if (moved) storage.set(k, String(Math.round(last)));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  /** Double-click on a resizer: back to the default width (the stored choice is forgotten). */
  const resetLeft = () => {
    setLeftWant(null);
    storage.remove(LEFT_KEY);
  };
  const resetRight = () => {
    setRightWant(null);
    storage.remove(RIGHT_KEY);
  };

  /** A tiny window: opening one does nothing. */
  const noPanels = vw < limits.tinyWindow;

  return { leftOpen, rightOpen, toggleLeft, toggleRight, showRight, startDrag, resetLeft, resetRight, gridTemplateColumns, noPanels };
}
