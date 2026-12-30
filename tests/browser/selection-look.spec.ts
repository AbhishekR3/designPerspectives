/** How what is selected looks (Wave 38c): a firm outline with a gap, told from the glow of a flow's current step without any colour, inside the ring of the keyboard focus, never too thin, in the accent colour and never in amber, and in no picture; and the dots of the canvas, 16 to 32 pixels apart at every zoom. */

import type { Page } from "@playwright/test";
import { expect, node, openDiagram, test, waitUntil } from "./fixtures.js";
import { readSvg, sameFile, take } from "./pictureHelpers.js";

const KEY = "containers-internet-banking-system";
const BOX = "web-application";
const FLOW = "flow-make-a-payment";
const LINE = "web-application--single-page-application";

const zoomOf = (page: Page) => page.locator(".react-flow__viewport").evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a);

/** The zoom has ended, and the styles that go by it have followed (`ZoomVar` in Canvas.tsx waits for the end). */
const settled = (page: Page): Promise<number> =>
  waitUntil(async () => {
    const zoom = await zoomOf(page);
    const styled = Number(await page.locator(".react-flow").evaluate((e) => getComputedStyle(e).getPropertyValue("--zoom")));
    return Math.abs(styled - zoom) < 1e-4 ? zoom : 0;
  });

/** Presses a button of the zoom until it does no more; `at` is called at each step on the way. */
async function zoomTo(page: Page, end: "in" | "out", at?: (zoom: number) => Promise<void>): Promise<number> {
  const button = page.locator(`.react-flow__controls-zoom${end}`);
  let zoom = await zoomOf(page);
  while (await button.isEnabled()) {
    await button.click();
    const before = zoom;
    await waitUntil(async () => (await zoomOf(page)) !== before);
    zoom = await settled(page);
    await at?.(zoom);
  }
  return zoom;
}

/**
 * What stands left of a box, from its edge outwards, with every colour taken away: each firm line (3:1 or more against the canvas) by where it
 * begins and how wide it is, in pixels of the screen.
 */
async function linesBeside(page: Page, id: string, reach: number): Promise<{ from: number; wide: number }[]> {
  // Nothing else in the way: the lines, the dots, and what floats over the diagram.
  const style = await page.addStyleTag({
    content:
      ".canvas{filter:grayscale(1)} .react-flow__edges,.react-flow__edgelabel-renderer,.react-flow__background,.react-flow__handle,.react-flow__resize-control,.float{visibility:hidden!important}",
  });
  await page.mouse.move(0, 0);
  const box = (await node(page, id).locator(".card-bg").boundingBox())!;
  const clip = { x: Math.floor(box.x) - reach, y: Math.round(box.y + box.height * 0.3), width: reach, height: 1 };
  const shot = (await page.screenshot({ clip, animations: "disabled" })).toString("base64");
  await style.evaluate((e) => (e as unknown as Element).remove());
  return page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const c = document.createElement("canvas");
    [c.width, c.height] = [image.naturalWidth, 1];
    const x = c.getContext("2d")!;
    x.drawImage(image, 0, 0);
    const px = x.getImageData(0, 0, c.width, 1).data;
    const light = (i: number) => {
      const v = px[i * 4]! / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const ground = light(0);
    const contrast = (i: number) => (Math.max(light(i), ground) + 0.05) / (Math.min(light(i), ground) + 0.05);
    const runs: { from: number; wide: number }[] = [];
    // From the box to the left; the first one begins beside its edge.
    for (let i = c.width - 1, on = false; i >= 0; i--) {
      const firm = contrast(i) >= 3;
      if (firm && !on) runs.push({ from: c.width - 1 - i, wide: 0 });
      if (firm) runs.at(-1)!.wide++;
      on = firm;
    }
    return runs;
  }, shot);
}

