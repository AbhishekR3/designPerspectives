/** Nothing in a box is cut through (Wave 38c): every text and mark of every box of the demo, in each built-in lens, is inside the shape that is drawn, and so are those of boxes made for it: each shape, small and large, with long names and every mark at once, near, in the middle and far, and in a downloaded picture; and "+2" for the marks that have no room. No letter of a line's label is cut either. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { CONTRACT_KEY } from "../../src/core/contractData.js";
import { BUILTIN_LENSES, emptyLayout } from "../../src/core/designPerspectivesFile.js";
import { buildIndex, createElement, createRelationship, ENDPOINTS_KEY, setProp } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import type { ContractsResponse, Diagram } from "../../src/shared/types.js";
import { api, expect, node, openDiagram, test, type Server } from "./fixtures.js";
import { differentPixels, readSvg, take } from "./pictureHelpers.js";

type Level = "near" | "middle" | "far";
interface Looked {
  boxes: number;
  /** Every text and mark that is drawn: how many were measured, so that a look at nothing is no success. */
  parts: number;
  wrong: string[];
}

/**
 * Every text, icon and mark that is drawn in a box, held against the outline of its shape and against what cuts it: a part that is outside, cut through or
 * gone without a word is wrong. A text that ends in dots is not. The marks that stand on the edge of a box, on purpose, may not lie over its name,
 * and "open", which shows on a box under the pointer, not over another mark.
 */
const look = (page: Page, level: Level = "near"): Promise<Looked> =>
  page.evaluate((level) => {
    const canvas = document.querySelector<HTMLElement>(".canvas[data-detail]")!;
    const was = canvas.dataset.detail!;
    canvas.dataset.detail = level;
    const out: Looked = { boxes: 0, parts: 0, wrong: [] };
    // What shows under the pointer or while a box is selected, in every box at once.
    const underPointer = [...document.querySelectorAll<HTMLElement>(".open-mark")];
    const selected = underPointer.map((m) => m.closest(".c4-node")!).filter((box) => !box.classList.contains("selected"));
    for (const box of selected) box.classList.add("selected");
    for (const m of underPointer) m.style.cssText = "opacity: 1; transition: none";
    for (const box of document.querySelectorAll<HTMLElement>(".c4-node")) {
      out.boxes++;
      const content = box.querySelector<HTMLElement>(".c4-content")!;
      const [frame, card] = [content.getBoundingClientRect(), box.querySelector(":scope > .card-bg")?.getBoundingClientRect()];
      const zoom = box.getBoundingClientRect().width / box.offsetWidth;
      const outline = box.querySelector<SVGPathElement>(":scope > .shape-svg path");
      const toShape = outline?.getScreenCTM()!.inverse();
      const inside = (x: number, y: number) =>
        outline ? outline.isPointInFill(new DOMPoint(x, y).matrixTransform(toShape)) : x >= card!.left && x <= card!.right && y >= card!.top && y <= card!.bottom;
      const hidden = (e: Element): boolean => {
        const s = getComputedStyle(e);
        return s.display === "none" || s.clipPath !== "none" || (e !== content && hidden(e.parentElement!));
      };
      const wrong = (part: string, what: string) => out.wrong.push(`${box.dataset.testid} (${box.dataset.shape}, ${box.offsetWidth} x ${box.offsetHeight}): "${part}" ${what}`);
      const measure = (part: string, r: DOMRect, own: Element, slack: number) => {
        let { left, right } = r;
        for (let e = own; e !== content; e = e.parentElement!) {
          if (getComputedStyle(e).overflow === "visible") continue;
          const c = e.getBoundingClientRect();
          // The lines after the last one that an element shows, and what is behind the dots of a line that is too long.
          if (r.top >= c.bottom - 2 * zoom || left >= c.right) return;
          [left, right] = [Math.max(left, c.left), Math.min(right, c.right)];
        }
        if (right - left < 0.5) return;
        out.parts++;
        if (level === "near" && (left >= frame.right || r.top >= frame.bottom)) return wrong(part, "is gone, and nothing says so");
        const corners = [left, right].flatMap((x) => [r.top + slack * zoom, r.bottom - slack * zoom].map((y) => [x, y] as const));
        if (corners.some(([x, y]) => !inside(x, y))) wrong(part, "reaches outside the shape");
        if (level === "near" && r.bottom - slack * zoom > frame.bottom + 0.5) wrong(part, "is cut through");
      };
      const texts = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const text = texts.currentNode as Text;
        if (!text.data.trim() || hidden(text.parentElement!)) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        // A line of a text is higher than its letters.
        if (!text.parentElement!.closest(".badge")) for (const r of range.getClientRects()) measure(text.data.slice(0, 30), r, text.parentElement!, 2);
      }
      for (const e of content.querySelectorAll(".badge, .c4-icon svg, .tech-logo"))
        if (!hidden(e) && (level === "near" || !e.closest(".c4-badges"))) measure(e.textContent || (e.matches(".tech-logo") ? "logo" : "icon"), e.getBoundingClientRect(), e, 0.5);
      // What stands on the edge or in a corner covers no line of the name, and close up not its symbol.
      const name = content.querySelector(".c4-name")!;
      const shown = name.getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(name);
      const lines = [...words.getClientRects()].filter((r) => r.top < shown.bottom - 2 * zoom);
      if (level === "near") for (const icon of content.querySelectorAll(".c4-icon svg")) lines.push(icon.getBoundingClientRect() as DOMRect);
      const marks = [level === "near" ? ".on-edge > .badge" : ".c4-badges > .badge", ".drill-mark", ".status-pill", ".ov-chip", ".comment-pin", ".hidden-links", ".person-badge"].join();
      for (const e of box.querySelectorAll(marks)) {
        const m = e.getBoundingClientRect();
        if (getComputedStyle(e).opacity === "0" || !m.width) continue;
        if (lines.some((r) => m.left < r.right && m.right > r.left && m.top < r.bottom - 2 * zoom && m.bottom > r.top + 2 * zoom)) wrong(e.textContent!.trim() || "icon", "lies over the name");
      }
      const open = box.querySelector(".open-mark")?.getBoundingClientRect();
      if (open?.width)
        for (const e of box.querySelectorAll(marks)) {
          const m = e.getBoundingClientRect();
          if (e.matches(".open-mark") || !m.width || m.left >= open.right || m.right <= open.left || m.top >= open.bottom || m.bottom <= open.top) continue;
          wrong(e.textContent!.trim() || "icon", 'lies over "open"');
        }
      for (const e of content.querySelectorAll<HTMLElement>(".c4-name, .c4-desc, .c4-type")) if (!hidden(e) && e.textContent && e.offsetHeight < 9) wrong(e.textContent.slice(0, 30), "has no height");
    }
    canvas.dataset.detail = was;
    for (const m of underPointer) m.style.cssText = "";
    for (const box of selected) box.classList.remove("selected");
    return out;
  }, level);

