/** Keys and grips on the canvas: Alt+Left and Alt+Right, arrow keys on boxes, connect dots above the resize edges, one undo for a resize, a double-click on a line. */

import type { Locator, Page } from "@playwright/test";
import { api, clickEmptyCanvas, expect, node, openDiagram, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const BOX = "api-application";
const UNDO = process.platform === "darwin" ? "Meta+z" : "Control+z";
const REDO = process.platform === "darwin" ? "Meta+Shift+z" : "Control+Shift+z";

const hash = (page: Page) => page.evaluate(() => window.location.hash);
const frame = (page: Page, id: string): Locator => page.locator(`.react-flow__node[data-id="${id}"]`);
const zoomOf = (page: Page) => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")!).transform).a);

/** A connector diagram (it opens by a double-click on that line of KEY) and one of its two boxes. */
const CONNECTOR = "connector-personal-banking-customer--web-application";
const END = "web-application";

/** Where a box is saved, and its size (null: the default). */
async function saved(server: Server, id: string, key = KEY): Promise<{ position: { x: number; y: number }; size: { w: number; h: number } | null }> {
  const n = (await api(server, `/diagrams/${key}`)).nodes.find((x: { id: string }) => x.id === id);
  return { position: n.position, size: n.size };
}

/** The saves of places and sizes the page sends for a diagram, as `positions`, `positions?auto=true` and `layout`. */
function savesOf(page: Page, key = KEY): string[] {
  const out: string[] = [];
  page.on("request", (r) => {
    const m = /\/api\/diagrams\/([^/]+)\/(.*)$/.exec(r.url());
    if (r.method() === "PUT" && m && decodeURIComponent(m[1]!) === key) out.push(m[2]!);
  });
  return out;
}

async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
  await page.mouse.up();
}

const middle = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** Zoom with the wheel over a box until the diagram is shown at about this size. */
async function zoomTo(page: Page, id: string, zoom: number): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const z = await zoomOf(page);
    if (Math.abs(z - zoom) < 0.02) break;
    const c = await middle(frame(page, id));
    await page.mouse.move(c.x, c.y);
    await page.mouse.wheel(0, -Math.log2(zoom / z) * 250);
    await page.waitForTimeout(50);
  }
  expect(Math.abs((await zoomOf(page)) - zoom)).toBeLessThan(0.03);
}

test.describe("Alt+Left and Alt+Right", () => {
  test("go one step back and forward, like the two buttons, and move no box", async ({ page, server }) => {
    await openDiagram(page, "landscape");
    await openDiagram(page, "context-internet-banking-system");
    await openDiagram(page, KEY);
    const before = await saved(server, BOX);
    const saves = savesOf(page);
    await node(page, BOX).click();
    await page.keyboard.press("Alt+ArrowLeft");
    await expect.poll(() => hash(page)).toBe("#/d/context-internet-banking-system");
    await page.waitForTimeout(400);
    expect(await hash(page)).toBe("#/d/context-internet-banking-system");
    await page.keyboard.press("Alt+ArrowLeft");
    await expect.poll(() => hash(page)).toBe("#/d/landscape");
    await page.keyboard.press("Alt+ArrowRight");
    await expect.poll(() => hash(page)).toBe("#/d/context-internet-banking-system");
    // A key held down is one step.
    await page.keyboard.down("Alt");
    for (let i = 0; i < 4; i++) await page.keyboard.down("ArrowRight");
    await page.keyboard.up("ArrowRight");
    await page.keyboard.up("Alt");
    await expect.poll(() => hash(page)).toBe(`#/d/${KEY}`);
    expect(saves).toEqual([]);
    expect(await saved(server, BOX)).toEqual(before);
  });

  test("do nothing while a person types or a dialog is open", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openDiagram(page, KEY);
    await node(page, BOX).click();
    await page.getByTestId("field-name").click();
    await page.keyboard.press("Alt+ArrowLeft");
    await page.waitForTimeout(400);
    expect(await hash(page)).toBe(`#/d/${KEY}`);

    await clickEmptyCanvas(page);
    await page.getByTestId("new-tag-group").click();
    await page.getByTestId("dialog").or(page.locator('[aria-modal="true"]')).first().waitFor();
    // the focus on the dialog itself, not in its text field
    await page.locator('[aria-modal="true"] button').first().focus();
    await page.keyboard.press("Alt+ArrowLeft");
    await page.waitForTimeout(400);
    expect(await hash(page)).toBe(`#/d/${KEY}`);
    await expect(page.getByTestId("tg-name")).toBeVisible();

    // A checkbox can have the focus, but nothing is typed into it.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("tg-name")).toHaveCount(0);
    await page.locator('input[type="checkbox"]:visible').first().focus();
    await page.keyboard.press("Alt+ArrowLeft");
    await expect.poll(() => hash(page)).toBe("#/d/landscape");
  });

  test("ask about unsaved work before they leave it", async ({ page }) => {
    await openDiagram(page, "landscape");
    await openDiagram(page, KEY);
    await node(page, BOX).click({ button: "right" });
    await page.getByTestId("ctx-comment").click();
    await page.getByTestId("new-comment-text").fill("Is this behind the gateway?");
    const name = page.getByTestId("new-comment-name");
    if (await name.count()) await name.fill("Sam");
    await page.getByTestId("new-comment-submit").click();
    const thread = page.locator("[data-testid^=thread-]").first();
    await thread.getByRole("button", { name: "Edit" }).click();
    await thread.locator("[data-testid^=edit-][data-testid$=-text]").fill("Is this behind the new gateway?");
    await thread.getByRole("button", { name: "Save" }).focus();
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    expect(await hash(page)).toBe(`#/d/${KEY}`);
    await page.getByTestId("dialog-cancel").click();
    await page.waitForTimeout(300);
    expect(await hash(page)).toBe(`#/d/${KEY}`);
    await thread.getByRole("button", { name: "Save" }).focus();
    await page.keyboard.press("Alt+ArrowLeft");
    await page.getByTestId("dialog-confirm").click();
    await expect.poll(() => hash(page)).toBe("#/d/landscape");
  });
});

