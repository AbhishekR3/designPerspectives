/** Stage P5: nothing spills, overlaps or is cut off at the usual window sizes, with long names. Geometry, not pixels. */
import { type Locator, type Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { api, clickEmptyCanvas, expect, node, openAdvanced, openDiagram, outsideWindow, ROLE_USERS, sizeTo, test, type Server } from "./fixtures.js";

type Box = { x: number; y: number; width: number; height: number };
const SIZES = [
  { width: 1024, height: 640 },
  { width: 1280, height: 760 },
  { width: 1440, height: 900 },
] as const;
const KEY = "containers-internet-banking-system";
const LONG = "Mobile application for retail and business customers on iOS and Android with offline support and many more words to fill the line";
const TOKEN = "x".repeat(80);
/** A line of the demo that uses a contract: the listener that reads the message of the payments service. */
const CONTRACT_LINE = "event-listener--payment-events";

const box = async (l: Locator): Promise<Box> => (await l.boundingBox())!;
const byId = (page: Page, id: string) => page.getByTestId(id);

/** True when the two rectangles share no area (touching edges do not count; half a pixel of slack for rounding). */
export function noOverlap(a: Box, b: Box): boolean {
  const e = 0.5;
  return a.x + a.width <= b.x + e || b.x + b.width <= a.x + e || a.y + a.height <= b.y + e || b.y + b.height <= a.y + e;
}
const inside = (inner: Box, outer: Box, slack = 1) =>
  inner.x >= outer.x - slack && inner.y >= outer.y - slack && inner.x + inner.width <= outer.x + outer.width + slack && inner.y + inner.height <= outer.y + outer.height + slack;
const send = (server: Server, method: string, p: string, body?: unknown, draft?: string) =>
  fetch(server.url + "api" + p, {
    method,
    headers: { "Content-Type": "application/json", ...(draft ? { "X-DP-Model": `draft:${draft}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function openPalette(page: Page) {
  const t = byId(page, "palette-toggle");
  if ((await t.getAttribute("aria-expanded")) !== "true") await t.click();
  await expect(byId(page, "add-container")).toBeVisible();
}
/**
 * Press Apply… of a draft with a new box. The strip above the diagram fills in while the draft loads, and its buttons move with it: a
 * click in that moment can miss. The number of layout changes comes last, once the page has placed the new boxes.
 */
async function pressApply(page: Page) {
  await expect(byId(page, "draft-banner").getByTestId("change-summary")).toContainText("layout");
  await byId(page, "draft-apply").click();
}
async function openRightPanel(page: Page) {
  if (await byId(page, "panel-open").isVisible()) await byId(page, "panel-open").click();
  await expect(byId(page, "panel")).toBeVisible();
}
const noPageScroll = async (page: Page) => (await outsideWindow(page)).x <= 0;
const noScrollX = (l: Locator) => l.evaluate((e) => e.scrollWidth <= e.clientWidth);
const bars = (page: Page) => ({ nav: byId(page, "bar-nav"), actions: byId(page, "bar-actions"), tools: byId(page, "bar-tools"), flows: byId(page, "flows-menu") });
/** The visible buttons of a bar that stick out of it (a bar's box can stay in place while its buttons run on under the next bar). */
const buttonsOutside = (l: Locator) =>
  l.evaluate((bar) => {
    const b = bar.getBoundingClientRect();
    return [...bar.querySelectorAll("button")]
      .filter((x) => x.offsetParent !== null)
      .filter((x) => {
        const r = x.getBoundingClientRect();
        return r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1;
      })
      .map((x) => x.getAttribute("aria-label") ?? x.textContent ?? "");
  });
async function expectBarsApart(page: Page) {
  const boxes: [string, Box][] = [];
  for (const [k, l] of Object.entries(bars(page))) boxes.push([k, await box(l)]);
  const at = (i: number) => boxes[i]!;
  const wrap = await box(byId(page, "canvas-wrap"));
  for (const [k, b] of boxes) expect(inside(b, wrap), `${k} inside the canvas`).toBe(true);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(noOverlap(at(i)[1], at(j)[1]), `${at(i)[0]} / ${at(j)[0]}`).toBe(true);
  for (const [k, l] of Object.entries(bars(page))) expect(await buttonsOutside(l), `${k}: buttons outside the bar`).toEqual([]);
}

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test("the bars, the dock, the palette and the zoom buttons do not overlap", async ({ page }) => {
      await openDiagram(page, KEY);
      await node(page, "mobile-app").click();
      await openPalette(page);
      await byId(page, "dock-tags").click();
      await expect(byId(page, "dock")).toBeVisible();
      await page.waitForTimeout(300);
      await expectBarsApart(page);
      const wrap = await box(byId(page, "canvas-wrap"));
      const dock = await box(byId(page, "dock"));
      const palette = await box(byId(page, "palette"));
      expect(noOverlap(dock, await box(page.locator(".react-flow__controls"))), "dock / zoom buttons").toBe(true);
      expect(noOverlap(dock, palette), "dock / palette").toBe(true);
      expect(noOverlap(palette, await box(byId(page, "flows-menu"))), "palette / flows").toBe(true);
      expect(inside(dock, wrap), "dock inside the canvas").toBe(true);
      expect(inside(palette, wrap), "palette inside the canvas").toBe(true);
      // The quick bar above the selected box is whole: inside the canvas, not under a bar.
      const qb = await box(page.locator(".quick-bar"));
      expect(inside(qb, wrap), "quick bar inside the canvas").toBe(true);
      for (const [k, l] of Object.entries(bars(page))) expect(noOverlap(qb, await box(l)), `quick bar / ${k}`).toBe(true);
      expect(await noPageScroll(page)).toBe(true);
      expect(await noScrollX(page.locator(".sidebar"))).toBe(true);
      // With the right panel open the canvas column is at its narrowest.
      await openRightPanel(page);
      expect(await noScrollX(byId(page, "panel"))).toBe(true);
      expect(await noPageScroll(page)).toBe(true);
      expect((await box(byId(page, "canvas-wrap"))).width).toBeGreaterThanOrEqual(419);
      await page.waitForTimeout(300);
      await expectBarsApart(page);
    });

    test("fit-to-view leaves the palette, the bars, the dock and the zoom buttons free", async ({ page }) => {
      await openDiagram(page, KEY);
      await openPalette(page);
      await page.keyboard.press("Control+0");
      await page.waitForTimeout(500);
      const covered = [await box(byId(page, "palette")), await box(byId(page, "topbar")), await box(byId(page, "dock")), await box(page.locator(".react-flow__controls"))];
      const nodes = page.locator('[data-testid^="node-"], [data-testid="boundary"]');
      const n = await nodes.count();
      expect(n).toBeGreaterThan(5);
      for (let i = 0; i < n; i++) {
        const b = await box(nodes.nth(i));
        for (const c of covered) expect(noOverlap(b, c), `box ${i} is clear of the floating controls`).toBe(true);
      }
      // The zoom buttons' own fit button does the same.
      await page.locator(".react-flow__controls-fitview").click();
      await page.waitForTimeout(500);
      for (let i = 0; i < n; i++) expect(noOverlap(await box(nodes.nth(i)), covered[0]!), `box ${i} is clear of the palette`).toBe(true);
    });
  });
}

test("the path at the top says the name of the diagram on screen at every width, however many buttons stand before it", async ({ page }) => {
  await openDiagram(page, "components-api-application");
  const last = byId(page, "breadcrumb").locator(".crumb.last .crumb-label");
  await expect(last).toHaveText("API Application");
  const cut: string[] = [];
  for (const width of [1100, 1160, 1240, 1320, 1440, 1600, 1760, 1920, 2200]) {
    await sizeTo(page, width, 800);
    const part = await last.evaluate((e) => e.clientWidth / e.scrollWidth);
    if (part < 0.5) cut.push(`${width}: ${Math.round(part * 100)}%`);
  }
  expect(cut).toEqual([]);
});

test("the names before it in the path are cut first, and the name of the diagram on screen only when they are as short as they get", async ({ page }) => {
  await openDiagram(page, "components-api-application");
  const labels = byId(page, "breadcrumb").locator(".crumb-label");
  await expect(labels).toHaveCount(4);
  const seen: string[] = [];
  for (let width = 1100; width <= 1500; width += 25) {
    await sizeTo(page, width, 800);
    // A few pixels of the whole path missing: the names before it give way, not a letter of the last one.
    const whole = await labels.nth(3).evaluate((e) => e.clientWidth >= e.scrollWidth);
    const before = await labels.nth(0).evaluate((e) => e.clientWidth);
    if (!whole && before > 60) seen.push(`${width}`);
  }
  expect(seen).toEqual([]);
});

test("the tools stay in one place through the steps of a flow, beside its card", async ({ page }) => {
  for (const width of [1280, 1440, 1700]) {
    await sizeTo(page, width, 900);
    await openDiagram(page, "landscape");
    await openDiagram(page, "flow-make-a-payment");
    await expect(byId(page, "step-counter")).toBeVisible();
    const places = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const [tools, card] = [await box(byId(page, "bar-tools")), await box(byId(page, "player"))];
      places.add(`${Math.round(tools.x)},${Math.round(tools.y)}`);
      expect(tools.y, `${width} px, step ${i}: beside the card, not below it`).toBeLessThan(card.y);
      expect(card.width).toBe(360);
      await byId(page, "step-next").click();
    }
    expect([...places], `${width} px`).toHaveLength(1);
  }
});

test.describe("a flow, for a person who opened neither panel", () => {
  test.use({ newPerson: true });
  test("a flow opens at a size that can be read: beside its card where that leaves more room, and clear of it", async ({ page }) => {
    const zoom = () => page.evaluate(() => Number(/scale\(([\d.]+)\)/.exec(document.querySelector<HTMLElement>(".react-flow__viewport")!.style.transform)![1]));
    for (const [width, height, least] of [
      [1440, 900, 0.4],
      [1024, 768, 0.24],
    ] as const) {
      await sizeTo(page, width, height);
      await page.reload();
      await openDiagram(page, "landscape");
      await openDiagram(page, "flow-make-a-payment");
      await expect(byId(page, "step-counter")).toBeVisible();
      await page.keyboard.press("Control+0");
      await page.waitForTimeout(500);
      expect(await zoom(), `${width} by ${height}`).toBeGreaterThan(least);
      const covered = [await box(byId(page, "player")), await box(byId(page, "bar-nav")), await box(byId(page, "bar-tools")), await box(page.locator(".react-flow__controls"))];
      const nodes = page.locator('[data-testid^="node-"]');
      for (let i = 0; i < (await nodes.count()); i++) {
        const b = await box(nodes.nth(i));
        for (const c of covered) expect(noOverlap(b, c), `${width} px: box ${i} is clear of the card, the bars and the zoom buttons`).toBe(true);
      }
    }
  });
});

test("a new box that a filter hides does not draw the view to it while another box is dragged", async ({ page, server }) => {
  await sizeTo(page, 1440, 900);
  await openDiagram(page, KEY);
  await byId(page, "dock-tech").click();
  const tech = byId(page, "overlay-@tech");
  await expect(tech).toBeVisible();
  if ((await tech.getAttribute("aria-pressed")) !== "true") await tech.click();
  await page.locator('[data-testid^="chip-"]').last().click(); // "No value", which a new box has
  await byId(page, "filter-hide").click();
  const count = async () => ((await api(server, "/state")).elements as unknown[]).length;
  const had = await count();
  await byId(page, "add-container").click();
  await expect.poll(count).toBe(had + 1);
  await page.waitForTimeout(600);
  // Move the view away from where the new box is, below the others.
  for (let i = 0; i < 4; i++) await page.locator(".react-flow__controls-zoomin").click();
  await page.waitForTimeout(400);
  const empty = await page.evaluate(() => {
    for (let y = 180; y < 420; y += 10) for (let x = 460; x < 1100; x += 10) if (document.elementFromPoint(x, y)?.classList.contains("react-flow__pane")) return { x, y };
    return null;
  });
  expect(empty).not.toBeNull();
  await page.mouse.move(empty!.x, empty!.y);
  await page.mouse.down();
  await page.mouse.move(empty!.x, empty!.y + 440, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const view = () => page.evaluate(() => document.querySelector<HTMLElement>(".react-flow__viewport")!.style.transform);
  const mine = await view();
  const free = await page.evaluate(() => {
    const all = [...document.querySelectorAll('[data-testid^="node-"]')].map((e) => e.getBoundingClientRect());
    const r = all.find((b) => b.x > 460 && b.right < 1120 && b.y > 180 && b.bottom < 760);
    return r ? { x: r.x + r.width / 2, y: r.y + r.height * 0.8 } : null;
  });
  expect(free).not.toBeNull();
  await page.mouse.move(free!.x, free!.y);
  await page.mouse.down();
  await page.mouse.move(free!.x + 40, free!.y, { steps: 6 });
  await page.waitForTimeout(400);
  expect(await view()).toBe(mine);
  await page.mouse.up();
});

test("a lens that opens the dock with its colours: the diagram is fitted above it, unless the person moved the view", async ({ page }) => {
  await sizeTo(page, 1440, 900);
  await openDiagram(page, KEY);
  const lowest = () => page.evaluate(() => Math.max(...[...document.querySelectorAll('[data-testid^="node-"]')].map((e) => e.getBoundingClientRect().bottom)));
  await page.getByTestId("lens-select").selectOption("security");
  await expect(page.locator(".dock-panel")).toBeVisible();
  await page.waitForTimeout(500); // the view has moved
  expect(await lowest()).toBeLessThanOrEqual((await box(byId(page, "dock"))).y);
  // The person's own view stays.
  await page.mouse.move(1000, 200);
  await page.mouse.wheel(0, -200);
  await page.waitForTimeout(300);
  const view = () => page.evaluate(() => document.querySelector<HTMLElement>(".react-flow__viewport")!.style.transform);
  const mine = await view();
  await page.getByTestId("lens-select").selectOption("engineer");
  await page.waitForTimeout(500);
  expect(await view()).toBe(mine);
  // Also one that the zoom buttons made.
  await page.reload();
  await expect(page.getByTestId("lens-select")).toHaveValue("engineer");
  await page.waitForTimeout(500);
  for (let i = 0; i < 3; i++) await page.locator(".react-flow__controls-zoomin").click();
  await page.waitForTimeout(300);
  const zoomed = await view();
  await page.getByTestId("lens-select").selectOption("security");
  await expect(page.locator(".dock-panel")).toBeVisible();
  await page.waitForTimeout(500);
  expect(await view()).toBe(zoomed);
});

test.describe("long names", () => {
  test.use({ viewport: { width: 1280, height: 760 } });

  test("120 characters with spaces, and 80 without: the text stays in the box, the panel and the bars", async ({ page, server }) => {
    await send(server, "PATCH", "/elements/mobile-app", { name: LONG, description: `${LONG} ${TOKEN}` });
    await send(server, "PATCH", "/elements/web-application", { name: TOKEN });
    await send(server, "PATCH", "/elements/internet-banking-system", { name: LONG });
    const d = (await (await send(server, "GET", `/diagrams/${KEY}`)).json()) as { edges: { id: string; source: string }[] };
    const edge = d.edges[0]!;
    await send(server, "PATCH", `/relationships/${edge.id}`, { description: `${LONG} ${TOKEN}` });
    await page.reload();
    await openDiagram(page, KEY);
    for (const id of ["mobile-app", "web-application"]) {
      const n = await box(node(page, id));
      const parts = node(page, id).locator(".c4-content > *, .c4-title, .c4-name, .c4-desc");
      for (let i = 0; i < (await parts.count()); i++) expect(inside(await box(parts.nth(i)), n, 1.5), `${id}: text part ${i} inside the box`).toBe(true);
      expect(
        await node(page, id)
          .locator(".c4-name")
          .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      ).toBe(true);
    }
    // The boundary label stays within the boundary.
    const boundary = await box(byId(page, "boundary"));
    expect(inside(await box(page.locator(".boundary-label")), boundary, 1.5)).toBe(true);
    expect(inside(await box(page.locator(".boundary-foot")), boundary, 1.5)).toBe(true);
    // An edge label with a long description keeps its maximum width and is clamped.
    const label = await box(byId(page, `edge-${edge.id}`));
    expect(label.width).toBeLessThanOrEqual(181);
    expect(label.height).toBeLessThan(120);
    // The breadcrumb stays inside its bar, and the bars do not overlap.
    expect(inside(await box(byId(page, "breadcrumb")), await box(byId(page, "bar-nav")), 1)).toBe(true);
    await expectBarsApart(page);
    // The panel has no horizontal scroll, for a box and for a line.
    await node(page, "mobile-app").click();
    await expect(byId(page, "object-panel")).toBeVisible();
    expect(await noScrollX(byId(page, "panel"))).toBe(true);
    const panel = await box(byId(page, "panel"));
    for (const sel of [".panel-kind", "[data-testid=field-name]", "[data-testid=field-description]"]) expect(inside(await box(page.locator(`.panel ${sel}`).first()), panel, 1)).toBe(true);
    await clickEmptyCanvas(page); // the selected box's quick bar can cover the next box
    await node(page, "web-application").click();
    expect(await noScrollX(byId(page, "panel"))).toBe(true);
    await clickEmptyCanvas(page);
    await byId(page, `edge-${edge.id}`).click();
    await expect(byId(page, "edge-panel")).toBeVisible();
    expect(await noScrollX(byId(page, "panel"))).toBe(true);
    expect(await noPageScroll(page)).toBe(true);
  });

  test("the sidebar truncates long names and keeps its marks and buttons", async ({ page, server }) => {
    await send(server, "PATCH", "/elements/internet-banking-system", { name: LONG });
    await send(server, "PATCH", "/elements/mainframe-banking-system", { name: TOKEN });
    await send(server, "POST", "/tag-groups", {
      name: `Group ${LONG}`,
      values: [
        { name: LONG, color: "#ff0000" },
        { name: TOKEN, color: "#00ff00" },
      ],
    });
    await page.reload();
    await openDiagram(page, KEY);
    const side = await box(page.locator(".sidebar"));
    expect(await noScrollX(page.locator(".sidebar"))).toBe(true);
    for (const row of [byId(page, `diagram-${KEY}`), byId(page, "diagram-containers-mainframe-banking-system")]) {
      expect(inside(await box(row), side, 1)).toBe(true);
      expect(
        await row
          .locator(".tree-label")
          .first()
          .evaluate((e) => getComputedStyle(e).textOverflow),
      ).toBe("ellipsis");
    }
    // The delete button of the tag group is still inside the sidebar.
    const del = page.locator(".sidebar").getByRole("button", { name: /^Delete Group/ });
    await del.scrollIntoViewIfNeeded();
    expect(inside(await box(del), side, 1)).toBe(true);
  });

  test.describe("with the details panel folded, as it starts", () => {
    test.use({ newPerson: true });
    test("a draft with a 70-character title at 1024x640: the buttons stay in view, the strip is at most two rows", async ({ page, server }) => {
      await page.setViewportSize({ width: 1024, height: 640 });
      const title = "Split the API into accounts and payments services next quarter ok!!";
      expect(title.length).toBe(67);
      const id = ((await (await send(server, "POST", "/drafts", { title: `${title}123` })).json()) as { id: string }).id;
      await page.reload();
      await openDiagram(page, KEY);
      await byId(page, `draft-${id}`).click();
      const strip = byId(page, "draft-banner");
      await expect(strip).toBeVisible();
      const view = { x: 0, y: 0, width: 1024, height: 640 };
      for (const t of ["draft-apply", "draft-discard", "draft-exit"]) {
        await expect(byId(page, t)).toBeVisible();
        expect(inside(await box(byId(page, t)), view, 0.5), `${t} is inside the window`).toBe(true);
      }
      const s = await box(strip);
      expect(s.height).toBeLessThanOrEqual(90);
      expect(inside(s, view, 0.5)).toBe(true);
      // Counts are compact chips on one line each; the full title is in the tooltip.
      for (const c of await byId(page, "change-summary").locator(".change-count").all()) expect((await box(c)).height).toBeLessThan(30);
      await expect(byId(page, "strip-title")).toHaveAttribute("title", /Draft: Split the API/);
      expect(await byId(page, "strip-title").evaluate((e) => getComputedStyle(e).textOverflow)).toBe("ellipsis");
      expect(await noPageScroll(page)).toBe(true);
      // The same at the narrowest canvas column (right panel open).
      await openRightPanel(page);
      const narrow = await box(strip);
      expect(narrow.height).toBeLessThanOrEqual(120);
      for (const t of ["draft-apply", "draft-discard", "draft-exit"]) expect(inside(await box(byId(page, t)), view, 0.5), `${t} is inside the window (narrow)`).toBe(true);
    });
  });
});

test.describe("the quick bar", () => {
  test.use({ viewport: { width: 1024, height: 640 } });

  test("stays whole inside the canvas: below a box at the top, and moved in from the edge", async ({ page }) => {
    await openDiagram(page, KEY);
    const wrap = await box(byId(page, "canvas-wrap"));
    const check = async (what: string) => {
      await page.waitForTimeout(300);
      const qb = await box(page.locator(".quick-bar"));
      expect(inside(qb, wrap, 1), `${what}: inside the canvas`).toBe(true);
      for (const [k, l] of Object.entries(bars(page))) expect(noOverlap(qb, await box(l)), `${what}: quick bar / ${k}`).toBe(true);
    };
    // The box at the very top of the diagram: its bar cannot go above it, so it goes below.
    await node(page, "personal-banking-customer").click();
    await check("top box");
    // Slide the view (drag empty canvas) so the box is at the right edge, then at the left edge.
    for (const [x0, dx, edge] of [
      [wrap.x + 245, wrap.width * 0.5, "right"],
      [wrap.x + wrap.width * 0.92, -wrap.width * 0.95, "left"],
    ] as const) {
      const before = await box(node(page, "personal-banking-customer"));
      const y = wrap.y + wrap.height * 0.55;
      // Start the drag on empty canvas (not on a box, a line or a bar), searching from x0 away from the edge.
      const startX = await page.evaluate(
        ([x0, y, step]) => {
          for (let x = x0; x > 0 && x < innerWidth; x += step) {
            const el = document.elementFromPoint(x, y);
            if (el?.closest(".react-flow__pane") && !el.closest(".react-flow__node, .react-flow__edge, .react-flow__edgelabel-renderer")) return x;
          }
          return x0;
        },
        [x0, y, dx > 0 ? 10 : -10] as const,
      );
      await page.mouse.move(startX, y);
      await page.mouse.down();
      await page.mouse.move(startX + dx, y, { steps: 8 });
      await page.mouse.up();
      const after = await box(node(page, "personal-banking-customer"));
      expect(Math.abs(after.x - before.x), "the view was moved").toBeGreaterThan(80);
      await check(`box near the ${edge} edge`);
    }
  });
});

test.describe("panels and the palette", () => {
  test("the Add list folds to a button and remembers it", async ({ page }) => {
    await openDiagram(page, "landscape");
    await expect(byId(page, "palette-toggle")).toHaveAttribute("aria-expanded", "true");
    await expect(byId(page, "add-person")).toBeVisible();
    await byId(page, "palette-toggle").click();
    await expect(byId(page, "palette-toggle")).toHaveAttribute("aria-expanded", "false");
    await expect(byId(page, "add-person")).toHaveCount(0);
    expect((await box(byId(page, "palette"))).width).toBeLessThan(110);
    await page.reload();
    await expect(byId(page, "palette-toggle")).toHaveAttribute("aria-expanded", "false");
    await byId(page, "palette-toggle").click();
    await page.reload();
    await expect(byId(page, "palette-toggle")).toHaveAttribute("aria-expanded", "true");
    await expect(byId(page, "add-person")).toBeVisible();
  });

  test("the Add list stays open on a narrow canvas for a person who opened it, and scrolls inside itself on a short window", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 760 });
    await page.reload();
    await openDiagram(page, KEY);
    await expect(byId(page, "palette-toggle")).toHaveAttribute("aria-expanded", "true");
    await page.setViewportSize({ width: 1500, height: 520 });
    await page.reload();
    await openDiagram(page, KEY);
    await expect(byId(page, "palette-toggle")).toHaveAttribute("aria-expanded", "true");
    await byId(page, "dock-tags").click();
    const dock = await box(byId(page, "dock"));
    const palette = await box(byId(page, "palette"));
    expect(noOverlap(dock, palette)).toBe(true);
    expect(await page.locator(".palette-scroll").evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
  });

  test("resizing the sidebars cannot shrink the canvas below 420 px; the window re-clamps them", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.reload();
    await openDiagram(page, KEY);
    const canvas = () => page.locator(".canvas-wrap").evaluate((e) => e.getBoundingClientRect().width);
    const drag = async (id: string, dx: number) => {
      const r = await box(byId(page, id));
      await page.mouse.move(r.x + 2, r.y + 200);
      await page.mouse.down();
      await page.mouse.move(r.x + 2 + dx, r.y + 200, { steps: 8 });
      await page.mouse.up();
    };
    await drag("resize-left", 600);
    expect(await canvas()).toBeGreaterThanOrEqual(419);
    await drag("resize-left", -600);
    await drag("resize-right", -600);
    expect(await canvas()).toBeGreaterThanOrEqual(419);
    await page.setViewportSize({ width: 1500, height: 760 });
    await page.waitForTimeout(200);
    await drag("resize-right", -500);
    await page.setViewportSize({ width: 1100, height: 760 });
    await page.waitForTimeout(300);
    expect(await canvas()).toBeGreaterThanOrEqual(419);
    expect(await noPageScroll(page)).toBe(true);
  });

  test("the right panel folds to a rail with a marker, and opens again; the choice is remembered", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.reload();
    await openDiagram(page, KEY);
    await expect(byId(page, "panel")).toBeVisible();
    const before = (await box(byId(page, "canvas-wrap"))).width;
    await byId(page, "panel-close").click();
    await expect(byId(page, "panel")).toBeHidden();
    await expect(byId(page, "panel-rail")).toBeVisible();
    expect((await box(byId(page, "canvas-wrap"))).width).toBeGreaterThan(before + 200);
    await expect(byId(page, "panel-selected")).toHaveCount(0);
    // Selecting does not force it open, but marks the rail.
    await node(page, "mobile-app").click();
    await expect(byId(page, "panel")).toBeHidden();
    await expect(byId(page, "panel-selected")).toBeVisible();
    await page.reload();
    await expect(byId(page, "panel-rail")).toBeVisible();
    await byId(page, "panel-open").click();
    await expect(byId(page, "panel")).toBeVisible();
    await expect(byId(page, "panel-rail")).toHaveCount(0);
    await page.reload();
    await expect(byId(page, "panel")).toBeVisible();
  });

  test("a window under 1100 px keeps the right panel open for a person who opened it; under 760 px both panels are folded, and the rail says why", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 640 });
    await page.reload();
    await openDiagram(page, KEY);
    await expect(byId(page, "panel")).toBeVisible();
    await expect(byId(page, "panel-rail")).toHaveCount(0);
    await page.setViewportSize({ width: 700, height: 600 });
    await page.waitForTimeout(300);
    await expect(page.locator(".sidebar")).toHaveCount(0);
    await expect(byId(page, "panel")).toBeHidden();
    await expect(byId(page, "canvas")).toBeVisible();
    expect(await noPageScroll(page)).toBe(true);
    expect((await box(byId(page, "canvas-wrap"))).width).toBeGreaterThan(600);
    await byId(page, "panel-open").click();
    await expect(byId(page, "toast-info")).toContainText("The window is too narrow for the details panel.");
    await expect(byId(page, "panel")).toBeHidden();
    // The choice made in a wider window is still the choice.
    await page.setViewportSize({ width: 1024, height: 640 });
    await expect(byId(page, "panel")).toBeVisible();
  });
});

test.describe("dialogs at 1024x640", () => {
  test.use({ viewport: { width: 1024, height: 640 } });
  const view = { x: 0, y: 0, width: 1024, height: 640 };

  test("the apply dialog fits the window with its buttons in view", async ({ page, server }) => {
    const id = ((await (await send(server, "POST", "/drafts", { title: "Many additions" })).json()) as { id: string }).id;
    for (let i = 0; i < 30; i++) await send(server, "POST", "/elements", { kind: "person", name: `Person ${i} ${LONG}` }, id);
    await page.reload();
    await openDiagram(page, KEY);
    await byId(page, `draft-${id}`).click();
    await pressApply(page);
    const dialog = page.getByRole("dialog");
    await expect(byId(page, "apply-confirm")).toBeVisible();
    await expect(dialog.getByTestId("change-list")).toBeVisible();
    expect(inside(await box(dialog), view, 0.5)).toBe(true);
    expect(inside(await box(byId(page, "apply-confirm")), view, 0.5)).toBe(true);
    expect(await dialog.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true); // it scrolls inside
    expect(await noScrollX(dialog)).toBe(true);
    await page.keyboard.press("Escape");
  });

  test("Move to… fits the window with its buttons in view", async ({ page, server }) => {
    for (let i = 0; i < 25; i++) await send(server, "POST", "/elements", { kind: "softwareSystem", name: `System ${i} ${LONG}` });
    await page.reload();
    await openDiagram(page, KEY);
    await node(page, "mobile-app").click({ button: "right" });
    await byId(page, "ctx-move").click();
    const dialog = byId(page, "move-dialog");
    await expect(dialog).toBeVisible();
    expect(inside(await box(dialog), view, 0.5)).toBe(true);
    for (const t of ["move-confirm", "move-cancel"]) expect(inside(await box(byId(page, t)), view, 0.5), t).toBe(true);
    expect(await noScrollX(dialog)).toBe(true);
    await page.keyboard.press("Escape");
  });

  test("a dialog with a very long title wraps it and keeps its buttons", async ({ page, server }) => {
    await send(server, "PATCH", "/elements/mobile-app", { name: `${LONG} ${TOKEN}` });
    await page.reload();
    await openDiagram(page, KEY);
    await node(page, "mobile-app").click({ button: "right" });
    await byId(page, "ctx-move").click();
    const dialog = byId(page, "move-dialog");
    expect(inside(await box(dialog), view, 0.5)).toBe(true);
    expect(await noScrollX(dialog)).toBe(true);
    expect(inside(await box(byId(page, "move-cancel")), view, 0.5)).toBe(true);
    await page.keyboard.press("Escape");
  });
});

test.describe("feedback", () => {
  test("a thin loading bar shows while another diagram loads", async ({ page }) => {
    await openDiagram(page, "landscape");
    await expect(byId(page, "loading-bar")).toHaveCount(0);
    await page.route("**/api/diagrams/**", async (route) => {
      await new Promise((r) => setTimeout(r, 900));
      await route.continue();
    });
    await byId(page, `diagram-${KEY}`).click();
    await expect(byId(page, "loading-bar")).toBeVisible();
    expect(await box(byId(page, "loading-bar"))).toMatchObject({ height: 2 });
    await expect(byId(page, "loading-bar")).toHaveCount(0);
    await expect(byId(page, `crumb-${KEY}`)).toBeVisible();
  });

  test("a button that starts a request shows it is busy", async ({ page, server }) => {
    const id = ((await (await send(server, "POST", "/drafts", { title: "Busy" })).json()) as { id: string }).id;
    await send(server, "POST", "/elements", { kind: "person", name: "Someone" }, id);
    await page.reload();
    await openDiagram(page, "landscape");
    await byId(page, `draft-${id}`).click();
    await pressApply(page);
    await expect(byId(page, "apply-confirm")).toBeEnabled();
    await page.route("**/api/drafts/*/apply", async (route) => {
      await new Promise((r) => setTimeout(r, 900));
      await route.continue();
    });
    await byId(page, "apply-confirm").click();
    await expect(byId(page, "apply-confirm")).toHaveAttribute("aria-busy", "true");
    await expect(byId(page, "toast-success")).toBeVisible();
  });
});

test.describe("details", () => {
  test("every icon-only button has a name and a tooltip, and the help card lists the shortcuts", async ({ page }) => {
    await openDiagram(page, KEY);
    await node(page, "mobile-app").click();
    await byId(page, "dock-tags").click();
    const bad = await page.evaluate(() =>
      [...document.querySelectorAll("button")]
        .filter((b) => !/[A-Za-z0-9]/.test(b.textContent ?? "") && b.offsetParent !== null)
        .filter((b) => !b.getAttribute("aria-label") || !(b.getAttribute("title") || b.closest("[title]")))
        .map((b) => b.outerHTML.slice(0, 120)),
    );
    expect(bad).toEqual([]);
    await byId(page, "help").click();
    await byId(page, "help-entry-keys").click();
    const rows = await byId(page, "help-shortcuts").locator(".key-row").allTextContents();
    const text = rows.join(" | ");
    for (const key of ["?", "K", "F2", "Delete", "Arrow", "Shift+click", "C", "V", "D", "Z", "Shift+F10", "Escape"]) expect(text, key).toContain(key);
    // One Escape goes back to the entries, the next one closes the card.
    await page.keyboard.press("Escape");
    await expect(byId(page, "help-entry-keys")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(byId(page, "help-card")).toHaveCount(0);
  });
});

test.describe("the first-run card", () => {
  test.use({ project: "empty" });
  for (const width of [1280, 1440]) {
    test(`is centred in the free canvas area at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 760 });
      await page.reload();
      const card = byId(page, "empty-state");
      await expect(card).toBeVisible();
      await page.waitForTimeout(300);
      const c = await box(card);
      const wrap = await box(byId(page, "canvas-wrap"));
      const palette = await box(byId(page, "palette"));
      const controls = await box(page.locator(".react-flow__controls"));
      expect(noOverlap(c, palette)).toBe(true);
      expect(noOverlap(c, controls)).toBe(true);
      expect(noOverlap(c, await box(byId(page, "topbar")))).toBe(true);
      expect(inside(c, wrap)).toBe(true);
      const left = palette.x + palette.width;
      const right = controls.x;
      expect(Math.abs(c.x + c.width / 2 - (left + right) / 2)).toBeLessThan(40);
    });
  }
});