test.describe("the demo", () => {
  for (const lens of BUILTIN_LENSES)
    test(`every diagram and flow in the lens ${lens.name}: nothing is cut through, and nothing reaches outside its shape`, async ({ page, server }) => {
      test.setTimeout(120_000);
      const { diagrams, flows } = (await api(server, "/state")) as { diagrams: { key: string }[]; flows: { key: string }[] };
      const keys = [...diagrams, ...flows].map((d) => d.key);
      expect(keys.length).toBeGreaterThan(60);
      await openDiagram(page, "landscape");
      await page.getByTestId("lens-select").selectOption(lens.id);
      const [wrong, seen] = [[] as string[], { boxes: 0, parts: 0 }];
      for (const key of keys) {
        const ids = ((await api(server, `/diagrams/${key}`)) as Diagram).nodes.map((n) => `node-${n.id}`).sort();
        await page.evaluate((k) => (window.location.hash = `#/d/${k}`), key);
        await page.waitForFunction(
          (ids) =>
            [...document.querySelectorAll<HTMLElement>(".c4-node")]
              .map((n) => n.dataset.testid)
              .sort()
              .join() === ids,
          ids.join(),
        );
        const looked = await look(page);
        wrong.push(...looked.wrong.map((w) => `${key}, ${w}`));
        for (const level of ["middle", "far"] as const) wrong.push(...(await look(page, level)).wrong.map((w) => `${key}, ${level}, ${w}`));
        seen.boxes += looked.boxes;
        seen.parts += looked.parts;
      }
      expect(wrong).toEqual([]);
      expect(seen.boxes).toBeGreaterThan(250);
      expect(seen.parts).toBeGreaterThan(seen.boxes * 2);
    });
});

