/** Boxes by zoom (Wave 38c): what a diagram says near, in the middle and far away, and what stays the same: places, sizes, warnings and states, what a click does, what a screen reader and the Key say, and a downloaded picture. */

import fs from "node:fs";
import path from "node:path";
import { mergeTests, type Locator, type Page } from "@playwright/test";
import { api, clickEmptyCanvas, expect, node, openDiagram, sizeTo, test as served, waitUntil, type Server } from "./fixtures.js";
import { openSite, test as exported } from "./exportSite.js";
import { HIDDEN, makePartner, openAs, PEOPLE, tagHidden } from "./hidingHelpers.js";
import { differentPixels, keyOnScreen, readSvg, sameFile, take } from "./pictureHelpers.js";

const test = mergeTests(served, exported);

const KEY = "containers-internet-banking-system";
const API = "api-application";
/** A zoom well inside each level (the borders are at 0.65 and 0.40, ui/src/layoutLimits.ts). */
const NEAR = 0.8;
const MIDDLE = 0.5;
const FAR = 0.33;
const LEVELS = [
  ["near", NEAR],
  ["middle", MIDDLE],
  ["far", FAR],
] as const;

const canvas = (page: Page) => page.getByTestId("canvas");
const label = (page: Page, id: string) => page.getByTestId(`edge-${id}`);
const zoomOf = (page: Page) => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")!).transform).a);
const isAt = (page: Page, level: string) => expect(canvas(page)).toHaveAttribute("data-detail", level);

/** One turn of the wheel that ends at this zoom, over `at` or else over empty canvas. */
async function zoomTo(page: Page, zoom: number, at?: Locator): Promise<void> {
  const c = (await (at ?? canvas(page)).boundingBox())!;
  await page.mouse.move(at ? c.x + c.width / 2 : c.x + c.width - 15, c.y + c.height / 2);
  await page.mouse.wheel(0, -500 * Math.log2(zoom / (await zoomOf(page))));
  await expect.poll(async () => Math.abs((await zoomOf(page)) / zoom - 1)).toBeLessThan(0.002);
}

/** The texts of a part that a person sees: none that is cut to nothing, clear, or moved out of its mark or its line. The technologies of a box are one text. */
const seen = (part: Locator): Promise<string[]> =>
  part.evaluate((root) => {
    const gone = (e: Element): boolean => {
      const s = getComputedStyle(e);
      return s.clipPath !== "none" || s.opacity === "0" || s.visibility === "hidden" || (e !== root && gone(e.parentElement!));
    };
    const words = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const out: string[] = [];
    let line: Element | null = null;
    while (words.nextNode()) {
      const around = words.currentNode.parentElement!;
      if (gone(around)) continue;
      const before = line;
      line = around.closest(".c4-tech");
      const range = document.createRange();
      range.selectNodeContents(words.currentNode);
      const { left, right, top, bottom } = around.getBoundingClientRect();
      if ([...range.getClientRects()].some((r) => r.width && r.left < right && r.right > left && r.top < bottom && r.bottom > top))
        out.push((line && line === before ? out.pop() : "") + words.currentNode.textContent!);
    }
    return out.map((t) => t.trim()).filter(Boolean);
  });
const inBox = (page: Page, id: string) => seen(node(page, id).locator(".c4-content"));
/** Every box with the texts in it that a person sees, by its ID. */
const allBoxes = async (page: Page) => {
  const ids = await page.locator(".c4-node").evaluateAll((all) => all.map((n) => n.getAttribute("data-testid")!.slice("node-".length)));
  return Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await inBox(page, id)] as const)));
};
/** The lines whose label a person sees something of. */
const seenLabels = async (page: Page) => {
  const all = await page.locator(".edge-label").all();
  const texts = await Promise.all(all.map(async (l) => [(await l.getAttribute("data-testid"))!.slice("edge-".length), await seen(l.locator(".edge-text"))] as const));
  return texts.filter(([, t]) => t.length).map(([id]) => id);
};