test.describe("collapsed palette", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test("is only its button, not an empty box", async ({ page }) => {
    await expect(page.getByTestId("add-softwareSystem").or(page.getByTestId("add-container")).first()).toBeVisible();
    await page.getByTestId("palette-toggle").click();
    const b = await page.locator(".palette").boundingBox();
    expect(b!.height).toBeLessThan(50);
  });
});

// Import code and BMO (COD-02): nothing spills or is cut off at the usual window sizes.
const IMPORT_FILE = {
  schemaVersion: 1,
  level: "c2",
  objects: [
    { id: "ledger-service", type: "container", name: `Ledger Service ${LONG}`, parent: "internet-banking-system", description: LONG, evidence: [{ kind: "user", note: "The team said so." }] },
    { id: "ledger-events", type: "container", name: "Ledger Events", parent: "internet-banking-system", archType: "queue" },
  ],
  relationships: [{ source: "ledger-service", target: "ledger-events", description: "Publishes ledger events to" }],
};

for (const size of SIZES) {
  test.describe(`import and BMO at ${size.width}x${size.height}`, () => {
    // A long cited answer: many general statements, each with a long unbroken run.
    test.use({ viewport: size, bmoFake: { answers: { explain: citedAnswer(Array.from({ length: 40 }, () => ({ text: `A long answer. ${TOKEN} `.repeat(5).trim() }))) } } });
    const view = { x: 0, y: 0, width: size.width, height: size.height };

    test("the import page: sections, tables and the paste box fit", async ({ page }) => {
      await page.getByTestId("breadcrumb").waitFor();
      await byId(page, "open-import").click();
      await openAdvanced(page);
      await byId(page, "import-scan").click();
      await expect(byId(page, "readiness-table")).toBeVisible();
      await byId(page, "tab-paste").click();
      await byId(page, "paste-text").fill(JSON.stringify(IMPORT_FILE, null, 2));
      await byId(page, "paste-check").click();
      await expect(byId(page, "paste-check-result")).toBeVisible();
      const body = page.locator(".import-body");
      expect(await noPageScroll(page)).toBe(true);
      expect(inside(await box(byId(page, "import-page")), view, 0.5)).toBe(true);
      const b = await box(body);
      for (const sec of await page.locator(".import-sec").all()) {
        const s = await box(sec);
        expect(s.x + s.width <= b.x + b.width + 1, "a section stays inside the page").toBe(true);
      }
      await byId(page, "ignore-list").locator("summary").click();
      await byId(page, "ignore-input").scrollIntoViewIfNeeded();
      expect(inside(await box(byId(page, "ignore-add")), view, 0.5)).toBe(true);
      expect(await noScrollX(body)).toBe(true);
    });

    test("the review in the changes panel and the BMO menu of a draft", async ({ page, server }) => {
      const made = await (await send(server, "POST", "/import/file", { text: JSON.stringify(IMPORT_FILE) })).json();
      await page.goto(`${server.url}#/d/landscape?m=draft:${made.draftId}&c=base`);
      await byId(page, "draft-banner").waitFor();
      await openRightPanel(page);
      await expect(byId(page, "import-review")).toBeVisible();
      const panel = await box(byId(page, "panel"));
      const review = await box(byId(page, "import-review"));
      expect(review.x + review.width <= panel.x + panel.width + 1).toBe(true);
      expect(await noScrollX(byId(page, "panel"))).toBe(true);
      // Picking an item selects its object: the review stays in the panel, above the details, and both fit.
      await byId(page, "review-item-pick").click();
      await expect(byId(page, "review-above")).toBeVisible();
      await expect(byId(page, "import-review")).toBeVisible();
      const above = await box(byId(page, "review-above"));
      expect(above.x + above.width <= panel.x + panel.width + 1).toBe(true);
      expect(await noScrollX(byId(page, "panel"))).toBe(true);
      const strip = await box(byId(page, "draft-banner"));
      expect(strip.height).toBeLessThanOrEqual(120);
      for (const t of ["draft-apply", "draft-exit"]) expect(inside(await box(byId(page, t)), view, 0.5), t).toBe(true);
      await byId(page, "bmo-menu").click();
      expect(inside(await box(byId(page, "draft-propose-decision")), view, 0.5), "Propose decision in the BMO menu").toBe(true);
      expect(await noPageScroll(page)).toBe(true);
    });

    test("the BMO sheet: preview and a long result stay inside the window with their buttons", async ({ page }) => {
      await openDiagram(page, KEY);
      await byId(page, "bmo-menu").click();
      await byId(page, "bmo-explain").click();
      const dialog = byId(page, "bmo-sheet");
      await expect(byId(page, "bmo-send")).toBeVisible();
      expect(inside(await box(dialog), view, 0.5)).toBe(true);
      expect(inside(await box(byId(page, "bmo-send")), view, 0.5)).toBe(true);
      await byId(page, "bmo-prompt").locator("summary").click();
      expect(inside(await box(dialog), view, 0.5)).toBe(true);
      expect(inside(await box(byId(page, "bmo-send")), view, 0.5)).toBe(true);
      await byId(page, "bmo-send").click();
      await expect(byId(page, "bmo-cited-answer")).toBeVisible();
      await expect(byId(page, "bmo-statement")).toHaveCount(40);
      expect(inside(await box(dialog), view, 0.5)).toBe(true);
      expect(inside(await box(byId(page, "bmo-close")), view, 0.5)).toBe(true);
      expect(await noScrollX(dialog)).toBe(true);
    });

    test("the BMO settings fit", async ({ page }) => {
      await page.getByTestId("breadcrumb").waitFor();
      await page.evaluate(() => (window.location.hash = "#/settings/credentials"));
      await byId(page, "bmo-backend-direct").check();
      await byId(page, "bmo-provider").selectOption("openai");
      const form = byId(page, "bmo-settings");
      await expect(form).toBeVisible();
      expect(await noPageScroll(page)).toBe(true);
      const f = await box(form);
      expect(f.x >= 0 && f.x + f.width <= size.width).toBe(true);
      expect(await noScrollX(form)).toBe(true);
    });
  });
}