test.describe("arrow keys", () => {
  test("move a box by 10, or 40 with Shift, with one saved edit per press, with or without the focus on it", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const at = (await saved(server, BOX)).position;
    const saves = savesOf(page);
    const put = async (n: number, x: number, y: number) => {
      await expect.poll(async () => (await saved(server, BOX)).position).toEqual({ x: at.x + x, y: at.y + y });
      await expect(frame(page, BOX)).toHaveCSS("transform", `matrix(1, 0, 0, 1, ${at.x + x}, ${at.y + y})`);
      expect(saves).toEqual(Array(n).fill("positions"));
    };
    // clicked: the box has the focus
    await node(page, BOX).click();
    await expect(frame(page, BOX)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await put(1, 10, 0);
    await page.keyboard.press("Shift+ArrowDown");
    await put(2, 10, 40);
    // the canvas says where the box is now
    await expect(page.locator("[id^=react-flow__aria-live]")).toHaveText(`Moved selected node down. New position, x: ${at.x + 10}, y: ${at.y + 40}`);
    // selected only: the focus is somewhere else
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press("ArrowLeft");
    await put(3, 0, 40);
    // one press, one undo
    await page.keyboard.press(UNDO);
    await put(3, 10, 40);
    await page.keyboard.press(UNDO);
    await put(3, 10, 0);
  });

  test("move several selected boxes by 10, on a box and on the frame around them", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const other = "web-application";
    const [a, b] = [(await saved(server, BOX)).position, (await saved(server, other)).position];
    const saves = savesOf(page);
    await node(page, other).click();
    await node(page, BOX).click({ modifiers: ["Shift"] });
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await saved(server, BOX)).position).toEqual({ x: a.x + 10, y: a.y });
    expect((await saved(server, other)).position).toEqual({ x: b.x + 10, y: b.y });
    expect(saves).toEqual(["positions"]);

    // Shift+drag leaves a frame around the boxes, which can have the focus.
    await clickEmptyCanvas(page);
    const [r1, r2] = [(await frame(page, other).boundingBox())!, (await frame(page, BOX).boundingBox())!];
    const from = { x: Math.min(r1.x, r2.x) - 6, y: Math.min(r1.y, r2.y) - 6 };
    await page.keyboard.down("Shift");
    await drag(page, from, Math.max(r1.x + r1.width, r2.x + r2.width) + 6 - from.x, Math.max(r1.y + r1.height, r2.y + r2.height) + 6 - from.y);
    await page.keyboard.up("Shift");
    const rect = page.locator(".react-flow__nodesselection-rect");
    await expect(frame(page, BOX)).toHaveClass(/selected/);
    await rect.focus();
    await page.keyboard.press("ArrowDown");
    await expect.poll(async () => (await saved(server, BOX)).position).toEqual({ x: a.x + 10, y: a.y + 10 });
    expect((await saved(server, other)).position).toEqual({ x: b.x + 10, y: b.y + 10 });
    expect(saves).toEqual(["positions", "positions"]);
  });

  test("move nothing with Alt, Ctrl or Cmd held", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const before = await saved(server, BOX);
    const saves = savesOf(page);
    await node(page, BOX).click();
    const place = await frame(page, BOX).evaluate((e) => e.style.transform);
    for (const blurred of [false, true]) {
      if (blurred) await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      for (const k of ["Alt+ArrowUp", "Alt+ArrowDown", "Alt+Shift+ArrowLeft", "Control+ArrowUp", "Control+ArrowRight", "Control+Alt+ArrowRight", "Meta+ArrowUp", "Meta+ArrowDown"])
        await page.keyboard.press(k);
    }
    await page.waitForTimeout(400);
    expect(await hash(page)).toBe(`#/d/${KEY}`);
    expect(saves).toEqual([]);
    expect(await frame(page, BOX).evaluate((e) => e.style.transform)).toBe(place);
    expect(await saved(server, BOX)).toEqual(before);
  });

  test("a box can be reached, selected, moved and let go with the keyboard alone", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const at = (await saved(server, BOX)).position;
    // Tab goes from box to box.
    await frame(page, BOX).focus();
    await page.keyboard.press("Tab");
    await expect(page.locator(".react-flow__node:focus")).toHaveCount(1);
    await page.keyboard.press("Shift+Tab");
    await expect(frame(page, BOX)).toBeFocused();
    for (const [i, key] of ["Enter", "Space"].entries()) {
      await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
      await page.keyboard.press(key);
      await expect(frame(page, BOX)).toHaveClass(/selected/);
      await expect(page.getByTestId("field-name")).toHaveValue("API Application");
      await page.keyboard.press("ArrowRight");
      await expect.poll(async () => (await saved(server, BOX)).position).toEqual({ x: at.x + 10 * (i + 1), y: at.y });
      await page.keyboard.press("Escape");
      await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
      // Escape lets go of the box too.
      await expect(frame(page, BOX)).not.toBeFocused();
      await frame(page, BOX).focus();
    }
  });

  test("Enter on a box that has the focus selects that box alone, also while several others are selected", async ({ page }) => {
    await openDiagram(page, KEY);
    const others = (await page.locator(".react-flow__node").evaluateAll((all) => all.map((n) => n.getAttribute("data-id")!))).filter((id) => id !== BOX && !id.startsWith("boundary:")).slice(0, 2);
    await node(page, others[0]).click();
    await node(page, others[1]).click({ modifiers: ["Shift"] });
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
    await frame(page, BOX).focus();
    await page.keyboard.press("Enter");
    await expect(frame(page, BOX)).toHaveClass(/selected/);
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
    await expect(page.getByTestId("field-name")).toHaveValue("API Application");
  });
});