async function call(server: Server, method: string, p: string, body?: unknown, draft?: string): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(draft ? { "X-DP-Model": `draft:${draft}` } : {}) };
  const r = await fetch(`${server.url}api${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  expect(r.ok, `${method} ${p}: ${r.status} ${text}`).toBe(true);
  return JSON.parse(text);
}

test.describe("the three levels", () => {
  test("near a box says everything, in the middle its name and technology, far only its name, larger each time; far no line has a label", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const elements: { id: string; name: string; technologies?: string[] }[] = (await api(server, `/diagrams/${KEY}`)).nodes;
    const size = () =>
      node(page, API)
        .locator(".c4-name")
        .evaluate((e) => parseFloat(getComputedStyle(e).fontSize));

    await zoomTo(page, NEAR);
    await isAt(page, "near");
    const near = await size();
    expect((await inBox(page, "single-page-application")).join(" ")).toMatch(/^Single-Page Application Provides .* Container · JavaScript, Angular \$40\/mo ★ Scalability$/);
    expect((await inBox(page, API)).join(" ")).toMatch(/^API Application Provides .* \$1,210\/mo .* Sensitive: confidential Notes \+2$/);
    expect(await seenLabels(page)).toHaveLength(await page.locator(".edge-label").count());

    await zoomTo(page, MIDDLE);
    await isAt(page, "middle");
    const middle = await size();
    const inMiddle = await allBoxes(page);
    for (const { id, name, technologies } of elements) {
      expect(inMiddle[id]![0], id).toBe(name);
      expect(inMiddle[id]!.slice(1), id).toEqual([technologies?.length ? technologies.join(", ") : expect.stringMatching(/person|system|container/i)]);
    }
    expect(await seenLabels(page)).toHaveLength(await page.locator(".edge-label").count());

    await zoomTo(page, FAR);
    await isAt(page, "far");
    expect(await allBoxes(page)).toEqual(Object.fromEntries(elements.map(({ id, name }) => [id, [name]])));
    expect(await seenLabels(page)).toEqual([]);
    expect(await size()).toBeGreaterThan(middle);
    expect(middle).toBeGreaterThan(near);
    // The frame around the containers keeps its name.
    expect((await seen(page.locator(".boundary-label"))).join(" ")).toContain("Internet Banking System");
  });

  test("the boxes, the lines and the labels have the same place at each level, and the boxes and lines the same size", async ({ page }) => {
    await openDiagram(page, KEY);
    const places = () =>
      page.evaluate(() => ({
        boxes: [...document.querySelectorAll<HTMLElement>(".react-flow__node")].map((n) => [n.dataset.id, n.style.transform, n.offsetWidth, n.offsetHeight]),
        inner: [...document.querySelectorAll<HTMLElement>(".c4-node")].map((n) => [n.dataset.testid, n.offsetWidth, n.offsetHeight]),
        lines: [...document.querySelectorAll("path.react-flow__edge-path")].map((p) => [p.id, p.getAttribute("d"), getComputedStyle(p).strokeWidth]),
        labels: [...document.querySelectorAll<HTMLElement>(".edge-label")].map((l) => [l.dataset.testid, l.style.transform]),
      }));
    await zoomTo(page, NEAR);
    const near = await places();
    expect(near.boxes.length).toBeGreaterThan(15);
    expect(near.lines.length).toBeGreaterThan(20);
    for (const [level, zoom] of LEVELS.slice(1)) {
      await zoomTo(page, zoom);
      await isAt(page, level);
      expect(await places(), level).toEqual(near);
    }
  });

  test("a name of any kind is whole and inside its box in the middle and far, in every shape", async ({ page, server }) => {
    // The sizes are worked out from estimated widths: here they meet the real letters, in a person, a database, a queue, a cloud and the other shapes.
    const NAMES: [string, string][] = [
      ["personal-banking-customer", "Personal Banking Customer of the Retail Branch"],
      ["database", "WWW MMM WWW MMM WWW"],
      ["session-cache", "お客様の口座情報サービス"],
      ["payment-events", "customer-notification-preferences-events"],
      ["statement-store", "Donaudampfschifffahrtsgesellschaft"],
      ["mobile-app", "AccountsSummaryController"],
      ["web-application", "Платёжный шлюз международных карт"],
      ["single-page-application", "Payments Gateway for the Card Schemes and Wallets"],
      ["sms-gateway", "Supercalifragilisticexpialidocious"],
      ["statement-job", "Order & Returns"],
      ["fraud-detection-system", "IAM"],
    ];
    for (const [id, name] of NAMES) await call(server, "PATCH", `/elements/${id}`, { name });
    // Letters as large as they can be set: a name that does not fit then ends in dots, as it does near, and still inside its box.
    const LARGE = ["analytics-platform", "e-mail-system", "notification-service"];
    for (const id of LARGE) await call(server, "PUT", `/styles/${id}`, { fontSize: 40 });
    await page.reload();
    await openDiagram(page, KEY);
    const wrong = () =>
      page.locator(".c4-node").evaluateAll(
        (all, large) =>
          all.flatMap((n) => {
            const [name, type, box] = [n.querySelector(".c4-name")!, n.querySelector(".c4-type:not(.c4-more)")!, n.getBoundingClientRect()];
            const range = document.createRange();
            range.selectNodeContents(name);
            const shown = name.getBoundingClientRect();
            const lines = [...range.getClientRects()].filter((r) => r.top < shown.bottom - 2);
            const second = getComputedStyle(type).clipPath === "none" ? type.getBoundingClientRect() : null;
            const said = [
              name.scrollHeight > name.clientHeight + 1 && !large.includes((n as HTMLElement).dataset.testid!.slice("node-".length)) && "cut",
              lines.some((r) => r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom) && "outside",
              second && (second.bottom > box.bottom || second.top < Math.max(...lines.map((r) => r.bottom)) - 2) && "second line",
            ].filter(Boolean);
            return said.length ? [`${name.textContent}: ${said.join(", ")}`] : [];
          }),
        LARGE,
      );
    for (const [level, zoom] of LEVELS.slice(1)) {
      await zoomTo(page, zoom);
      await isAt(page, level);
      await expect(node(page, "database").locator(".c4-name")).toHaveText("WWW MMM WWW MMM WWW");
      expect(await wrong(), level).toEqual([]);
    }
  });

  test.describe("on a first visit", () => {
    test.use({ newPerson: true });

    test("the demo's containers open far, the context in the middle and code near", async ({ page }) => {
      await sizeTo(page, 1440, 900);
      for (const [key, level] of [
        [KEY, "far"],
        ["context-internet-banking-system", "middle"],
        ["code-payments-controller", "near"],
      ] as const) {
        await openDiagram(page, key);
        await isAt(page, level);
      }
    });
  });
});

test.describe("how a level changes", () => {
  /** Every value that `data-detail` gets from now on. */
  const record = (page: Page) =>
    page.evaluate(() => {
      const el = document.querySelector<HTMLElement>(".canvas")!;
      const levels: string[] = [];
      Object.assign(window, { levels });
      new MutationObserver(() => levels.at(-1) !== el.dataset.detail && levels.push(el.dataset.detail!)).observe(el, { attributeFilter: ["data-detail"] });
    });
  const levels = (page: Page) => page.evaluate(() => (window as unknown as { levels: string[] }).levels);

  test("with the wheel, at 65% and 40% on the way out and a little later on the way in, and a hand that trembles at a border changes it once", async ({ page }) => {
    await openDiagram(page, KEY);
    await zoomTo(page, NEAR);
    await isAt(page, "near");
    await record(page);
    await zoomTo(page, 0.66);
    for (const zoom of [0.64, 0.66, 0.64, 0.68, 0.645, 0.67]) await zoomTo(page, zoom);
    expect(await levels(page)).toEqual(["middle"]);
    await zoomTo(page, 0.7);
    expect(await levels(page)).toEqual(["middle", "near"]);
    await zoomTo(page, 0.41);
    for (const zoom of [0.39, 0.41, 0.395, 0.42]) await zoomTo(page, zoom);
    expect(await levels(page)).toEqual(["middle", "near", "middle", "far"]);
    await zoomTo(page, 0.43);
    expect(await levels(page)).toEqual(["middle", "near", "middle", "far", "middle"]);
  });

  test("with the zoom buttons, the keys and Fit", async ({ page }) => {
    await openDiagram(page, KEY);
    await isAt(page, "far");
    const fitted = await zoomOf(page);
    const press = async (button: "zoomin" | "zoomout", level: string) => {
      for (let i = 0; i < 12 && (await canvas(page).getAttribute("data-detail")) !== level; i++) {
        const was = await zoomOf(page);
        await page.locator(`.react-flow__controls-${button}`).click();
        await expect.poll(() => zoomOf(page)).not.toBe(was);
      }
      await isAt(page, level);
    };
    await press("zoomin", "middle");
    await press("zoomin", "near");
    await press("zoomout", "middle");
    await page.locator(".react-flow__controls-fitview").click();
    await isAt(page, "far");
    await expect.poll(async () => Math.abs((await zoomOf(page)) - fitted)).toBeLessThan(0.01);
    for (let i = 0; i < 12 && (await canvas(page).getAttribute("data-detail")) !== "middle"; i++) {
      await page.keyboard.press("ControlOrMeta+=");
      await page.waitForTimeout(200); // the step runs for 150 ms
    }
    await isAt(page, "middle");
  });
});

const LINE = "mainframe-banking-system--statement-store";
const PAYMENTS = "derived:single-page-application->payments-service";
const SAMPLE = "tell-customers-when-a-payment-is-held";

/**
 * A mark of a box is there and can be made out, stands on the edge of its box, and leaves the name free. Gives the words that a person sees of it.
 * In the middle and far it is drawn larger, so that it is about as large on the screen as near.
 */
async function markOn(page: Page, id: string, mark: Locator): Promise<string> {
  await expect(mark).toBeVisible();
  const at = (await mark.boundingBox())!;
  expect(at.height, `the mark on ${id}`).toBeGreaterThan(9);
  const box = (await node(page, id).boundingBox())!;
  const [top, bottom] = [at.y, at.y + at.height];
  expect((top < box.y && bottom > box.y) || (top < box.y + box.height && bottom > box.y + box.height), `the mark on ${id} stands on an edge`).toBe(true);
  const covers = await node(page, id)
    .locator(".c4-name")
    .evaluate((name, at) => {
      const range = document.createRange();
      range.selectNodeContents(name);
      return [...range.getClientRects()].some((r) => at.x < r.right - 1 && at.x + at.width > r.left + 1 && at.y < r.bottom - 2 && at.y + at.height > r.top + 2);
    }, at);
  expect(covers, `the mark on ${id} lies over its name`).toBe(false);
  return (await seen(mark)).join(" ");
}
/** The icon of a mark is drawn, and large enough to tell. */
const icon = async (mark: Locator) => expect((await mark.locator("svg").boundingBox())!.width).toBeGreaterThan(6);

test.describe("what warns or tells a state stays", () => {
  test.describe("in a draft", () => {
    test.use({ sampleDraft: true });

    test("the change, the status, sensitive data and open comments of a box, in the middle and far", async ({ page, server }) => {
      await call(server, "PATCH", `/drafts/${SAMPLE}`, { deprecated: { id: "session-cache", on: true } });
      await call(server, "POST", "/comments", { kind: "question", target: { type: "element", id: "database" }, text: "Who may read this?" });
      await openDiagram(page, KEY);
      await page.getByTestId(`draft-${SAMPLE}`).click();
      await expect(node(page, "held-payment-notifier")).toBeVisible();
      for (const [level, zoom] of LEVELS.slice(1)) {
        await zoomTo(page, zoom);
        await isAt(page, level);
        // The draft opens with the overlay of its changes: the chip keeps its word.
        expect(await markOn(page, "held-payment-notifier", page.getByTestId("badge-held-payment-notifier"))).toBe("Added");
        const status = page.getByTestId("status-session-cache");
        expect(await markOn(page, "session-cache", status)).toBe(level === "far" ? "" : "Deprecated");
        await icon(status);
        const sensitive = page.getByTestId("sensitive-session-cache");
        expect(await markOn(page, "session-cache", sensitive)).toBe("");
        await icon(sensitive);
        expect(await markOn(page, "database", page.getByTestId("comments-database"))).toBe("1");
      }
      // A button all the same.
      await page.getByTestId("comments-database").click();
      await expect(page.locator("[data-testid^=thread-]").first()).toContainText("Who may read this?");
    });
  });

  test.describe("for a person who cannot see everything", () => {
    test.use({ users: { list: PEOPLE } });

    test("the mark that a box connects to parts they cannot see, beside the one of sensitive data", async ({ browser, server }) => {
      await tagHidden(server);
      await makePartner(server);
      const { page, context } = await openAs(browser, server, "pat");
      await openDiagram(page, KEY);
      await expect(node(page, HIDDEN.id)).toHaveCount(0);
      const [mark, sensitive] = [page.getByTestId(`hidden-links-${API}`), page.getByTestId(`sensitive-${API}`)];
      for (const [level, zoom] of LEVELS.slice(1)) {
        await zoomTo(page, zoom);
        await isAt(page, level);
        await markOn(page, API, mark);
        await icon(mark);
        await markOn(page, API, sensitive);
        const [a, b] = [(await mark.boundingBox())!, (await sensitive.boundingBox())!];
        expect(a.x >= b.x + b.width - 1 || b.x >= a.x + a.width - 1, `beside each other, ${level}`).toBe(true);
      }
      await context.close();
    });
  });

  test("far, a line keeps the marks of sensitive data, of comments and of a changed contract, and the last one is still a button", async ({ page, server }) => {
    await call(server, "POST", "/comments", { kind: "comment", target: { type: "relationship", id: LINE }, text: "Every month?" });
    const file = path.join(server.root, "sample_code", "payments", "openapi.json");
    const contract = fs.readFileSync(file, "utf-8");
    expect(contract).toContain('"string"');
    fs.writeFileSync(file, contract.replaceAll('"string"', '"integer"'));
    await page.reload();
    await openDiagram(page, KEY);
    await isAt(page, "far");
    const sensitive = label(page, LINE).locator(".badge.sens-confidential");
    await icon(sensitive);
    expect(await seen(sensitive)).toEqual([]);
    expect(await seen(label(page, LINE))).toEqual(["1"]);
    const changed = page.getByTestId(`contract-edge-${PAYMENTS}`);
    await icon(changed);
    expect(await seen(changed)).toEqual([]);
    await changed.click();
    await expect(page.getByTestId("sec-rel-contracts")).toBeVisible();
  });

  test("a colour by tag keeps its value on each box, and a filter by it fades and hides as near", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("dock-tags").click();
    await page.getByTestId("overlay-Tier").click();
    const values = () => page.locator(".ov-chip").evaluateAll((all) => all.map((e) => e.textContent!));
    await zoomTo(page, NEAR);
    const near = await values();
    expect(near.filter((v) => v === "Tier 1").length).toBeGreaterThan(1);
    for (const [level, zoom] of LEVELS.slice(1)) {
      await zoomTo(page, zoom);
      await isAt(page, level);
      expect(await values()).toEqual(near);
      expect(await markOn(page, API, page.getByTestId(`badge-${API}`))).toBe("Tier 1");
    }
    const all = await page.locator(".c4-node").count();
    const first = near.filter((v) => v === "Tier 1").length;
    await page.getByTestId("chip-Tier 1").click();
    await page.getByTestId("filter-focus").click();
    await expect(page.locator(".c4-node.dimmed")).toHaveCount(all - first);
    await expect.poll(() => node(page, "statement-job").evaluate((e) => Number(getComputedStyle(e).opacity))).toBeLessThan(0.5);
    await page.getByTestId("chip-Tier 1").click();
    await page.getByTestId("filter-hide").click();
    await expect(page.locator(".c4-node")).toHaveCount(all - first);
    expect(await inBox(page, "statement-job")).toEqual(["Statement Job"]);
  });

  test("the value of a colour by tag stands beside the pin of comments, not over it", async ({ page, server }) => {
    await call(server, "POST", "/comments", { kind: "question", target: { type: "element", id: "database" }, text: "Who may read this?" });
    await openDiagram(page, KEY);
    await page.getByTestId("dock-tags").click();
    await page.getByTestId("overlay-Tier").click();
    for (const [level, zoom] of LEVELS) {
      await zoomTo(page, zoom);
      await isAt(page, level);
      const [chip, pin, box] = await Promise.all([page.getByTestId("badge-database"), page.getByTestId("comments-database"), node(page, "database")].map(async (l) => (await l.boundingBox())!));
      expect(chip!.x + chip!.width <= pin!.x || pin!.x + pin!.width <= chip!.x, `${level}: ${JSON.stringify({ chip, pin })}`).toBe(true);
      expect(chip!.x, level).toBeGreaterThanOrEqual(box!.x);
    }
  });

  test("the lens still counts: with one that shows no technology, the middle says what kind of box it is", async ({ page }) => {
    await openDiagram(page, KEY);
    await zoomTo(page, MIDDLE);
    expect(await inBox(page, API)).toEqual(["API Application", "Java, Spring MVC"]);
    await page.getByTestId("lens-select").selectOption("business");
    await openDiagram(page, KEY);
    await zoomTo(page, MIDDLE);
    await isAt(page, "middle");
    expect(await inBox(page, API)).toEqual(["API Application", "Container"]);
  });
});

test.describe("lines far away", () => {
  const OF_THE_BOX = ["derived:single-page-application->api-application", "derived:mobile-app->api-application", "api-application--monitoring-platform"];
  /** How much larger a label is drawn than the diagram around it. */
  const scaleOf = (page: Page, id: string) => label(page, id).evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a);

  test("the labels of the selected line and of a selected box's lines are there, larger, and go with the selection", async ({ page }) => {
    await openDiagram(page, KEY);
    await isAt(page, "far");
    expect(await seenLabels(page)).toEqual([]);
    await node(page, API).click();
    await expect.poll(() => seenLabels(page)).toEqual(expect.arrayContaining(OF_THE_BOX));
    expect(await seenLabels(page)).not.toContain(LINE);
    for (const id of OF_THE_BOX) expect(await scaleOf(page, id)).toBeCloseTo(1.6);
    // Larger labels can lie over each other: the one under the pointer comes to the front, and is as large as near.
    await label(page, OF_THE_BOX[2]!).hover({ force: true });
    await expect.poll(() => scaleOf(page, OF_THE_BOX[2]!)).toBeCloseTo(2.8);
    await page.keyboard.press("Escape");
    await expect.poll(() => seenLabels(page)).toEqual([]);

    await label(page, LINE).click();
    await expect.poll(() => seenLabels(page)).toEqual([LINE]);
    await clickEmptyCanvas(page);
    await expect.poll(() => seenLabels(page)).toEqual([]);
    // Near, no label is larger than another.
    await node(page, API).click();
    await zoomTo(page, NEAR);
    await isAt(page, "near");
    for (const id of OF_THE_BOX) expect(await scaleOf(page, id)).toBe(1);
  });

  test("a flow keeps the numbers of its steps on the lines and the label of the step that is played", async ({ page }) => {
    const [first, second] = ["single-page-application--payments-controller", "payments-controller--session-cache"];
    /** What stands on the line in the place of the label. */
    const number = (id: string) => label(page, id).evaluate((e) => getComputedStyle(e, "::after").content.split(" / ")[0]);
    await openDiagram(page, "flow-make-a-payment");
    await zoomTo(page, NEAR);
    await isAt(page, "near");
    expect([await number(first), await number(second)]).toEqual(["none", "none"]);
    await zoomTo(page, FAR);
    await isAt(page, "far");
    expect(await seenLabels(page)).toEqual([]);
    expect([await number(first), await number(second)]).toEqual(['"1, 16"', '"2, 3"']);
    await page.getByTestId("step-next").click();
    await expect(label(page, first)).toHaveClass(/current/);
    await zoomTo(page, FAR);
    await isAt(page, "far");
    expect(await seenLabels(page)).toEqual([first]);
    expect(await scaleOf(page, first)).toBeCloseTo(2);
    expect([await number(first), await number(second)]).toEqual(["none", '"2, 3"']);
  });

  test("the place of a label that is not seen says it in a tooltip, and takes a click, a double-click and the menu, but is not dragged", async ({ page }) => {
    await openDiagram(page, KEY);
    await isAt(page, "far");
    await label(page, LINE).hover();
    await expect(page.getByTestId("tooltip")).toContainText("Delivers month-end statements to (");
    await expect(page.getByTestId("tooltip")).toContainText("Double-click to open the connector detail");

    const OTHER = "web-application--single-page-application";
    const place = () => label(page, OTHER).evaluate((e) => e.style.transform);
    const view = () => page.locator(".react-flow__viewport").evaluate((e) => (e as HTMLElement).style.transform);
    const drag = async () => {
      const at = (await label(page, OTHER).boundingBox())!;
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      await page.mouse.down();
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2 + 12, { steps: 6 });
      await page.mouse.up();
    };
    // A pulled label is saved when it is let go, and drawn at its new place a little later.
    const saves: string[] = [];
    page.on("request", (q) => void (q.method() !== "GET" && saves.push(`${q.method()} ${new URL(q.url()).pathname}`)));
    const [was, seenAs] = [await place(), await view()];
    await drag();
    expect(await view()).toBe(seenAs);

    await label(page, OTHER).click();
    await expect(page.getByTestId("edge-panel")).toContainText("Web Application → Single-Page Application");
    await clickEmptyCanvas(page);
    await label(page, OTHER).click({ button: "right" });
    await expect(page.getByTestId("context-menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await clickEmptyCanvas(page);

    expect(saves).toEqual([]);
    expect(await place()).toBe(was);

    // Near, the same pull moves the label.
    await zoomTo(page, NEAR, label(page, OTHER));
    await drag();
    await expect.poll(place).not.toBe(was);
    expect(saves).toEqual([`PUT /api/diagrams/${KEY}/layout`]);

    await zoomTo(page, FAR);
    await clickEmptyCanvas(page);
    await label(page, LINE).dblclick();
    await expect.poll(() => page.evaluate(() => window.location.hash)).toContain(`connector-${LINE}`);
  });
});

test.describe("the label of a line far away: keyboard, pointer, and what it lies over", () => {
  test("Tab to a line shows its label, larger, and the label goes with the keyboard", async ({ page }) => {
    await openDiagram(page, KEY);
    await isAt(page, "far");
    const focused = () => page.evaluate(() => document.activeElement?.closest(".react-flow__edge")?.getAttribute("data-id") ?? null);
    // From the first line in the page on; the pointer is on none.
    await page.locator(".react-flow__edge").first().focus();
    await page.keyboard.press("Tab");
    const first = await focused();
    expect(first).not.toBeNull();
    await expect.poll(() => seenLabels(page)).toEqual([first]);
    expect(await label(page, first!).evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a)).toBeCloseTo(2);
    await page.keyboard.press("Tab");
    const second = await focused();
    expect(second).not.toBe(first);
    await expect.poll(() => seenLabels(page)).toEqual([second]);
    await page.getByTestId("export").focus();
    await expect.poll(() => seenLabels(page)).toEqual([]);
  });

  test("the label of the selected line lies over the boxes it reaches", async ({ page }) => {
    // Its larger label reaches over the box that the line starts at.
    const line = "derived:notification-service->push-notification-service";
    await openDiagram(page, KEY);
    await isAt(page, "far");
    await label(page, line).click();
    // Without the pointer on it, which brings a label to the front by itself.
    await page.getByTestId("breadcrumb").hover();
    await expect.poll(() => label(page, line).evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a)).toBeCloseTo(2);
    expect(await seenLabels(page)).toEqual([line]);
    const at = (await label(page, line).boundingBox())!;
    const box = (await node(page, "notification-service").boundingBox())!;
    expect(box.x < at.x + at.width - 3 && box.x + box.width > at.x + 3 && box.y < at.y + at.height - 3 && box.y + box.height > at.y + 3).toBe(true);
    const under = await label(page, line).evaluate((l) => {
      const { left, top, width, height } = l.getBoundingClientRect();
      const points = Array.from({ length: 45 }, (_, i) => [left + 2 + ((width - 4) * (i % 9)) / 8, top + 2 + ((height - 4) * Math.floor(i / 9)) / 4] as const);
      return points.flatMap(([x, y]) => document.elementFromPoint(x, y)?.closest<HTMLElement>(".react-flow__node")?.dataset.id ?? []);
    });
    expect(under).toEqual([]);
  });

  test("the marks of a line take a click, and the room around its label is not the label's", async ({ page }) => {
    await openDiagram(page, KEY);
    await isAt(page, "far");
    const [on, beside] = await label(page, LINE).evaluate((l) => {
      const hit = (x: number, y: number) => l.contains(document.elementFromPoint(x, y));
      const badge = l.querySelector(".badge.sens-confidential")!;
      const mark = badge.getBoundingClientRect();
      const { left, right, top, bottom } = l.getBoundingClientRect();
      const [x, y] = [(left + right) / 2, (top + bottom) / 2];
      const marked = (px: number, py: number) => px > mark.left - 2 && px < mark.right + 2 && py > mark.top - 2 && py < mark.bottom + 2;
      const around = [4, 10, 16].flatMap((d) => [
        [left - d, y],
        [right + d, y],
        [x, top - d],
        [x, bottom + d],
      ]) as [number, number][];
      return [badge.contains(document.elementFromPoint((mark.left + mark.right) / 2, (mark.top + mark.bottom) / 2)), around.filter(([px, py]) => !marked(px, py) && hit(px, py))] as const;
    });
    expect(on).toBe(true);
    expect(beside).toEqual([]);
  });

  test("the tooltip of an unseen label says its condition too, and near the label speaks for itself again", async ({ page }) => {
    const line = "payment-orchestrator--fraud-check-client";
    await openDiagram(page, "components-payments-service");
    await zoomTo(page, FAR, label(page, line));
    await isAt(page, "far");
    await label(page, line).hover();
    const tip = page.getByTestId("tooltip");
    await expect(tip).toContainText("Condition: instant-low-value = off; always on for payments of £30 or more");
    await expect(label(page, line)).toHaveAttribute("data-tip", /./);
    await zoomTo(page, NEAR, label(page, line));
    await isAt(page, "near");
    await label(page, line).hover();
    await expect(label(page, line)).not.toHaveAttribute("data-tip", /./);
  });
});

test.describe("working with a box far away", () => {
  test("what is inside shows under the pointer, with the keyboard on the box and while it is selected", async ({ page }) => {
    await openDiagram(page, KEY);
    await isAt(page, "far");
    const inside = page.getByTestId(`drill-mark-${API}`);
    const strength = () => inside.evaluate((e) => getComputedStyle(e).opacity);
    const { width } = (await canvas(page).boundingBox())!;
    const away = () => canvas(page).hover({ position: { x: width - 15, y: 300 } });
    await away();
    await expect.poll(strength).toBe("0");
    await node(page, API).hover();
    await expect.poll(strength).toBe("1");
    await away();
    await expect.poll(strength).toBe("0");
    await page.locator(`.react-flow__node[data-id="${API}"]`).focus();
    await expect.poll(strength).toBe("1");
    await page.keyboard.press("Enter");
    await expect(node(page, API)).toHaveClass(/selected/);
    await expect.poll(strength).toBe("1");
    await inside.click();
    await expect(page.getByTestId("context-menu")).toBeVisible();
  });

  test("a box is renamed with the keyboard: the field is as large as the name was and stays in the box", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await isAt(page, "far");
    const size = (l: Locator) => l.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    const was = await size(node(page, API).locator(".c4-name"));
    await node(page, API).click();
    await page.keyboard.press("F2");
    const field = node(page, API).getByRole("textbox", { name: "Name" });
    await expect(field).toBeFocused();
    expect(await size(field)).toBe(was);
    const [box, at] = [(await node(page, API).boundingBox())!, (await field.boundingBox())!];
    expect(at.x >= box.x - 1 && at.x + at.width <= box.x + box.width + 1).toBe(true);
    const name = "Gateway for the Web and Mobile Apps";
    await field.fill(name);
    await field.press("Enter");
    await waitUntil(async () => (await api(server, `/diagrams/${KEY}`)).nodes.some((n: { id: string; name: string }) => n.id === API && n.name === name));
    await expect(node(page, API).locator(".c4-name")).toHaveText(name);
    // A longer name is smaller.
    await expect.poll(() => size(node(page, API).locator(".c4-name"))).toBeLessThan(was);
  });
});

test.describe("the same at every level", () => {
  test.describe("with notes and comments", () => {
    test.use({ sampleNotes: true });

    for (const key of [KEY, "flow-make-a-payment"])
      test(`${key}: what a screen reader finds, and what the Key says`, async ({ page }) => {
        await openDiagram(page, key);
        await zoomTo(page, NEAR);
        const read = () => page.locator(".react-flow__viewport").ariaSnapshot();
        const near = { read: await read(), key: await keyOnScreen(page) };
        expect(near.read).toMatch(/Container|Component/);
        for (const [level, zoom] of LEVELS.slice(1)) {
          await zoomTo(page, zoom);
          await isAt(page, level);
          expect(await read(), level).toBe(near.read);
          expect(await keyOnScreen(page), level).toEqual(near.key);
        }
      });
  });

  test("a picture taken from far away is the one taken near, with every description, and the screen is far again after it", async ({ page }) => {
    // The title has the day.
    await page.clock.setFixedTime(new Date("2026-12-29T12:00:00Z"));
    await openDiagram(page, KEY);
    await zoomTo(page, NEAR);
    const near = { svg: await take(page, "svg"), png: await take(page, "png") };
    await zoomTo(page, FAR);
    await isAt(page, "far");
    const far = { svg: await take(page, "svg"), png: await take(page, "png") };
    await isAt(page, "far");
    expect(await inBox(page, API)).toEqual(["API Application"]);
    expect(sameFile(far.svg, near.svg)).toBe(true);
    expect(await differentPixels(page, far.png, near.png)).toBe(0);
    const svg = await readSvg(page, far.svg);
    expect(svg.boxes[API]!.text).toMatch(/Provides .*Sensitive: confidential/);
    expect(svg.boxes["single-page-application"]!.text).toMatch(/Provides .*Container · JavaScript, Angular/);
    expect(svg.texts).toEqual(expect.arrayContaining(["Delivers month-end statements to"]));
  });

  test("System Testing shows everything however far away, and leaving it brings the level back", async ({ page }) => {
    await openDiagram(page, KEY);
    await zoomTo(page, FAR);
    await isAt(page, "far");
    await page.getByTestId("testing-toggle").click();
    await expect(page.getByTestId("testing-strip")).toBeVisible();
    await isAt(page, "near");
    await zoomTo(page, 0.3);
    await isAt(page, "near");
    expect((await inBox(page, API)).join(" ")).toMatch(/Provides .*Sensitive: confidential/);
    expect(await seenLabels(page)).toContain(LINE);
    await page.getByTestId("testing-exit").click();
    await expect(page.getByTestId("testing-strip")).toHaveCount(0);
    await zoomTo(page, FAR);
    await isAt(page, "far");
    expect(await inBox(page, API)).toEqual(["API Application"]);
  });
});

test("an exported page says as much at each level", async ({ page, site }) => {
  await openSite(page, site, `#/d/${KEY}`);
  await expect(node(page, API)).toBeVisible();
  await zoomTo(page, FAR);
  await isAt(page, "far");
  expect(await inBox(page, API)).toEqual(["API Application"]);
  expect(await seenLabels(page)).toEqual([]);
  await zoomTo(page, MIDDLE);
  await isAt(page, "middle");
  expect(await inBox(page, API)).toEqual(["API Application", "Java, Spring MVC"]);
  await zoomTo(page, NEAR);
  await isAt(page, "near");
  expect((await inBox(page, API)).join(" ")).toContain("Sensitive: confidential");
  expect(await seenLabels(page)).toContain(LINE);
});