const width = async (l: Locator) => (await box(l)).width;

test.describe("layout limits: the floor and the panels", () => {
  for (const w of [1024, 1280, 1440, 1920]) {
    test(`at ${w}px wide the canvas keeps 420px, the sidebar is 250px and the right panel 320px`, async ({ page }) => {
      await sizeTo(page, w, 900);
      await page.reload();
      await openDiagram(page, KEY);
      await expect(byId(page, "panel")).toBeVisible();
      expect(await width(byId(page, "panel"))).toBeCloseTo(320, 0);
      expect(await width(page.locator(".sidebar"))).toBeCloseTo(250, 0);
      expect(await width(byId(page, "canvas-wrap"))).toBeGreaterThanOrEqual(420);
      // Folded, the right panel is a rail of 36px, and the canvas has the rest.
      await byId(page, "panel-close").click();
      expect(await width(byId(page, "panel-rail"))).toBeCloseTo(36, 0);
      expect(await width(page.locator(".sidebar"))).toBeCloseTo(250, 0);
      expect(await width(byId(page, "canvas-wrap"))).toBeCloseTo(w - 250 - 5 - 36, 0);
    });
  }

  test("a right panel dragged as far as it goes stays within 720px and leaves the canvas 420px (600px at 1280 with the sidebar at 250)", async ({ page }) => {
    await sizeTo(page, 1280, 900);
    await openDiagram(page, KEY);
    const handle = await box(byId(page, "resize-right"));
    const y = handle.y + handle.height / 2;
    await page.mouse.move(handle.x + handle.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(100, y, { steps: 10 });
    await page.mouse.up();
    const panel = await width(byId(page, "panel"));
    expect(panel).toBeLessThanOrEqual(720);
    expect(panel).toBeCloseTo(600, 0);
    expect(await width(page.locator(".sidebar"))).toBeCloseTo(250, 0);
    expect(await width(byId(page, "canvas-wrap"))).toBeGreaterThanOrEqual(420);
  });
});

test.describe("layout limits: resizers", () => {
  const stored = (page: Page, key: string) => page.evaluate((k) => window.localStorage.getItem(k), key);

  test("a double-click on the right resizer gives back the default width and forgets the stored one", async ({ page }) => {
    await sizeTo(page, 1280, 900);
    await page.reload();
    await openDiagram(page, KEY);
    const handle = await box(byId(page, "resize-right"));
    const y = handle.y + handle.height / 2;
    await page.mouse.move(handle.x + handle.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(handle.x - 100, y, { steps: 10 });
    await page.mouse.up();
    expect(await width(byId(page, "panel"))).toBeGreaterThan(330);
    expect(await stored(page, "dp.rightWidth")).not.toBeNull();
    await byId(page, "resize-right").dblclick();
    await expect.poll(() => width(byId(page, "panel"))).toBeCloseTo(320, 0);
    expect(await stored(page, "dp.rightWidth")).toBeNull();
  });

  test("a click on a resizer without a drag stores nothing, so a squeezed width is not kept", async ({ page }) => {
    await sizeTo(page, 880, 900);
    await page.reload();
    await openDiagram(page, KEY);
    await openRightPanel(page);
    expect(await width(page.locator(".sidebar"))).toBeCloseTo(210, 0);
    expect(await width(byId(page, "panel"))).toBeCloseTo(240, 0);
    await byId(page, "resize-left").click();
    expect(await stored(page, "dp.leftWidth")).toBeNull();
    await sizeTo(page, 1440, 900);
    await page.reload();
    await openDiagram(page, KEY);
    expect(await width(page.locator(".sidebar"))).toBeCloseTo(250, 0);
  });

  test("a press that drifts 2px before release is a click: nothing is stored and the width stays", async ({ page }) => {
    await sizeTo(page, 880, 900);
    await page.reload();
    await openDiagram(page, KEY);
    await openRightPanel(page);
    expect(await width(page.locator(".sidebar"))).toBeCloseTo(210, 0);
    const handle = await box(byId(page, "resize-left"));
    const x = Math.round(handle.x + handle.width / 2);
    const y = Math.round(handle.y + handle.height / 2);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 2, y);
    await page.mouse.up();
    expect(await stored(page, "dp.leftWidth")).toBeNull();
    expect(await width(page.locator(".sidebar"))).toBeCloseTo(210, 0);
  });

  test("a move of 3px is a drag: the width follows it and is stored", async ({ page }) => {
    await sizeTo(page, 1280, 900);
    await page.reload();
    await openDiagram(page, KEY);
    expect(await width(byId(page, "panel"))).toBeCloseTo(320, 0);
    const handle = await box(byId(page, "resize-right"));
    const x = Math.round(handle.x + handle.width / 2);
    const y = Math.round(handle.y + handle.height / 2);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 3, y);
    await page.mouse.up();
    await expect.poll(() => width(byId(page, "panel"))).toBeCloseTo(323, 0);
    expect(await stored(page, "dp.rightWidth")).toBe("323");
  });
});