test.describe("connect dots and resize edges", () => {
  /** What takes the pointer at every pixel of the four dots, at the four corners and half-way between a corner and a dot on each edge. */
  const probe = (page: Page, id: string) =>
    page.evaluate((nodeId) => {
      const n = document.querySelector(`.react-flow__node[data-id="${nodeId}"]`)!;
      const dots: Record<string, [number, number]> = {};
      for (const side of ["t", "r", "b", "l"]) {
        const dot = n.querySelector(`.connect-handle.h-${side}`)!;
        const r = dot.getBoundingClientRect();
        let [all, own] = [0, 0];
        for (let x = Math.floor(r.left) + 0.5; x < r.right; x++) {
          for (let y = Math.floor(r.top) + 0.5; y < r.bottom; y++) {
            if (Math.hypot(x - r.x - r.width / 2, y - r.y - r.height / 2) > r.width / 2) continue;
            all++;
            if (document.elementFromPoint(x, y) === dot) own++;
          }
        }
        dots[side] = [own, all];
      }
      const takes = (c: Element, fx: number, fy: number) => {
        const r = c.getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width * fx, r.y + r.height * fy) === c;
      };
      const resize = [
        ...[...n.querySelectorAll(".react-flow__resize-control.handle")].map((c) => takes(c, 0.5, 0.5)),
        ...[...n.querySelectorAll(".react-flow__resize-control.line")].flatMap((c) => {
          const flat = c.classList.contains("top") || c.classList.contains("bottom");
          return [0.3, 0.7].map((f) => (flat ? takes(c, f, 0.5) : takes(c, 0.5, f)));
        }),
      ];
      return { dots, resize };
    }, id);

  for (const zoom of [0.29, 0.5, 0.83, 1]) {
    test(`at zoom ${zoom} every pixel of a selected box's dots connects, and corners and edges still resize`, async ({ page, server }) => {
      await openDiagram(page, KEY);
      await node(page, BOX).click();
      await zoomTo(page, BOX, zoom);
      const { dots, resize } = await probe(page, BOX);
      for (const [own, all] of Object.values(dots)) {
        expect(all).toBeGreaterThan(5);
        expect(own).toBe(all);
      }
      expect(resize).toEqual(Array(4 + 8).fill(true));

      // A drag from the middle of a dot draws a line and leaves the box as it is.
      const before = await saved(server, BOX);
      const count = async () => (await api(server, "/state")).relationships.length as number;
      const had = await count();
      const from = await middle(node(page, BOX).locator(".connect-handle.h-b"));
      const to = await middle(frame(page, "e-mail-system"));
      await drag(page, from, to.x - from.x, to.y - from.y);
      await waitUntil(async () => (await count()) === had + 1);
      expect(await saved(server, BOX)).toEqual(before);

      // A corner and an edge between a corner and a dot resize it.
      await node(page, BOX).click();
      const corner = await middle(frame(page, BOX).locator(".react-flow__resize-control.handle.bottom.right"));
      await drag(page, corner, 20, 15);
      const bigger = await waitUntil(async () => (await saved(server, BOX)).size);
      await expect(frame(page, BOX)).toHaveCSS("width", `${bigger.w}px`);
      const edge = (await frame(page, BOX).locator(".react-flow__resize-control.line.right").boundingBox())!;
      await drag(page, { x: edge.x + edge.width / 2, y: edge.y + edge.height * 0.25 }, 20, 0);
      await waitUntil(async () => (await saved(server, BOX)).size!.w > bigger.w);
      expect((await saved(server, BOX)).size!.h).toBe(bigger.h);
    });
  }

  test("a box of a diagram where no line can be drawn has no dots, and resizes at the middle of its edge", async ({ page, server }) => {
    await openDiagram(page, CONNECTOR);
    await node(page, END).click();
    await expect(node(page, END).locator(".connect-handle.h-r")).toBeHidden();
    await drag(page, await middle(frame(page, END).locator(".react-flow__resize-control.line.right")), 40, 0);
    await waitUntil(async () => (await saved(server, END, CONNECTOR)).size);
  });
});