/** The focus as the keyboard brings it: the browser draws no ring after a click. */
async function focusByKey(page: Page, id: string): Promise<void> {
  await page.keyboard.press("Shift");
  await page.locator(`.react-flow__node[data-id="${id}"]`).focus();
}

/** How wide the outline of a selected box, the ring of the focus and the gap are drawn, in the units of the diagram. */
const widths = (page: Page, id: string) =>
  node(page, id).evaluate((e) => {
    const outline = getComputedStyle(e.querySelector(".card-bg")!);
    const ring = getComputedStyle(e.closest(".react-flow__node")!, "::after");
    return { outline: parseFloat(outline.outlineWidth), gap: parseFloat(outline.outlineOffset), ring: parseFloat(ring.borderLeftWidth) };
  });

/** The value of a colour of the theme on screen, as the browser writes it. */
const colour = (page: Page, name: string) =>
  page.evaluate((n) => {
    const e = document.body.appendChild(document.createElement("i"));
    e.style.color = `var(${n})`;
    const v = getComputedStyle(e).color;
    e.remove();
    return v;
  }, name);

for (const theme of ["dark", "light"] as const)
  test.describe(`in the ${theme} theme`, () => {
    test.use({ colorScheme: theme });

    test("without colours a selected box, the current step of a flow, a box that is both, and the keyboard focus can be told apart", async ({ page }) => {
      await openDiagram(page, KEY);
      expect(await linesBeside(page, BOX, 40), "a box with nothing").toEqual([]);
      await node(page, BOX).click();
      await expect(node(page, BOX)).toHaveClass(/\bselected\b/);
      const selected = await linesBeside(page, BOX, 40);
      expect(selected).toHaveLength(1);
      expect(selected[0]!.from, "a gap between the box and its outline").toBeGreaterThanOrEqual(1);

      await openDiagram(page, FLOW);
      await page.getByTestId("play").click();
      await page.getByTestId("play").click(); // it stands at a step
      const step = "payments-controller";
      await expect(node(page, step)).toHaveClass(/flow-active/);
      const glow = () =>
        node(page, step)
          .locator(".card-bg")
          .evaluate((e) => getComputedStyle(e).boxShadow !== "none");
      // No line stands apart from the box: at most its edge is a pixel or two wider.
      const alone = await linesBeside(page, step, 40);
      expect(alone.filter((l) => l.from > 0)).toEqual([]);
      expect(await glow()).toBe(true);

      // Both: the outline is there too, and in the dark the glow fills the gap, so it is measured by how much more there is.
      await node(page, step).click();
      await expect(node(page, step)).toHaveClass(/\bselected\b/);
      await expect(node(page, step)).toHaveClass(/flow-active/);
      const both = await linesBeside(page, step, 40);
      const firm = (lines: { wide: number }[]) => lines.reduce((n, l) => n + l.wide, 0);
      expect(firm(both) - firm(alone), "firm pixels that the outline adds").toBeGreaterThanOrEqual(1);
      expect(await glow()).toBe(true);

      // By keyboard: one more line, further out, with a gap to what is there.
      await focusByKey(page, step);
      const focused = await linesBeside(page, step, 40);
      expect(focused).toHaveLength(both.length + 1);
      const [last, ring] = focused.slice(-2) as [{ from: number; wide: number }, { from: number; wide: number }];
      expect(ring.from - (last.from + last.wide), "a gap between the outline and the ring").toBeGreaterThanOrEqual(1);
    });

    test("the outline and the ring stand apart at each zoom out to the far end, where both are 2 screen pixels, and round the other shapes too", async ({ page }) => {
      await openDiagram(page, KEY);
      await node(page, BOX).click();
      const end = await zoomTo(page, "out", async (zoom) => {
        await focusByKey(page, BOX); // the button of the zoom had it
        expect(
          (await linesBeside(page, BOX, 40)).filter((l) => l.from > 0),
          `at zoom ${zoom.toFixed(2)}`,
        ).toHaveLength(2);
      });
      expect(end).toBeCloseTo(0.1, 5);
      const { outline, ring, gap } = await widths(page, BOX);
      expect(Math.min(outline, ring) * end).toBeGreaterThanOrEqual(1.99);
      expect(gap * end).toBeGreaterThanOrEqual(1.49);

      // A box that is drawn as a shape (a cylinder) has it as well.
      await focusByKey(page, "database");
      await page.keyboard.press("Enter");
      await expect(node(page, "database")).toHaveClass(/\bselected\b/);
      const shape = await node(page, "database")
        .locator(".shape-svg")
        .first()
        .evaluate((e) => ({ style: getComputedStyle(e).outlineStyle, wide: parseFloat(getComputedStyle(e).outlineWidth) }));
      expect(shape.style).toBe("solid");
      expect(shape.wide * end).toBeGreaterThanOrEqual(1.99);
    });

    test("the colour of what is selected is the accent and not amber: a box, a line, its label and the frame that selects several boxes", async ({ page }) => {
      await openDiagram(page, KEY);
      const accent = await colour(page, "--accent");
      const amber = await colour(page, "--amber");
      expect(await colour(page, "--select")).toBe(accent);
      expect(accent).not.toBe(amber);
      await node(page, BOX).click();
      await expect(node(page, BOX)).toHaveClass(/\bselected\b/);
      expect(
        await node(page, BOX)
          .locator(".card-bg")
          .evaluate((e) => getComputedStyle(e).outlineColor),
      ).toBe(accent);
      expect(
        await page
          .locator(".c4-node.selected, .c4-node.selected *")
          .evaluateAll((all, a) => all.filter((e) => [getComputedStyle(e).outlineColor, getComputedStyle(e).borderTopColor].includes(a) && getComputedStyle(e).outlineStyle !== "none").length, amber),
      ).toBe(0);

      await page.getByTestId(`edge-${LINE}`).click({ force: true });
      const path = page.locator(".c4-edge.selected.react-flow__edge-path");
      await expect(path).toHaveCSS("stroke", accent);
      const label = page.locator(".edge-label.selected");
      await expect(label).toHaveCSS("outline-color", accent);
      await expect(label).toHaveCSS("outline-style", "solid");
      for (const grip of await page.locator(".edge-grip").all()) {
        const looks = await grip.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).borderTopColor, getComputedStyle(e).fill, getComputedStyle(e).stroke]);
        expect(looks).not.toContain(amber);
      }

      // The frame drawn over several boxes.
      const area = (await page.getByTestId("canvas").boundingBox())!;
      const at = { x: area.x + area.width - 60, y: area.y + area.height / 2 };
      await page.keyboard.down("Shift");
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x - 120, at.y + 60, { steps: 4 });
      const frame = page.locator(".react-flow__selection");
      await expect(frame).toBeVisible();
      expect(await frame.evaluate((e) => getComputedStyle(e).borderTopColor)).toBe(accent);
      await page.mouse.up();
      await page.keyboard.up("Shift");
    });
  });