test("far away a second click on the name of a box only selects it, and F2 and the pencil rename it; nearer the second click renames", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await page.clock.install();
  const name = node(page, API).locator(".c4-name");
  const field = node(page, API).getByRole("textbox", { name: "Name" });
  /** Two clicks far enough apart to be no double-click, and longer than the second one waits before it renames. */
  const twice = async () => {
    await name.click();
    await expect(node(page, API)).toHaveClass(/selected/);
    await page.clock.runFor(2000);
    await expect(field).toHaveCount(0);
    await name.click();
    await page.clock.runFor(2000);
  };
  for (const [level, zoom] of LEVELS) {
    await zoomTo(page, zoom, node(page, API));
    await isAt(page, level);
    await twice();
    await expect(field, level).toHaveCount(level === "far" ? 0 : 1);
    await expect(node(page, API)).toHaveClass(/selected/);
    if (level !== "far") await field.press("Escape");
    await expect(field).toHaveCount(0);
    await page.keyboard.press("F2");
    await expect(field, `F2, ${level}`).toBeFocused();
    await field.press("Escape");
    await page.getByTestId("qb-rename").click();
    await expect(field, `the pencil, ${level}`).toBeFocused();
    await field.press("Escape");
    await page.keyboard.press("Escape");
    await expect(node(page, API)).not.toHaveClass(/selected/);
  }

  // What the box says of it is true at every zoom.
  await expect(node(page, API)).toHaveAttribute("data-tip", /select, then press F2 to rename$/);
  await name.click();
  await expect(node(page, API)).toHaveAttribute("data-tip", /Press F2 to rename, or click the name close up$/);

  // A double-click does there what it does near: it opens a box with a diagram inside, and renames one that has none.
  const empty = node(page, "personal-banking-customer");
  await empty.locator(".c4-name").dblclick();
  await expect(empty.getByRole("textbox", { name: "Name" })).toBeFocused();
  await page.keyboard.type("Private Customer");
  await page.keyboard.press("Enter");
  await expect.poll(async () => ((await api(server, "/state")).elements as { id: string; name: string }[]).some((e) => e.name === "Private Customer")).toBe(true);
  await name.dblclick();
  await expect(page).toHaveURL(new RegExp(`components-${API}`));
});