test.describe("undo of a resize", () => {
  test("one press takes size and place back, and Redo brings both again", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const before = await saved(server, BOX);
    const saves = savesOf(page);
    await node(page, BOX).click();
    await drag(page, await middle(frame(page, BOX).locator(".react-flow__resize-control.handle.top.left")), -40, -30);
    const after = await waitUntil(async () => {
      const s = await saved(server, BOX);
      return s.size && s.position.x !== before.position.x ? s : null;
    });
    expect(after.position.x).toBeLessThan(before.position.x);
    expect(after.position.y).toBeLessThan(before.position.y);
    // size and place are one request, so nothing can come between them
    expect(saves).toEqual(["positions"]);
    await page.keyboard.press(UNDO);
    await expect.poll(() => saved(server, BOX)).toEqual(before);
    await expect(frame(page, BOX)).toHaveCSS("transform", `matrix(1, 0, 0, 1, ${before.position.x}, ${before.position.y})`);
    await expect(page.getByTestId("undo")).toBeDisabled();
    await page.keyboard.press(REDO);
    await expect.poll(() => saved(server, BOX)).toEqual(after);
  });

  test("a resize that does not move the box saves its size only; a click on the edge saves nothing", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const before = await saved(server, BOX);
    const saves = savesOf(page);
    await node(page, BOX).click();
    const line = (await frame(page, BOX).locator(".react-flow__resize-control.line.right").boundingBox())!;
    const at = { x: line.x + line.width / 2, y: line.y + line.height * 0.25 };
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(400);
    expect(saves).toEqual([]);
    await drag(page, at, 40, 0);
    await waitUntil(async () => (await saved(server, BOX)).size);
    await page.waitForTimeout(300);
    expect(saves).toEqual(["layout"]);
    expect((await saved(server, BOX)).position).toEqual(before.position);
    await page.keyboard.press(UNDO);
    await expect.poll(() => saved(server, BOX)).toEqual(before);
  });

  test("the same in a connector diagram, which keeps size and place together", async ({ page, server }) => {
    await openDiagram(page, CONNECTOR);
    const before = await saved(server, END, CONNECTOR);
    expect(before.position).not.toBeNull();
    const saves = savesOf(page, CONNECTOR);
    await node(page, END).click();
    await drag(page, await middle(frame(page, END).locator(".react-flow__resize-control.handle.top.left")), -30, -20);
    await waitUntil(async () => (await saved(server, END, CONNECTOR)).size);
    expect((await saved(server, END, CONNECTOR)).position).not.toEqual(before.position);
    expect(saves).toEqual(["layout"]);
    await page.keyboard.press(UNDO);
    await expect.poll(() => saved(server, END, CONNECTOR)).toEqual(before);
  });
});