test("the outline and the ring are never under 2 screen pixels, at the zooms between as well", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, BOX).click();
  const thin: string[] = [];
  const look = async (zoom: number) => {
    await focusByKey(page, BOX);
    const { outline, ring } = await widths(page, BOX);
    if (outline * zoom < 1.99) thin.push(`the outline at zoom ${zoom.toFixed(2)}: ${(outline * zoom).toFixed(2)}`);
    if (ring * zoom < 1.99) thin.push(`the ring at zoom ${zoom.toFixed(2)}: ${(ring * zoom).toFixed(2)}`);
  };
  await zoomTo(page, "in", look);
  await zoomTo(page, "out", look);
  expect(thin).toEqual([]);
});

test("a selected line is thicker than the others, and its label has a firm outline with a gap, where the one of a step has a glow", async ({ page }) => {
  await openDiagram(page, KEY);
  const path = page.locator(`[data-testid="edge-${LINE}"] .react-flow__edge-path, .react-flow__edge[data-id="${LINE}"] .react-flow__edge-path`).first();
  const thick = () => path.evaluate((e) => parseFloat(getComputedStyle(e).strokeWidth));
  const before = await thick();
  await page.getByTestId(`edge-${LINE}`).click({ force: true });
  await expect.poll(thick).toBeGreaterThanOrEqual(before * 1.5);
  const label = await page.locator(".edge-label.selected").evaluate((e) => {
    const s = getComputedStyle(e);
    return { line: s.outlineStyle, wide: parseFloat(s.outlineWidth), gap: parseFloat(s.outlineOffset), glow: s.boxShadow };
  });
  expect(label).toMatchObject({ line: "solid", glow: "none" });
  expect(Math.min(label.wide, label.gap)).toBeGreaterThanOrEqual(2);
});

