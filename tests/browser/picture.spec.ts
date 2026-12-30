/** Downloaded pictures of a diagram (PRO-25, Wave 37), read from the files themselves: the title and the key of the SVG, nothing in the file that the picture does not show, the switch that leaves title and key out, what stays out of every picture, versions, filters, flows and code, lines and arrowheads outside the boxes, the PNG, and a screen on which nothing moves. */

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Page, Request } from "@playwright/test";
import { api, callAs, expect, node, openDiagram, test, type Server } from "./fixtures.js";
import { HIDDEN, makePartner, openAs, PEOPLE, tagHidden } from "./hidingHelpers.js";
import { asNear, differentPixels, downloaded, keyOnScreen, looksOf, readPng, readSvg, sameFile, take, type Area, type SvgPicture } from "./pictureHelpers.js";

const KEY = "containers-internet-banking-system";
const PAY = "components-payments-service";
const LINE = "web-application--single-page-application";

// An evening in Honolulu: in the time of the server's logs (UTC) it is the next day already. The title has the day of the person.
const DAY = "2026-12-28";
test.use({ timezoneId: "Pacific/Honolulu" });
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date("2026-12-29T05:00:00Z")));

async function call(server: Server, method: string, p: string, body?: unknown, draft?: string): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(draft ? { "X-DP-Model": `draft:${draft}` } : {}) };
  const r = await fetch(`${server.url}api${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  expect(r.ok, `${method} ${p}: ${text}`).toBe(true);
  return JSON.parse(text);
}
/** Open a diagram with what was changed on the server just before. */
async function openAgain(page: Page, key: string): Promise<void> {
  await page.reload();
  await openDiagram(page, key);
}
/** A picture carries dp's own typeface, and reads it from dp: the file with the Latin letters, which is all that the demo needs. */
const ofTypeface = (r: Request) => new URL(r.url()).pathname === "/assets/inter-latin.woff2";
const ids = (svg: SvgPicture) => svg.key!.rows.map((r) => r.id);
const inside = (svg: SvgPicture, a: Area) => a.x >= 0 && a.y >= 0 && a.x + a.w <= svg.w && a.y + a.h <= svg.h;
const drawnBoxes = (page: Page) => page.locator(".c4-node").evaluateAll((all) => all.map((n) => n.getAttribute("data-testid")!.slice("node-".length)).sort());

/** Right-click empty canvas: the right edge, mid-height (floating bars and the palette cover the rest). */
async function canvasMenu(page: Page): Promise<void> {
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.getByTestId("canvas").click({ button: "right", position: { x: box.width - 40, y: box.height / 2 } });
  await page.getByTestId("ctx-download").hover();
  await expect(page.getByTestId("ctx-picture-key")).toBeVisible();
}

test.describe("the SVG", () => {
  test("has a title, the level and the day above the diagram, and below it the rows of the Key on the screen, in their order", async ({ page }) => {
    await openDiagram(page, KEY);
    const file = await take(page, "svg");
    expect(path.basename(file)).toBe(`${KEY}.svg`);
    const svg = await readSvg(page, file);
    expect([svg.title, ...svg.about]).toEqual(["Container diagram of Internet Banking System", `C4 level 2, containers · Downloaded on ${DAY}`]);
    expect(svg.name).toBe(svg.title);
    // The same words and the same small drawings, group by group.
    expect(svg.key).toEqual(await keyOnScreen(page));
    expect(svg.key!.groups).toEqual(["Key", "Boxes", "Symbols", "Lines", "Marks"]);
    expect(svg.key!.rows.length).toBeGreaterThan(20);
    // Each box and label looks as on the screen, its texts break in the same places, and none of the app's own marks is among its parts.
    expect(svg.looks).toEqual(await looksOf(page));
    // The title, then the diagram with every box, then the key.
    expect(Object.keys(svg.boxes).sort()).toEqual(await drawnBoxes(page));
    const boxes = Object.values(svg.boxes);
    expect(svg.titleArea!.y + svg.titleArea!.h).toBeLessThan(Math.min(...boxes.map((b) => b.y)));
    expect(svg.keyArea!.y).toBeGreaterThan(Math.max(...boxes.map((b) => b.y + b.h)));
    for (const part of [svg.titleArea!, svg.keyArea!, ...boxes]) expect(inside(svg, part)).toBe(true);
  });

  test("a browser that measures a text a hair wider still draws every name and every price whole", async ({ page }) => {
    await openDiagram(page, KEY);
    const tab = await page.context().newPage();
    await tab.goto(pathToFileURL(await take(page, "svg")).href);
    /** The texts that stand on one line and are not cut. */
    const whole = () =>
      tab.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("foreignObject *")]
          .filter((e) => e instanceof HTMLElement && [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue!.trim()))
          .filter((e) => {
            const all = document.createRange();
            all.selectNodeContents(e);
            const lines = [...all.getClientRects()].filter((r) => r.width > 0);
            return Math.max(...lines.map((r) => r.top)) < Math.min(...lines.map((r) => (r.top + r.bottom) / 2)) && !(getComputedStyle(e).textOverflow === "ellipsis" && e.scrollWidth > e.clientWidth);
          })
          .map((e) => e.textContent!),
      );
    const before = await whole();
    expect(before).toEqual(expect.arrayContaining(["Mobile App", "Statement Job", "$40/mo", "$1,210/mo", "Sensitive: confidential"]));
    // Safari's engine is a few thousandths of a pixel wider for each text. This is more: up to half a pixel.
    await tab.evaluate(() => {
      const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
      style.textContent = "* { letter-spacing: 0.02px !important }";
      document.documentElement.append(style);
    });
    expect(await whole()).toEqual(before);
  });
});

test.describe("nothing in the file that the picture does not show", () => {
  for (const key of [KEY, PAY, "code-payments-controller"])
    test(`${key}: no tooltip, no path of a file, no ID of the model, no rest of a text that is cut`, async ({ page, server }) => {
      await openDiagram(page, key);
      const file = await take(page, "svg");
      const all = fs.readFileSync(file, "utf-8");
      // The part that is copied from the page; the title and the key around it are dp's own.
      const text = all.slice(all.indexOf("<foreignObject"), all.lastIndexOf("</foreignObject>"));
      const svg = await readSvg(page, file);
      expect(svg.looks).toEqual(await looksOf(page));
      expect(svg.attributes.filter((a) => /^(title|id|class|role|tabindex|href|data-.*|aria-.*)$/.test(a))).toEqual(["id"]);
      // The only pictures are the logos beside the names of technologies: each holds its whole drawing, and says nothing.
      const pictures = text.match(/<img\b[^>]*>/g) ?? [];
      expect(pictures.filter((p) => !/ src="data:image\/svg\+xml,[^"]+"/.test(p) || !p.includes(' alt=""'))).toEqual([]);
      expect(text.replace(/<img\b[^>]*>/g, "")).not.toMatch(/ (src|alt)="/);

      const shown = svg.texts.join("\n");
      const inFile = (words: string[]) => words.filter((w) => !shown.includes(w) && [w, w.replace(/&/g, "&amp;")].some((x) => text.includes(x)));
      const lookNow = () =>
        page.evaluate(() => {
          const all = [...document.querySelectorAll<HTMLElement>(".react-flow__viewport *")];
          const cut = (e: HTMLElement) => e.matches(".c4-name, .c4-desc") && (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1);
          return {
            tooltips: [...new Set(all.flatMap((e) => ["title", "data-tip", "aria-label", "aria-description"].map((a) => e.getAttribute(a) ?? "")))].filter((t) => t.length > 12),
            whole: all.filter(cut).map((e) => e.textContent!),
            // The texts that their box has no room for: on the screen a screen reader still says them.
            noRoom: all.filter((e) => e.matches(".no-room")).map((e) => ({ box: e.closest(".react-flow__node")!.getAttribute("data-id")!, text: e.textContent! })),
          };
        });
      const onScreen = await asNear(page, lookNow);
      expect(onScreen.tooltips.length).toBeGreaterThan(5);
      expect(inFile(onScreen.tooltips)).toEqual([]);
      // What is cut on the screen is cut in the file, and whole on the screen again.
      if (key !== "code-payments-controller") expect(onScreen.whole.length).toBeGreaterThan(2);
      expect(svg.texts.filter((t) => onScreen.whole.includes(t))).toEqual([]);
      for (const whole of onScreen.whole) expect(whole).not.toContain("\u00a0\u00a0");
      if (key === KEY) expect(onScreen.noRoom.map((t) => t.box)).toContain("push-notification-service");
      expect(onScreen.noRoom.filter((m) => svg.boxes[m.box]!.text.includes(m.text))).toEqual([]);

      const { elements, relationships } = (await api(server, "/state")) as { elements: { id: string; codePaths?: string[] }[]; relationships: { id: string }[] };
      // An ID of one word, such as "database", is a word of the diagram too.
      const known = [...elements, ...relationships].map((x) => x.id).filter((id) => id.includes("-"));
      expect(known).toEqual(expect.arrayContaining(["internet-banking-system", LINE]));
      expect(inFile(known)).toEqual([]);
      const paths = elements.flatMap((e) => e.codePaths ?? []);
      expect(paths.length).toBeGreaterThan(10);
      expect(inFile(paths)).toEqual([]);
    });

  test("leaving out the rest of a long text changes nothing that a person sees", async ({ page, server }) => {
    const texts = {
      "api-application": "Words of many lengths that go on for longer than two lines hold, and then for some more, so that dp cuts them.",
      "web-application": "OneWordWithoutAnyPlaceToBreak".repeat(9),
      "mobile-app": "A-name-with-hyphens-and/slashes/in/it-".repeat(6),
      database: "\u6f22\u5b57\u304b\u306a\u4ea4\u3058\u308a\u6587".repeat(16),
      "single-page-application": "\u{1F680}\u{1F468}\u200d\u{1F469}\u200d\u{1F467} ".repeat(30),
    };
    for (const [id, description] of Object.entries(texts)) await call(server, "PATCH", `/elements/${id}`, { description });
    await openAgain(page, KEY);
    for (const [id, description] of Object.entries(texts)) await expect(node(page, id).locator(".c4-desc")).toHaveText(description.trim());
    const cut = await take(page, "png");
    const size = fs.statSync(await take(page, "svg")).size;
    // dp asks whether something is larger than its element, and leaves the text alone when it is not.
    await page.evaluate(() => {
      for (const of of ["scrollHeight", "scrollWidth"]) Object.defineProperty(Element.prototype, of, { get: () => 0 });
    });
    expect(fs.statSync(await take(page, "svg")).size).not.toBe(size);
    expect(await differentPixels(page, cut, await take(page, "png"))).toBeLessThan(40);
  });

  test("a colour in the project's files that is an address is not loaded, not in the file, and drawn as if it was not set", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const plain = await take(page, "png");
    const address = 'url("/api/state")';
    const sidecar = path.join(server.root, "architecture", "designperspectives.json");
    const sc = JSON.parse(fs.readFileSync(sidecar, "utf-8"));
    sc.styles = { ...sc.styles, "web-application": { fill: address, stroke: address, text: address }, [LINE]: { stroke: address, text: address } };
    const tier = sc.tagGroups.find((g: any) => g.name === "Tier");
    for (const v of tier.values) v.color = address;
    fs.writeFileSync(sidecar, JSON.stringify(sc, null, 2));
    await openAgain(page, KEY);
    const asked: string[] = [];
    page.on("request", (r) => ofTypeface(r) || asked.push(r.url().slice(0, 100)));
    expect(sameFile(await take(page, "png"), plain)).toBe(true);
    // The values of a tag group on the boxes, in the dock and in the key.
    await page.getByTestId("dock-tags").click();
    await page.getByTestId("overlay-Tier").click();
    await expect(node(page, "web-application").locator(".ov-chip")).toBeVisible();
    const file = await take(page, "svg");
    expect(fs.readFileSync(file, "utf-8")).not.toContain("api/state");
    expect(ids(await readSvg(page, file)).filter((r) => r.startsWith("overlay-"))).toEqual(["overlay-__none"]);
    expect(asked).toEqual([]);
    expect(JSON.parse(fs.readFileSync(sidecar, "utf-8")).styles["web-application"].fill).toBe(address);
  });
});

test.describe("what belongs to the app", () => {
  test("no comment, note, drill mark, dot or grip is in the picture, and a selected box or line leaves no trace in it", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const clean = await take(page, "svg");
    const comment = (target: object, more: object = {}) => call(server, "POST", "/comments", { kind: "question", target, text: "Is this so?", ...more });
    await comment({ type: "element", id: "api-application" });
    await comment({ type: "relationship", id: LINE });
    await comment({ type: "diagram", id: KEY }, { position: { x: 2000, y: 100 } });
    await call(server, "POST", `/diagrams/${KEY}/stickies`, { text: "Remember the limit", x: 100, y: 100 });
    await openAgain(page, KEY);
    // All of it is on the screen.
    await expect(page.getByTestId("comments-api-application")).toBeVisible();
    await expect(page.getByTestId(`comments-edge-${LINE}`)).toHaveCount(1);
    await expect(page.locator(".canvas-notes [data-testid^=note-]")).toHaveCount(1);
    await expect(page.locator(".canvas-stickies").getByText("Remember the limit")).toBeVisible();
    await expect(node(page, "api-application").locator(".drill-mark")).toHaveText("6");
    await expect(page.getByTestId("open-mark-database")).toHaveText("open");

    const plain = await take(page, "svg");
    expect(sameFile(plain, clean)).toBe(true);
    const svg = await readSvg(page, plain);
    expect(svg.texts.filter((t) => /^(open|\d+)$/.test(t) || /Is this so|Remember the limit/.test(t))).toEqual([]);

    await node(page, "api-application").click();
    await expect(page.locator(".c4-node.selected .resize-handle, .react-flow__resize-control").first()).toBeAttached();
    expect(sameFile(await take(page, "svg"), plain)).toBe(true);
    await expect(node(page, "api-application")).toHaveClass(/selected/);

    await page.getByTestId(`edge-${LINE}`).click({ force: true });
    await expect(page.locator(".edge-grip").first()).toBeAttached();
    expect(sameFile(await take(page, "svg"), plain)).toBe(true);
    await expect(page.locator(".edge-grip").first()).toBeAttached();
  });

  test("the picture is the same however far the diagram is zoomed, and whatever the pointer is on", async ({ page }) => {
    await openDiagram(page, KEY);
    const plain = await take(page, "svg");
    const byKeyboard = async (over: () => Promise<void>) => {
      await page.getByTestId("export").click();
      await page.getByTestId("export-svg").focus();
      await over();
      return downloaded(page, () => page.keyboard.press("Enter"));
    };
    await page.locator(".react-flow__controls-zoomin").click();
    expect(sameFile(await byKeyboard(() => node(page, "database").hover()), plain)).toBe(true);
    expect(sameFile(await byKeyboard(() => page.getByTestId(`edge-${LINE}`).hover()), plain)).toBe(true);
    // On the screen the chip of an overlay gives way to "open".
    await page.getByTestId("lens-select").selectOption("devops");
    const chip = node(page, "database").locator(".ov-chip");
    await expect(chip).toHaveText("Oracle Database Schema");
    const [width, chips] = [await chip.evaluate((e) => e.getBoundingClientRect().width), await take(page, "svg")];
    await node(page, "database").hover();
    await expect.poll(() => chip.evaluate((e) => e.getBoundingClientRect().width)).toBeLessThan(width);
    expect(sameFile(await byKeyboard(() => node(page, "database").hover()), chips)).toBe(true);
  });

  test("a breakpoint, an intercept point and a paused call of the testing mode are not in it", async ({ page, server }) => {
    const service = http.createServer((_, res) => res.end("{}"));
    await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
    const line = "single-page-application--payments-controller";
    try {
      await call(server, "PATCH", "/elements/payments-service", { runUrl: `http://127.0.0.1:${(service.address() as AddressInfo).port}/` });
      await openAgain(page, PAY);
      const before = { svg: await readSvg(page, await take(page, "svg")), png: await take(page, "png") };
      await page.getByTestId("testing-toggle").click();
      await node(page, "session-cache").click();
      await page.getByTestId("bp-toggle").click();
      await expect(page.getByTestId("bp-node-session-cache")).toBeVisible();
      await page.getByTestId(`edge-${line}`).click();
      await page.getByTestId("point-open").click();
      const base = (await page.getByTestId("point-url").innerText()).trim();
      await page.getByTestId("bp-toggle").click();
      await expect(page.getByTestId(`bp-edge-${line}`)).toHaveAttribute("data-state", "on");
      const pending = fetch(`${base}/api/payments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      await expect(page.getByTestId(`paused-edge-${line}`)).toBeVisible();
      // On the screen the line looks like the step of a flow that is played.
      await expect(page.locator(`[data-id="${line}"] .react-flow__edge-path`)).toHaveClass(/current/);

      // Part by part and to the pixel what it was before the mode was on.
      const svg = await readSvg(page, await take(page, "svg"));
      expect(svg).toEqual(before.svg);
      expect(svg.lines[line]!.stroke).toBe("rgb(96, 165, 250)");
      expect(ids(svg)).not.toContain("flow-current");
      expect(svg.texts.filter((t) => /paused|^:\d+$|\bcalls?\b.*\d/.test(t))).toEqual([]);
      expect(sameFile(await take(page, "png"), before.png)).toBe(true);
      await expect(page.getByTestId(`paused-edge-${line}`)).toBeVisible();
      await page.getByTestId("testing-continue").click();
      expect((await pending).status).toBe(200);
    } finally {
      service.closeAllConnections();
      service.close();
    }
  });
});

test("Title and key: on until it is switched off in either menu, which stays open; off leaves the diagram alone; the browser remembers it", async ({ page }) => {
  await openDiagram(page, KEY);
  const whole = await take(page, "svg");
  const toolbar = page.getByTestId("picture-key");
  const rightClick = page.getByTestId("ctx-picture-key");
  await page.getByTestId("export").click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Title and key" })).toBeChecked();
  await toolbar.click();
  await expect(toolbar).not.toBeChecked();
  const bare = await readSvg(page, await downloaded(page, () => page.getByTestId("export-svg").click()));
  expect(bare).toMatchObject({ title: null, about: [], key: null, name: "Internet Banking System — containers" });
  const full = await readSvg(page, whole);
  expect(Object.keys(bare.boxes)).toEqual(Object.keys(full.boxes));
  expect(bare.h).toBeLessThan(full.h - full.keyArea!.h);

  // Kept after a reload, and the other menu says the same. It changes the choice too.
  await openAgain(page, KEY);
  await page.getByTestId("export").click();
  await expect(toolbar).not.toBeChecked();
  await page.keyboard.press("Escape");
  await canvasMenu(page);
  await expect(rightClick).toHaveText("Title and key");
  await expect(rightClick).not.toBeChecked();
  const alone = await downloaded(page, () => page.getByTestId("ctx-download-svg").click());
  expect((await readSvg(page, alone)).title).toBeNull();
  await canvasMenu(page);
  await rightClick.click();
  await expect(rightClick).toBeChecked();
  // The same picture as from the toolbar.
  expect(sameFile(await downloaded(page, () => page.getByTestId("ctx-download-svg").click()), whole)).toBe(true);
  await page.getByTestId("export").click();
  await expect(toolbar).toBeChecked();
});

test("the Download menu with the keyboard: arrows go through it and move no box, Space switches, and the button has the focus after it", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, "api-application").click();
  const place = () => page.locator('.react-flow__node[data-id="api-application"]').evaluate((n: HTMLElement) => n.style.transform);
  const before = await place();
  const sent: string[] = [];
  page.on("request", (r) => r.method() !== "GET" && sent.push(r.url()));
  const button = page.getByTestId("export");
  const setting = page.getByTestId("picture-key");
  await button.press("Enter");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("export-png")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("export-csv")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(setting).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press(" ");
  await expect(setting).not.toBeChecked();
  await expect(setting).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("export-csv")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(setting).toHaveCount(0);
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByTestId("export-svg").focus();
  await downloaded(page, () => page.keyboard.press("Enter"));
  await expect(button).toBeFocused();
  expect(await place()).toBe(before);
  expect(sent).toEqual([]);
});

test.describe("the heading and the key say what is shown", () => {
  test("a draft with the Changes overlay: its name and what it is compared with, and a row for each kind of change", async ({ page, server }) => {
    const { id } = await call(server, "POST", "/drafts", { title: "Fewer parts" });
    await call(server, "POST", "/elements", { kind: "container", name: "Audit Log", parentId: "internet-banking-system" }, id);
    await call(server, "PATCH", "/elements/web-application", { description: "Serves the pages." }, id);
    await call(server, "PATCH", "/elements/sign-in-controller", { description: "Signs people in." }, id);
    await call(server, "DELETE", "/elements/statement-job", undefined, id);
    await openAgain(page, KEY);
    await page.getByTestId(`draft-${id}`).click();
    await expect(node(page, "statement-job")).toHaveClass(/ghost/);
    await expect(page.getByTestId("chip-added")).toBeVisible();

    const svg = await readSvg(page, await take(page, "svg"));
    expect(svg.about.slice(1)).toEqual(["Draft: Fewer parts, compared with the main model when the draft was made"]);
    expect(svg.key!.rows.filter((r) => r.id.startsWith("change-")).map((r) => r.label)).toEqual(["Added", "Changed", "Changed inside", "Removed", "Unchanged (faded)"]);
    expect(svg.key).toEqual(await keyOnScreen(page));
    expect(Object.keys(svg.boxes)).toEqual(expect.arrayContaining(["audit-log", "statement-job"]));
    // Without the overlay only what was removed is drawn in its own way.
    await page.getByTestId("overlay-@changes").click();
    await expect(page.getByTestId("chip-added")).toHaveCount(0);
    expect(ids(await readSvg(page, await take(page, "svg"))).filter((r) => r.startsWith("change-"))).toEqual(["change-removed"]);
  });

  test("an older version from git, and main compared with it", async ({ page, server }) => {
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: server.root, encoding: "utf-8" }).trim();
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "first");
    const commit = git("rev-parse", "HEAD").slice(0, 7);
    await call(server, "PATCH", "/elements/web-application", { description: "Serves the pages." });
    await openAgain(page, KEY);
    await page.getByTestId("git-ref").selectOption("main");
    await page.getByTestId("git-compare").click();
    await expect(page.getByTestId("compare-title")).toContainText("Git: main");
    await expect(node(page, "web-application")).toHaveAttribute("data-change", "changed");
    const compared = await readSvg(page, await take(page, "svg"));
    expect(compared.about.slice(1)).toEqual([`Main model, compared with Git: main (${commit})`]);
    expect(ids(compared)).toContain("change-changed");
    await page.getByTestId("git-open").click();
    await expect(page.getByTestId("version-strip")).toContainText("read-only");
    await expect(node(page, "web-application")).not.toHaveAttribute("data-change", /.+/);
    const older = await readSvg(page, await take(page, "svg"));
    expect(older.about.slice(1)).toEqual([`Git: main (${commit})`]);
    expect(older.boxes["web-application"]!.text).not.toContain("Serves the pages.");
  });

  test("a Hide filter, a filter on lines and a focus: what is left out has no row, and the heading says how much that is and by what", async ({ page }) => {
    await openDiagram(page, PAY);
    const whole = await readSvg(page, await take(page, "svg"));
    expect(whole.about).toHaveLength(1);
    await page.getByTestId("dock-tags").click();
    await page.getByTestId("overlay-Lifecycle").click();
    await page.getByTestId("chip-Live").click();
    await page.getByTestId("filter-hide").click();
    await expect(node(page, "payment-events")).toHaveCount(0);
    const some = await readSvg(page, await take(page, "svg"));
    expect(some.about.slice(1)).toEqual(["5 boxes hidden by a filter (Lifecycle = Live)"]);
    const left = await drawnBoxes(page);
    expect(left).toHaveLength(Object.keys(whole.boxes).length - 5);
    expect(Object.keys(some.boxes).sort()).toEqual(left);
    expect(some.key).toEqual(await keyOnScreen(page));
    for (const gone of ["kind-softwareSystem", "symbol-queue", "symbol-cache", "line-async-message", "mark-sens-restricted", "mark-notes"]) {
      expect(ids(whole)).toContain(gone);
      expect(ids(some)).not.toContain(gone);
    }

    await page.getByTestId("clear-filters").click();
    await expect(node(page, "payment-events")).toBeVisible();
    await page.getByTestId("line-filter").selectOption("plain");
    await expect(page.getByTestId("line-filter-notice")).toContainText("1 line hidden");
    await page.getByTestId("chip-Planned").click();
    await page.getByTestId("filter-focus").click();
    await expect(node(page, "payment-events")).toHaveClass(/dimmed/);
    const plain = await readSvg(page, await take(page, "svg"));
    expect(plain.key!.rows.find((r) => r.id === "out-of-focus")?.label).toBe("Faded: not in focus");
    expect(plain.key).toEqual(await keyOnScreen(page));
    for (const other of [whole, some]) expect(ids(other)).not.toContain("out-of-focus");
    expect(plain.about.slice(1)).toEqual(["1 line hidden by the line filter: only lines without a condition are shown", "Focus on Lifecycle = Planned: the other boxes are faded"]);
    const conditional = "payment-orchestrator--fraud-check-client";
    expect(Object.keys(whole.lines).filter((l) => !(l in plain.lines))).toEqual([conditional]);
    expect(whole.labels).toContain(conditional);
    expect(plain.labels).not.toContain(conditional);
    expect(ids(whole)).toContain("mark-condition");
    expect(ids(plain)).not.toContain("mark-condition");
  });

  test("a flow at a step: its name, its variant and the step, and the rows of the flow", async ({ page, server }) => {
    await openDiagram(page, "flow-make-a-payment");
    const start = await readSvg(page, await take(page, "svg"));
    expect(start.title).toBe("Flow diagram: Make a payment");
    expect(start.about).toEqual([`Downloaded on ${DAY}`, 'Variant "A" of "Make a payment"']);
    for (let i = 0; i < 4; i++) await page.getByTestId("step-next").click();
    const { steps } = (await api(server, "/diagrams/flow-make-a-payment")).flow;
    const svg = await readSvg(page, await take(page, "svg"));
    expect(svg.about).toEqual([`Downloaded on ${DAY}`, `Variant "A" of "Make a payment" · Step 4 of ${steps.length}`]);
    expect(svg.key).toEqual(await keyOnScreen(page));
    expect(ids(svg).filter((r) => r.startsWith("flow-") && !ids(start).includes(r))).toEqual(["flow-current", "flow-past", "flow-faded"]);
    // The step shown stands out as on the screen.
    const now = steps[3].relationshipId;
    expect(Object.keys(svg.lines).filter((l) => svg.lines[l]!.stroke === "rgb(94, 225, 245)")).toEqual([now]);
    expect(start.lines[now]!.stroke).not.toBe("rgb(94, 225, 245)");
  });

  test("a code diagram, also with only the files on a line to another element", async ({ page }) => {
    await openDiagram(page, "code-payments-controller");
    const all = await readSvg(page, await take(page, "svg"));
    expect([all.title, ...all.about]).toEqual(["Code diagram of Payments Controller", `C4 level 4, code · Downloaded on ${DAY}`]);
    expect(ids(all)).toEqual(expect.arrayContaining(["kind-file", "outside", "line-import"]));
    expect(all.key).toEqual(await keyOnScreen(page));
    await page.getByTestId("code-only-linked").check();
    await expect(page.getByTestId("hidden-files-notice")).toBeVisible();
    const linked = await readSvg(page, await take(page, "svg"));
    expect(linked.about.slice(1)).toEqual(["2 files not on a line to another element are hidden"]);
    expect(Object.keys(all.boxes).length - Object.keys(linked.boxes).length).toBe(2);
    expect(ids(linked)).not.toContain("line-import");
    expect(linked.key).toEqual(await keyOnScreen(page));
  });
});

test.describe("lines and names", () => {
  test("a line far outside the boxes is whole, and the heads diamond, open diamond, circle and bar are there in the colour of their line", async ({ page, server }) => {
    await openDiagram(page, PAY);
    const lines = {
      diamond: "mobile-app--payments-controller",
      "diamond-open": "payments-controller--session-cache",
      circle: "payments-controller--payment-orchestrator",
      bar: "payment-orchestrator--mainframe-banking-system",
    };
    for (const [arrowHead, id] of Object.entries(lines)) await call(server, "PUT", `/styles/${id}`, { arrowHead });
    // Corners dragged far to the left and up, and a curve far below.
    const [far, curve] = [lines.diamond, "event-publisher--payment-events"];
    await call(server, "PUT", `/diagrams/${PAY}/layout`, { edges: { [far]: { points: [{ x: -900, y: -700 }, { x: 2600, y: -700 }] }, [curve]: { routing: "curved", control: { x: 300, y: 2500 } } } }); // prettier-ignore
    await openAgain(page, PAY);
    const svg = await readSvg(page, await take(page, "svg"));
    const boxes = Object.values(svg.boxes);
    expect(svg.lines[far]!.x).toBeLessThan(Math.min(...boxes.map((b) => b.x)) - 500);
    expect(svg.lines[far]!.y).toBeLessThan(Math.min(...boxes.map((b) => b.y)) - 500);
    expect(svg.lines[curve]!.y + svg.lines[curve]!.h).toBeGreaterThan(Math.max(...boxes.map((b) => b.y + b.h)) + 300);
    for (const [id, line] of Object.entries(svg.lines)) expect(inside(svg, line), id).toBe(true);
    expect(svg.titleArea!.y + svg.titleArea!.h).toBeLessThan(svg.lines[far]!.y);
    expect(svg.lines[curve]!.y + svg.lines[curve]!.h).toBeLessThan(svg.keyArea!.y);

    // Every end that a line names is in the file, with a colour written out: outside dp there is no other.
    for (const [id, line] of Object.entries(svg.lines)) {
      expect(line.ends, id).toHaveLength(1);
      expect(svg.heads[line.ends[0]!], id).toEqual(expect.arrayContaining([line.stroke]));
    }
    expect(new Set(Object.values(lines).map((id) => svg.lines[id]!.ends[0]))).toHaveProperty("size", 4);
    expect(svg.lines[lines.diamond]!.stroke).toBe("rgb(96, 165, 250)");
    expect(ids(svg).filter((r) => r.startsWith("head-"))).toEqual(["head-diamond", "head-diamond-open", "head-circle", "head-bar"]);

    // And they are painted: beside the last bit of the line, where the line itself does not reach, a picture without them has only its background.
    const beside = Object.values(lines).map((id): Area => {
      const { tip, before } = svg.lines[id]!;
      const [x, y] = [(tip.x + before.x) / 2, (tip.y + before.y) / 2];
      return tip.x === before.x ? { x: x + 3, y: y - 5, w: 2, h: 10 } : { x: x - 5, y: y + 3, w: 10, h: 2 };
    });
    const png = await readPng(page, await take(page, "png"), beside);
    for (const colours of png.colours) expect(colours).toBeGreaterThan(3);
  });

  test("names with <, &, quotes, a control character and half an emoji: the SVG is whole XML and the PNG is drawn", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const odd = `<b>A & B</b> "C" 'D' ]]> &amp; \u0001\u001f\ud83d \u{1F680}`;
    const shown = `<b>A & B</b> "C" 'D' ]]> &amp; \u{1F680}`;
    // By hand, as another program would write them: into the title, a box, a line and the key.
    const files = ["workspace.json", "designperspectives.json"].map((f) => path.join(server.root, "architecture", f));
    const [ws, sidecar] = files.map((f) => JSON.parse(fs.readFileSync(f, "utf-8"))) as [any, any];
    const system = ws.model.softwareSystems.find((x: any) => x.id === "internet-banking-system");
    const box = system.containers.find((x: any) => x.id === "web-application");
    system.name = `Bank ${odd}`;
    Object.assign(box, { name: `Web ${odd}`, description: odd, technology: odd });
    box.relationships.find((x: any) => x.id === LINE).description = `Line ${odd}`;
    sidecar.tagGroups.find((g: any) => g.name === "Tier").values[2].name = `Tier ${odd}`;
    box.properties["dp.tag.Tier"] = `Tier ${odd}`;
    [ws, sidecar].forEach((v, i) => fs.writeFileSync(files[i]!, JSON.stringify(v, null, 2)));
    await openAgain(page, KEY);
    await expect(node(page, "web-application")).toContainText("Web <b>A & B</b>");
    await page.getByTestId("dock-tags").click();
    await page.getByTestId("overlay-Tier").click();
    const svg = await readSvg(page, await take(page, "svg"));
    // Every character that a file can hold is there, and nothing in the names became a part of the picture.
    const oneSpace = (t: string) => t.replace(/ +/g, " ");
    expect(oneSpace(svg.title!)).toBe(`Container diagram of Bank ${shown}`);
    expect(oneSpace(svg.name)).toBe(oneSpace(svg.title!));
    expect(oneSpace(svg.boxes["web-application"]!.text)).toContain(`Web ${shown}${shown}Container · ${shown}`);
    expect(svg.texts.map(oneSpace)).toContain(`Line ${shown}`);
    expect(svg.key!.rows.map((r) => oneSpace(r.label))).toContain(`Tier: Tier ${shown}`);
    const png = await readPng(page, await take(page, "png"), [svg.titleArea!, svg.boxes["web-application"]!, svg.keyArea!]);
    expect([png.w, png.h]).toEqual([svg.w * 2, svg.h * 2]);
    for (const colours of png.colours) expect(colours).toBeGreaterThan(20);
  });
});

/** What is where on the screen: the lines with their looks, the boxes, the labels, and the part of the diagram that is in view. */
const onScreen = (page: Page) =>
  page.evaluate(() => {
    const of = <T>(selector: string, what: (e: HTMLElement) => T) => [...document.querySelectorAll<HTMLElement>(selector)].map(what);
    const attributes =
      (...names: string[]) =>
      (e: HTMLElement) =>
        names.map((n) => e.getAttribute(n));
    return {
      view: of(".react-flow__viewport", (e) => e.style.transform),
      lines: of("path.react-flow__edge-path", attributes("id", "d", "class", "style", "marker-start", "marker-end")),
      boxes: of(".react-flow__node", attributes("data-id", "class", "style")),
      labels: of(".edge-label", attributes("data-testid", "class", "style")),
      insides: of(".c4-content", (e) => e.innerHTML),
      marks: of(".drill-mark, .comment-pin, .edge-grip, .react-flow__resize-control, .quick-bar", (e) => [e.className, e.textContent]),
    };
  });
/** Every place that a line or a box is given from now on. */
async function watchPlaces(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const seen = ((window as any).__places = new Set<string>());
    const placeOf = (e: Element) =>
      e.matches("path.react-flow__edge-path") ? `${e.id} ${e.getAttribute("d")}` : e.matches(".react-flow__node") ? `${e.getAttribute("data-id")} ${(e as HTMLElement).style.transform}` : null;
    const add = (e: Element) => {
      for (const x of [e, ...e.querySelectorAll("*")]) {
        const place = placeOf(x);
        if (place) seen.add(place);
      }
    };
    const viewport = document.querySelector(".react-flow__viewport")!;
    add(viewport);
    const start = seen.size;
    (window as any).__started = start;
    new MutationObserver((all) => all.forEach((m) => (m.type === "attributes" ? add(m.target as Element) : m.addedNodes.forEach((n) => n instanceof Element && add(n))))).observe(viewport, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["d", "style"],
    });
  });
  return () => page.evaluate(() => [...((window as any).__places as Set<string>)].slice((window as any).__started));
}

test.describe("the PNG and the screen", () => {
  test("a PNG is drawn whole, with two pixels for each unit of the SVG", async ({ page }) => {
    await openDiagram(page, KEY);
    const svg = await readSvg(page, await take(page, "svg"));
    const file = await take(page, "png");
    expect(path.basename(file)).toBe(`${KEY}.png`);
    const parts = [svg.titleArea!, svg.keyArea!, ...Object.values(svg.boxes)];
    const png = await readPng(page, file, [...parts, { x: 0, y: 0, w: svg.w, h: 30 }]);
    expect([png.w, png.h]).toEqual([svg.w * 2, svg.h * 2]);
    expect(png.corners).toEqual(Array(4).fill("#121417ff"));
    const edge = png.colours.pop();
    expect(edge).toBe(1);
    for (const colours of png.colours) expect(colours).toBeGreaterThan(20);
  });

  test("taking a picture moves nothing on the screen, keeps the selection and sends nothing, also when it fails", async ({ page }) => {
    await openDiagram(page, KEY);
    await node(page, "api-application").click();
    await expect(page.getByTestId("qb-rename")).toBeVisible();
    const withBox = await onScreen(page);
    const styles = () => page.evaluate(() => [...document.querySelectorAll(".react-flow__viewport *")].map((e) => e.getAttribute("style")));
    const styled = await styles();
    const placesSince = await watchPlaces(page);
    const sent: string[] = [];
    page.on("request", (r) => ofTypeface(r) || sent.push(`${r.method()} ${r.url().slice(0, 100)}`));
    await take(page, "svg");
    await expect.poll(() => onScreen(page)).toEqual(withBox);
    expect(await styles()).toEqual(styled);
    await take(page, "png");
    await expect.poll(() => onScreen(page)).toEqual(withBox);
    expect(sent).toEqual([]);

    await page.getByTestId(`edge-${LINE}`).click({ force: true });
    await expect(page.locator(".edge-grip").first()).toBeAttached();
    const withLine = await onScreen(page);
    expect(withLine).not.toEqual(withBox);
    sent.length = 0;
    await take(page, "png");
    await expect.poll(() => onScreen(page)).toEqual(withLine);
    // The browser stops in the middle of the capture.
    await page.evaluate(() => {
      const real = XMLSerializer.prototype.serializeToString;
      XMLSerializer.prototype.serializeToString = () => {
        XMLSerializer.prototype.serializeToString = real;
        throw new Error("Out of memory");
      };
    });
    await page.getByTestId("export").click();
    await page.getByTestId("export-svg").click();
    await expect(page.getByTestId("error")).toContainText("The picture could not be made: Out of memory");
    await expect.poll(() => onScreen(page)).toEqual(withLine);
    await take(page, "svg");
    await expect.poll(() => onScreen(page)).toEqual(withLine);
    expect(sent).toEqual([]);
    // Not even for the moment of the capture.
    expect(await placesSince()).toEqual([]);
  });

  test("when the browser cannot draw a PNG, dp points to the SVG; when it can only draw a smaller one, dp says that it is less sharp", async ({ page }) => {
    await openDiagram(page, PAY);
    const svg = await readSvg(page, await take(page, "svg"));
    /** A browser that gives no file for a canvas wider than this. */
    const widest = (px: number) =>
      page.evaluate((px) => {
        const w = window as any;
        const real = (w.__toBlob ??= HTMLCanvasElement.prototype.toBlob);
        HTMLCanvasElement.prototype.toBlob = function (this: HTMLCanvasElement, done: BlobCallback, ...how: any[]) {
          if (this.width > px) done(null);
          else real.call(this, done, ...how);
        };
      }, px);
    const saved: string[] = [];
    page.on("download", (d) => saved.push(d.suggestedFilename()));
    await widest(0);
    await page.getByTestId("export").click();
    await page.getByTestId("export-png").click();
    await expect(page.getByTestId("error")).toContainText("This browser could not draw the diagram as a PNG: it is too large. Download it as SVG instead.");
    expect(saved).toEqual([]);

    await widest(svg.w * 1.6);
    const png = await readPng(page, await take(page, "png"), [svg.titleArea!, svg.keyArea!], 1.5);
    await expect(page.getByTestId("toast-report")).toContainText("less sharp. An SVG is sharp at any size.");
    expect([png.w, png.h]).toEqual([Math.floor(svg.w * 1.5), Math.floor(svg.h * 1.5)]);
    for (const colours of png.colours) expect(colours).toBeGreaterThan(20);

    // An image that does not load ends in the same advice.
    await page.evaluate(() => (HTMLImageElement.prototype.decode = () => Promise.reject(new Error("The source image cannot be decoded."))));
    await page.getByTestId("error").getByRole("button").click();
    await expect(page.getByTestId("error")).toHaveCount(0);
    await page.getByTestId("export").click();
    await page.getByTestId("export-png").click();
    await expect(page.getByTestId("error")).toContainText("Download it as SVG instead.");
    await take(page, "svg");
    expect(saved).toEqual([`${PAY}.png`, `${PAY}.svg`]);
  });

  test("two pictures asked for at once both come, and a diagram with no box gives none and says so", async ({ page }) => {
    await openDiagram(page, PAY);
    const saved: string[] = [];
    page.on("download", (d) => saved.push(d.suggestedFilename()));
    await page.getByTestId("export").click();
    await page.getByTestId("export-png").evaluate((png: HTMLElement) => {
      const svg = document.querySelector<HTMLElement>('[data-testid="export-svg"]')!;
      png.click();
      svg.click();
    });
    await expect.poll(() => saved).toEqual([`${PAY}.png`, `${PAY}.svg`]);
    await openDiagram(page, "containers-atm");
    await page.getByTestId("export").click();
    await page.getByTestId("export-svg").click();
    // No file came: that stays until it is dismissed.
    await expect(page.getByTestId("toast-report")).toHaveText(/There is nothing to download: the diagram shows no boxes\./);
    expect(saved).toHaveLength(2);
  });
});

test("a picture that waited for the one before it is not made of another diagram or version, and dp says so", async ({ page, server }) => {
  const { id } = await call(server, "POST", "/drafts", { title: "Fewer parts" });
  await openDiagram(page, PAY);
  const saved: string[] = [];
  page.on("download", (d) => saved.push(d.suggestedFilename()));
  await page.evaluate(() => {
    const real = HTMLCanvasElement.prototype.toBlob;
    const held = ((window as any).__held = [] as (() => void)[]);
    HTMLCanvasElement.prototype.toBlob = function (this: HTMLCanvasElement, ...how: any) {
      held.push(() => real.apply(this, how));
    };
  });
  const held = () => page.evaluate(() => (window as any).__held.length as number);
  const go = {
    diagram: async () => {
      await openDiagram(page, KEY);
      await expect(node(page, "web-application")).toBeVisible();
    },
    version: async () => {
      await page.getByTestId(`draft-${id}`).click();
      await expect(page.getByTestId("draft-banner")).toBeVisible();
    },
  };
  for (const [i, away] of [go.diagram, go.version].entries()) {
    await page.getByTestId("export").click();
    // The PNG is drawn and not yet written when the other one is asked for.
    await page.getByTestId("export-png").evaluate((png: HTMLElement) => {
      const svg = document.querySelector<HTMLElement>('[data-testid="export-svg"]')!;
      png.click();
      svg.click();
    });
    await expect.poll(held).toBe(i + 1);
    await away();
    await page.evaluate((i) => (window as any).__held[i](), i);
    await expect(page.getByTestId("toast-report")).toHaveText(/No picture was made: another diagram or version was opened before it was ready\. Download it again\./);
    await expect.poll(() => saved).toEqual([`${PAY}.png`, `${KEY}.png`].slice(0, i + 1));
    await expect(page.locator("[data-picture]")).toHaveCount(0);
    // The next download is another matter: what is said of this one goes, also on the canvas of another diagram.
    const next = page.waitForEvent("download");
    await page.getByTestId("export").click();
    await page.getByTestId("export-svg").click();
    await next;
    await expect(page.getByTestId("toast-report")).toHaveCount(0);
    saved.pop();
  }
});

test.describe('a role with a "Cannot see" list', () => {
  test.use({ users: { list: PEOPLE } });

  test("no row and no word of the picture comes from a part it cannot see; the heading says that it shows visible parts only", async ({ browser, server }) => {
    await tagHidden(server);
    await makePartner(server);
    const line = `payments-controller--${HIDDEN.id}`;
    expect((await callAs(server, "architect", "PUT", `/styles/${line}`, { body: { arrowHead: "circle" } })).status).toBe(200);
    const pictureOf = async (name: string) => {
      const { context, page } = await openAs(browser, server, name);
      await openDiagram(page, PAY);
      const file = await take(page, "svg");
      const svg = await readSvg(page, file);
      expect(svg.key).toEqual(await keyOnScreen(page));
      await context.close();
      return { svg, text: fs.readFileSync(file, "utf-8") };
    };
    const [all, some] = await Promise.all([pictureOf("architect"), pictureOf("pat")]);
    const words = new RegExp(`${HIDDEN.name}|${HIDDEN.id}|Internal`);
    // What only the hidden part and its line have on this diagram.
    const own = ["symbol-cache", "line-db-connection", "head-circle", "mark-sens-restricted"];
    expect(ids(all.svg)).toEqual(expect.arrayContaining(own));
    expect(all.text).toMatch(words);
    expect(all.svg.about).toHaveLength(1);
    expect(ids(some.svg).filter((r) => own.includes(r))).toEqual([]);
    expect(some.text).not.toMatch(words);
    expect(some.svg.boxes).not.toHaveProperty(HIDDEN.id);
    expect(some.svg.about.slice(1)).toEqual(["Visible parts only"]);
    expect(ids(some.svg)).toContain("mark-hidden-links");
    expect(ids(all.svg)).not.toContain("mark-hidden-links");
  });
});