test.describe("a double-click on a line", () => {
  type Line = { id: string; detailKey: string | null; layout: { points?: { x: number; y: number }[] } };
  const lineOf = async (server: Server): Promise<Line> => (await api(server, `/diagrams/${KEY}`)).edges.find((e: Line) => e.detailKey);
  const again = async (server: Server, id: string): Promise<Line> => (await api(server, `/diagrams/${KEY}`)).edges.find((e: Line) => e.id === id);

  /** Select the line and note where its grips are on screen; then let it go. End grips lie half on a box, so there a point inside the grip on the line's side is taken. */
  async function gripPlaces(page: Page, id: string): Promise<{ name: string; x: number; y: number }[]> {
    await page.getByTestId(`edge-${id}`).click();
    await expect(page.getByTestId("grip-source")).toBeVisible();
    await page.waitForTimeout(300);
    const places = await page.evaluate((edge) => {
      const line = document.querySelector<SVGPathElement>(`[data-testid="rf__edge-${edge}"] path.react-flow__edge-path`)!;
      const m = line.getScreenCTM()!;
      const on = (len: number) => {
        const p = line.getPointAtLength(len);
        return { x: m.a * p.x + m.e, y: m.d * p.y + m.f };
      };
      const total = line.getTotalLength();
      return [...document.querySelectorAll<HTMLElement>(".edge-grip")].map((g) => {
        const name = g.dataset.testid!;
        const r = g.getBoundingClientRect();
        const c = name === "grip-source" ? on(5) : name === "grip-target" ? on(total - 5) : { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        return { name, ...c };
      });
    }, id);
    await clickEmptyCanvas(page);
    await expect(page.locator(".edge-grip")).toHaveCount(0);
    return places;
  }

  test("opens the connector wherever on the line it is, also where the first click brings up a grip", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const line = await lineOf(server);
    const saves = savesOf(page);
    const places = await gripPlaces(page, line.id);
    expect(places.map((p) => p.name)).toEqual(expect.arrayContaining(["grip-source", "grip-target", "grip-seg-0"]));
    let onLine = 0;
    for (const p of places) {
      // the ends can be covered by the box they touch: only what is the line's own
      const own = await page.evaluate(
        ([x, y, id]) => !!document.elementFromPoint(x as number, y as number)?.closest(`[data-testid="rf__edge-${id}"], [data-testid="edge-${id}"]`),
        [p.x, p.y, line.id],
      );
      if (!own) continue;
      onLine++;
      await page.mouse.dblclick(p.x, p.y);
      await expect.poll(() => hash(page), { message: p.name }).toBe(`#/d/${encodeURIComponent(line.detailKey!)}`);
      await openDiagram(page, KEY);
    }
    expect(onLine).toBeGreaterThanOrEqual(3);
    expect(saves).toEqual([]);
  });

  test("keeps the shape of a line shaped by hand; on a grip of a selected line it still goes back to the automatic shape", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const line = await lineOf(server);
    await page.getByTestId(`edge-${line.id}`).click();
    const grip = page.locator('[data-testid^="grip-seg-"]').first();
    const across = (await grip.evaluate((el) => getComputedStyle(el).cursor)) === "ns-resize";
    await drag(page, await middle(grip), across ? 0 : 30, across ? 30 : 0);
    const points = await waitUntil(async () => (await again(server, line.id)).layout.points);
    await page.waitForTimeout(500);
    await clickEmptyCanvas(page);

    const place = (await gripPlaces(page, line.id)).find((p) => p.name.startsWith("grip-seg-"))!;
    await page.mouse.dblclick(place.x, place.y);
    await expect.poll(() => hash(page)).toBe(`#/d/${encodeURIComponent(line.detailKey!)}`);
    expect((await again(server, line.id)).layout.points).toEqual(points);

    // Selected first, with a pause: now the grip was there when the double-click began.
    await openDiagram(page, KEY);
    await page.mouse.click(place.x, place.y);
    await expect(page.getByTestId("grip-source")).toBeVisible();
    await page.waitForTimeout(900);
    await page.mouse.dblclick(place.x, place.y);
    await waitUntil(async () => (await again(server, line.id)).layout.points === undefined);
    expect(await hash(page)).toBe(`#/d/${KEY}`);
  });
});