test.describe("layout limits: the window attributes on <html>", () => {
  const attr = (page: Page, name: string) => page.evaluate((n) => document.documentElement.hasAttribute(n), name);
  const cases: { name: string; on: [number, number]; off: [number, number] }[] = [
    { name: "data-tiny", on: [759, 900], off: [760, 900] },
    { name: "data-narrow", on: [900, 900], off: [901, 900] },
    { name: "data-compact", on: [1099, 900], off: [1100, 900] },
    { name: "data-short", on: [1280, 720], off: [1280, 721] },
  ];
  for (const c of cases) {
    test(`${c.name} is on at ${c.on[0]}x${c.on[1]} and off at ${c.off[0]}x${c.off[1]}`, async ({ page }) => {
      await sizeTo(page, ...c.on);
      expect(await attr(page, c.name)).toBe(true);
      await sizeTo(page, ...c.off);
      expect(await attr(page, c.name)).toBe(false);
    });
  }
});

test.describe("the app never scrolls as a page: each screen scrolls inside itself", () => {
  /** Scroll everything that scrolls to its end, then turn the wheel on over each. How many there were. */
  async function scrollPastTheEnd(page: Page): Promise<number> {
    const at = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("#root *")]
        .filter((e) => !e.closest(".react-flow") && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight && e.clientHeight > 40)
        .map((e) => {
          e.scrollTop = e.scrollHeight;
          const r = e.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }),
    );
    for (const { x, y } of at) {
      await page.mouse.move(x, y);
      for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 2000);
      await page.waitForTimeout(60);
    }
    return at.length;
  }
  /** The app is as high as the window and stands still. The area of the diagram, which holds the pages over it, holds no more than it shows. */
  async function expectStill(page: Page, what: string) {
    expect(await page.evaluate(() => [window.scrollX, window.scrollY]), what).toEqual([0, 0]);
    expect((await outsideWindow(page)).y, what).toBeLessThanOrEqual(0);
    const wrap = page.getByTestId("canvas-wrap");
    if (await wrap.count()) expect(await wrap.evaluate((e) => [e.scrollTop, Math.max(0, e.scrollHeight - e.clientHeight)]), what).toEqual([0, 0]);
    // On a Mac the window would bounce past the end of a scroll, and the whole app with it.
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY), what).toBe("none");
  }

  for (const size of [SIZES[2], { width: 1280, height: 720 }]) {
    test(`at ${size.width}x${size.height}, the panel of a box with ratings and of a line with a contract`, async ({ page }) => {
      await sizeTo(page, size.width, size.height);
      await openDiagram(page, KEY);
      await node(page, "payments-service").click();
      await expect(byId(page, "characteristics")).toBeVisible();
      expect(await scrollPastTheEnd(page)).toBeGreaterThan(0);
      await expectStill(page, "a box");
      await expect(byId(page, "topbar")).toBeInViewport({ ratio: 1 });

      await openDiagram(page, "components-notification-service");
      await byId(page, `edge-${CONTRACT_LINE}`).click();
      await expect(byId(page, "contract-used")).toBeVisible();
      expect(await scrollPastTheEnd(page)).toBeGreaterThan(0);
      await expectStill(page, "a line");
      await expect(byId(page, "topbar")).toBeInViewport({ ratio: 1 });
    });
  }

  test("in a small window (1280x720 at a zoom of 200%), the pages", async ({ page }) => {
    await sizeTo(page, 640, 360);
    await openDiagram(page, KEY);
    const go = async (hash: string, top: Locator) => {
      await page.evaluate((h) => (window.location.hash = h), hash);
      await expect(top, hash).toBeVisible();
      // Once the page has its content it is longer than this window (this project has no notes and no history).
      if (!/notes|history/.test(hash)) await expect.poll(() => scrollPastTheEnd(page), hash).toBeGreaterThan(0);
      await expectStill(page, hash);
      await expect(top, hash).toBeInViewport({ ratio: 1 });
    };
    for (const p of [
      "model",
      "dependencies/api-application",
      "decisions",
      "notes",
      "findings",
      "metrics",
      "rules",
      "review/new",
      "characteristics",
      "access",
      "reference",
      "import",
      "import/describe",
      "import/talk",
    ])
      await go(`#/d/${KEY}?p=${p}`, page.locator(".page .page-head").first());
    for (const p of ["home", "catalog", "history", "settings/credentials"]) await go(`#/${p}`, byId(page, "rail-home"));
  });

  test("a message that the app could not load, longer than the window: Try again can be reached", async ({ page }) => {
    await page.route("**/api/me", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "The project could not be read. ".repeat(40) }) }));
    await sizeTo(page, 350, 250);
    await page.reload();
    await byId(page, "retry-load").scrollIntoViewIfNeeded();
    await expect(byId(page, "retry-load")).toBeInViewport({ ratio: 1 });
    await expectStill(page, "could not load");
  });

  test("the card that says that something went wrong, in a small window: Reload can be reached", async ({ page }) => {
    // An answer that the app cannot draw.
    await page.route("**/api/state", async (route) => {
      const answer = await route.fetch();
      await route.fulfill({ response: answer, json: { ...(await answer.json()), elements: [null] } });
    });
    await sizeTo(page, 350, 250);
    await page.reload();
    const reload = page.getByRole("button", { name: "Reload" });
    await reload.scrollIntoViewIfNeeded();
    await expect(reload).toBeInViewport({ ratio: 1 });
    await expectStill(page, "the card");
  });

  test.describe("with sign-in on", () => {
    test.use({ users: { list: ROLE_USERS } });
    test("the sign-in page in a window lower than its card: its button can be reached", async ({ page }) => {
      await sizeTo(page, 350, 250);
      await expect(byId(page, "sign-in")).toBeVisible();
      await byId(page, "sign-in-submit").scrollIntoViewIfNeeded();
      await expect(byId(page, "sign-in-submit")).toBeInViewport({ ratio: 1 });
      await expectStill(page, "sign-in");
      await byId(page, "sign-in-name").focus();
      await expect(byId(page, "sign-in-name")).toBeInViewport({ ratio: 1 });
    });
  });
});

test("the production page has no layout tuner", async ({ page }) => {
  await openDiagram(page, KEY);
  await expect(page.locator("#dp-layout-tuner")).toHaveCount(0);
});