test.describe("in a draft", () => {
  test.use({ sampleDraft: true });

  test("with the overlay of its changes, a status and comments: nothing is cut through, and no mark lies over a name, near, in the middle and far", async ({ page, server }) => {
    const draft = "tell-customers-when-a-payment-is-held";
    const send = async (method: string, path: string, body: unknown) => {
      const r = await fetch(`${server.url}api${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      expect(r.ok, await r.text()).toBe(true);
    };
    for (const id of ["session-cache", "monitoring-platform", "payment-events"]) await send("PATCH", `/drafts/${draft}`, { deprecated: { id, on: true } });
    for (const id of ["database", "api-application"]) await send("POST", "/comments", { kind: "question", target: { type: "element", id }, text: "Who may read this?" });
    await openDiagram(page, "containers-internet-banking-system");
    await page.getByTestId(`draft-${draft}`).click();
    await expect(page.getByTestId("status-session-cache")).toBeVisible();
    await expect(page.getByTestId("badge-held-payment-notifier")).toHaveText("Added");
    for (const level of ["near", "middle", "far"] as const) {
      const looked = await look(page, level);
      expect(looked.wrong, level).toEqual([]);
      expect(looked.boxes, level).toBeGreaterThan(15);
    }
  });
});

test("the last letter of a label in italics, which leans over its end, is whole", async ({ page }, testInfo) => {
  await openDiagram(page, "containers-internet-banking-system");
  const label = page.getByTestId("edge-derived:mobile-app->api-application");
  await expect(label).toHaveText(/^Makes API calls to/);
  // Near, large and alone, so that a part of a letter is many pixels.
  await label.evaluate((e) => {
    e.closest<HTMLElement>(".canvas")!.dataset.detail = "near";
    const alone = e.cloneNode(true) as HTMLElement;
    alone.dataset.testid = "alone";
    alone.style.cssText = "position: fixed; top: 100px; left: 100px; z-index: 9999; transform: scale(6); transform-origin: 0 0";
    e.closest(".canvas")!.append(alone);
  });
  const alone = page.getByTestId("alone");
  await expect(alone.locator(".edge-text")).toBeInViewport();
  const [shown, whole] = [testInfo.outputPath("shown.png"), testInfo.outputPath("whole.png")];
  await alone.screenshot({ path: shown });
  await alone.locator(".edge-text").evaluate((e) => (e.style.overflow = "visible"));
  await alone.screenshot({ path: whole });
  expect(await differentPixels(page, shown, whole)).toBe(0);
});

test.describe("boxes made for it", () => {
  test.use({ project: "empty" });

  const SHAPES = ["box", "database", "cache", "storage", "queue", "cloud", "document", "pipeline", "web", "service"];
  const SIZES = [
    [225, 120],
    [120, 60],
    [150, 84],
    [380, 260],
  ] as const;
  const NAMES = ["Card Ledger", "Payments Gateway for the International Card Schemes and Local Wallets", "customer-notification-preferences-service", "Donaudampfschifffahrtsgesellschaft"];
  const KEY = "containers-shop";
  const LINES = SHAPES.length * SIZES.length;

  const file = (root: string, fields: string[]) => {
    fs.mkdirSync(path.join(root, "api"), { recursive: true });
    const schema = { type: "object", properties: Object.fromEntries(fields.map((f) => [f, { type: "string" }])) };
    const post = { responses: { 200: { description: "ok", content: { "application/json": { schema } } } } };
    fs.writeFileSync(path.join(root, "api", "pay.json"), JSON.stringify({ openapi: "3.0.0", info: { title: "Pay", version: "1" }, paths: { "/pay": { post } } }));
  };

  /** A box of each shape in each size, with one of the names and every mark that a box can have: its line to Payments uses a contract, and three parts use it. A decision is about each person. */
  async function shop(server: Server): Promise<string[]> {
    file(server.root, ["id", "total"]);
    const made: string[] = [];
    new Project(server.root).edit((ws, sc) => {
      createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells things." });
      for (const name of ["Payments", "Callers"]) createElement(ws, { kind: "container", parentId: "shop", name, description: "A part of it.", technology: "Node.js" });
      const callers = ["One", "Two", "Three"].map((name) => createElement(ws, { kind: "component", parentId: "callers", name, description: "Calls.", technology: "Go" }));
      const layout = (sc.layouts[KEY] ??= emptyLayout());
      SIZES.forEach(([w, h], j) => {
        const id = createElement(ws, { kind: "person", name: `Customer of the Retail Branch ${j}`, description: "Somebody who has an account, and looks at it with the app or in a branch." });
        setProp(buildIndex(ws).elements.get(id)!, "dp.notes", "Something to know.");
        createRelationship(ws, { sourceId: id, destinationId: "payments", description: "Asks for", technology: "HTTPS" });
        layout.sizes[id] = { w, h };
      });
      SHAPES.forEach((shape, i) =>
        SIZES.forEach(([w, h], j) => {
          const id = createElement(ws, {
            kind: "container",
            parentId: "shop",
            name: `${NAMES[(i + j) % NAMES.length]} ${i}${j}`,
            description: "Stores user registration information, hashed authentication credentials, access logs and much more than two lines hold.",
            technology: "Oracle Database Schema, Java, Spring Boot, Kafka",
          });
          const el = buildIndex(ws).elements.get(id)!;
          for (const [key, value] of Object.entries({
            "dp.archType": shape,
            "dp.notes": "Something to know.",
            "dp.cost": [{ item: "Machines", monthly: 4580 }],
            "dp.characteristics": ["Performance", "Availability"].map((name) => ({ name, rating: 4, driving: true })),
            "dp.sensitive": [{ item: "Cards", level: "restricted" }],
            "dp.usage": [{ users: "All", frequency: "continuous", volume: "" }],
            "dp.tradeoffs": [{ kind: "con", text: "Slow" }],
            "dp.code.paths": ["api"],
          }))
            setProp(el, key, typeof value === "string" ? value : JSON.stringify(value));
          const line = createRelationship(ws, { sourceId: id, destinationId: "payments", description: "Pays with", technology: "HTTPS" });
          setProp(buildIndex(ws).rel(line), ENDPOINTS_KEY, JSON.stringify([{ method: "POST", path: "/pay" }]));
          setProp(buildIndex(ws).rel(line), CONTRACT_KEY, JSON.stringify([{ kind: "openapi", file: "api/pay.json", direction: "response" }]));
          for (const from of callers) createRelationship(ws, { sourceId: from, destinationId: id, description: "Calls", technology: "HTTPS" });
          layout.sizes[id] = { w, h };
          made.push(id);
        }),
      );
    });
    // Each checks the contract, and then the file changes.
    for (const c of ((await api(server, "/contracts")) as ContractsResponse).contracts)
      for (const item of c.items) {
        const body = JSON.stringify({ relationshipId: item.consumer.relationshipId, items: [{ id: item.id, hash: item.hash }] });
        const r = await fetch(`${server.url}api/contracts/checked`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
        expect(r.ok, await r.text()).toBe(true);
      }
    file(server.root, ["id"]);
    const affects = SIZES.map((_, j) => `customer-of-the-retail-branch-${j}`);
    const r = await fetch(`${server.url}api/decisions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Ask every customer once", affects }) });
    expect(r.ok, await r.text()).toBe(true);
    return made;
  }

  test("each shape, small and large, with long names and every mark at once: near, in the middle and far", async ({ page, server }) => {
    test.setTimeout(120_000);
    const made = await shop(server);
    await page.reload();
    await openDiagram(page, KEY);
    await expect(page.locator(".c4-node")).toHaveCount(LINES + 2 + SIZES.length);
    await expect(page.locator('[data-testid^="contract-node-"]')).toHaveCount(LINES);
    await expect(page.locator('[data-testid^="leads-mark-customer-"]')).toHaveCount(SIZES.length);
    for (const level of ["near", "middle", "far"] as const) {
      const looked = await look(page, level);
      expect(looked.wrong, level).toEqual([]);
      expect(looked.parts, level).toBeGreaterThan(LINES);
    }

    // Each box shows its name, warns, and says how many of its marks have no room and which; none has room for all nine but the largest.
    const boxes = await page.evaluate(
      (ids) =>
        ids.map((id) => {
          const box = document.querySelector(`[data-testid="node-${id}"]`)!;
          const more = box.querySelector(`[data-testid="more-marks-${id}"]`);
          return {
            id,
            shown: box.querySelectorAll(".c4-badges > .badge").length - (more ? 1 : 0),
            count: more?.textContent ?? "+0",
            says: more?.getAttribute("aria-label") ?? "",
            tip: more?.getAttribute("data-tip") ?? "",
            warns: box.querySelectorAll('.c4-badges > [data-testid^="sensitive-"], .c4-badges > [data-testid^="contract-node-"]').length,
          };
        }),
      made,
    );
    for (const b of boxes) {
      const left = Number(b.count.slice(1));
      expect(b.shown + left, b.id).toBe(9);
      expect(b.warns, b.id).toBe(2);
      expect(b.says, b.id).toBe(left ? b.tip : "");
      if (left) expect(b.says, b.id).toMatch(new RegExp(`^${left} more: \\S`));
    }
    expect(boxes.filter((b) => b.count === "+0").length).toBeGreaterThan(3);
    expect(boxes.find((b) => b.count === "+7")!.says).toBe(
      "7 more: $4,580/mo with everything inside it, Driving characteristics: Performance, Availability, Used continuous, Used by 3 elements, Notes, 1 tradeoff, Linked to code",
    );
  });

  test("a mark with a star, whose width dp only estimates, does not end in dots where it has room", async ({ page, server }) => {
    const names = ["Scalability", "Availability", "Fault tolerance", "可用性", "Безопасность", "Ą \u2192 ß"];
    const ids: string[] = [];
    new Project(server.root).edit((ws, sc) => {
      createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells things." });
      for (const [i, name] of names.entries()) {
        const id = createElement(ws, { kind: "container", parentId: "shop", name: `Part ${i + 1}`, description: "Does a part.", technology: "Go" });
        setProp(buildIndex(ws).elements.get(id)!, "dp.characteristics", JSON.stringify([{ name, rating: 4, driving: true }]));
        (sc.layouts[KEY] ??= emptyLayout()).sizes[id] = { w: 225, h: 120 };
        ids.push(id);
      }
    });
    await page.reload();
    await openDiagram(page, KEY);
    // Farther away the marks are icons.
    await page.evaluate(() => (document.querySelector<HTMLElement>(".canvas[data-detail]")!.dataset.detail = "near"));
    for (const [i, id] of ids.entries()) {
      const mark = node(page, id).locator(".c4-badges > .badge").first();
      await expect(mark).toHaveText(`★ ${names[i]}`);
      // To the fraction of a pixel: the dots come as soon as anything is missing, and scrollWidth is rounded.
      const [drawn, needs] = await mark.evaluate((m) => {
        const width = () => Number.parseFloat(getComputedStyle(m).width);
        const now = width();
        m.style.maxWidth = "none";
        return [now, width()];
      });
      expect(needs, `${names[i]} is drawn`).toBeGreaterThan(30);
      expect(drawn, names[i]).toBe(needs);
    }
  });

  test("a mark with letters that are wider than dp thinks ends in dots, and pushes no mark that warns out of sight", async ({ page, server }) => {
    let id = "";
    new Project(server.root).edit((ws, sc) => {
      createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells things." });
      id = createElement(ws, { kind: "container", parentId: "shop", name: "Ledger", description: "Keeps what was paid.", technology: "Go" });
      const el = buildIndex(ws).elements.get(id)!;
      // A dash as wide as three letters: every font that has it draws it wider than one.
      setProp(el, "dp.characteristics", JSON.stringify([{ name: "Speed \u2e3b\u2e3b\u2e3b\u2e3b", rating: 4, driving: true }]));
      setProp(el, "dp.sensitive", JSON.stringify([{ item: "Cards", level: "internal" }]));
      (sc.layouts[KEY] ??= emptyLayout()).sizes[id] = { w: 225, h: 120 };
    });
    await page.reload();
    await openDiagram(page, KEY);
    const [mark, warns] = [node(page, id).locator(".c4-badges > .badge").first(), page.getByTestId(`sensitive-${id}`)];
    await expect(mark).toHaveText(/^★ Speed/);
    // Else the test shows nothing: the text needs more than the mark has.
    expect(await mark.evaluate((m) => m.scrollWidth - m.clientWidth)).toBeGreaterThan(5);
    expect(await warns.evaluate((w) => w.getBoundingClientRect().bottom - w.parentElement!.getBoundingClientRect().bottom)).toBeLessThan(1);
    expect((await look(page)).wrong).toEqual([]);
  });

  test("a downloaded picture has the same texts and marks, and no word of what has no room", async ({ page, server }) => {
    test.setTimeout(120_000);
    const made = await shop(server);
    await page.reload();
    await openDiagram(page, KEY);
    await expect(page.locator('[data-testid^="contract-node-"]')).toHaveCount(LINES);
    await expect(page.locator('[data-testid^="leads-mark-customer-"]')).toHaveCount(SIZES.length);
    const svg = await readSvg(page, await take(page, "svg"));
    for (const id of made) {
      const marks = await node(page, id)
        .locator(".c4-badges:not(.on-edge) > .badge")
        .evaluateAll((all) => all.map((m) => m.textContent!.trim()));
      const text = svg.boxes[id]!.text;
      for (const mark of marks) expect(text, id).toContain(mark);
      const count = await node(page, id).getByTestId(`more-marks-${id}`).count();
      if (count) expect(text, id).toContain(await node(page, id).getByTestId(`more-marks-${id}`).innerText());
      if (!marks.some((m) => m.startsWith("Used by"))) expect(text, id).not.toContain("Used by");
    }
  });
});