test("the outline of a selected line's label is 2 screen pixels at the far end of the zoom too, as the one of a box", async ({ page }) => {
  await openDiagram(page, KEY);
  await page.getByTestId(`edge-${LINE}`).click({ force: true });
  const zoom = await zoomTo(page, "out");
  const wide = await page.locator(".edge-label.selected").evaluate((e) => parseFloat(getComputedStyle(e).outlineWidth));
  expect(wide * zoom, "screen pixels of the outline of the label").toBeGreaterThanOrEqual(1.99);
});

test("no outline, ring, glow or dot is in a downloaded picture, with the box selected, focused and zoomed far out", async ({ page }) => {
  await openDiagram(page, KEY);
  const plain = await take(page, "svg");
  await node(page, BOX).click();
  await zoomTo(page, "out");
  await focusByKey(page, BOX);
  const file = await take(page, "svg");
  expect(sameFile(file, plain)).toBe(true);
  const svg = await readSvg(page, file);
  expect(Object.keys(svg.boxes)).toContain(BOX);
  const held = (await import("node:fs")).readFileSync(file, "utf-8");
  const accent = await colour(page, "--accent");
  expect(held.toLowerCase()).not.toContain(accent);
  expect(held).not.toMatch(/outline(-[a-z]+)?: ?[^;"]*solid|react-flow__background|<pattern/);
  await expect(node(page, BOX)).toHaveClass(/\bselected\b/);
});

test("the dots are 16 to 32 screen pixels apart at every zoom, by the buttons and by the wheel, and as large on the screen at each", async ({ page }) => {
  await openDiagram(page, KEY);
  const seen: { zoom: number; apart: number; dot: number }[] = [];
  const dots = async () => {
    const zoom = await zoomOf(page);
    const { apart, dot } = await page
      .locator(".react-flow__background pattern")
      .evaluate((p) => ({ apart: Number(p.getAttribute("width")), dot: Number(p.querySelector("circle")!.getAttribute("r")) * 2 }));
    seen.push({ zoom, apart, dot });
  };
  await zoomTo(page, "out", dots);
  await zoomTo(page, "in", dots);
  // In small steps, as with a touchpad: out again over the whole way.
  const area = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  for (let i = 0; i < 60 && (await zoomOf(page)) > 0.1001; i++) {
    await page.keyboard.down("ControlOrMeta");
    await page.mouse.wheel(0, 12);
    await page.keyboard.up("ControlOrMeta");
    await page.waitForTimeout(20);
    await dots();
  }
  const zooms = seen.map((s) => s.zoom);
  expect(Math.min(...zooms)).toBeCloseTo(0.1, 3);
  expect(Math.max(...zooms)).toBeCloseTo(2.5, 3);
  expect(new Set(zooms.map((z) => z.toFixed(2))).size).toBeGreaterThan(20);
  expect(seen.filter((s) => s.apart < 16 || s.apart > 32)).toEqual([]);
  expect(seen.filter((s) => Math.abs(s.dot - seen[0]!.dot) > 0.01)).toEqual([]);
});
