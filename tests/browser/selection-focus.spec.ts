/** Selecting one box (Wave 38a): what it is joined to stays and the rest fades, its lines keep the colour of their kind and say in or out by word, lights run along them for as long as it is selected, and there is no focus where it would say two things at once; the switch in the Key, also in an export. */

import fs from "node:fs";
import { mergeTests, type Page } from "@playwright/test";
import { clickEmptyCanvas, expect, node, openDiagram, test as served } from "./fixtures.js";
import { openSite, test as exported, watch } from "./exportSite.js";
import { take } from "./pictureHelpers.js";

const test = mergeTests(served, exported);

const KEY = "containers-internet-banking-system";
const API = "api-application";
/** The lines of the API Application on the container diagram of the demo, by the way they point. */
const IN = ["derived:single-page-application->api-application", "derived:mobile-app->api-application"];
const OUT = [
  "api-application--monitoring-platform",
  ...["analytics-platform", "statement-store", "database", "session-cache", "mainframe-banking-system", "e-mail-system"].map((to) => `derived:api-application->${to}`),
];
const OTHER = "web-application--single-page-application";
const NEAR = [API, "single-page-application", "mobile-app", "monitoring-platform", "analytics-platform", "statement-store", "database", "session-cache", "mainframe-banking-system", "e-mail-system"];

const boxes = (page: Page, cls: "near" | "faded") =>
  page.locator(`.react-flow__node .c4-node.${cls}`).evaluateAll((all) => all.map((n) => n.getAttribute("data-testid")!.slice("node-".length)).sort());
const opacityOf = (page: Page, id: string) => node(page, id).evaluate((e) => getComputedStyle(e).opacity);
const path = (page: Page, id: string) => page.locator(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`);
const strokeOf = (page: Page, id: string) => path(page, id).evaluate((e) => getComputedStyle(e).stroke);
const label = (page: Page, id: string) => page.getByTestId(`edge-${id}`);
const focusMarks = (page: Page) => page.locator(".c4-node.faded, .c4-node.near, .edge-label[data-focus], .edge-glow");

/** The focus is there: asked of one box that is not joined to the API Application. */
const isOn = (page: Page) => expect(node(page, "web-application")).toHaveClass(/faded/);
const isOff = (page: Page) => expect(focusMarks(page)).toHaveCount(0);

test("a selected box keeps its neighbours and fades the rest, its lines keep their colours and say in or out by word, and Escape or a press on empty canvas ends it", async ({ page }) => {
  await openDiagram(page, KEY);
  const colours = () => Promise.all([...IN, ...OUT, OTHER].map((id) => strokeOf(page, id)));
  const heads = () => Promise.all([...IN, ...OUT].map((id) => path(page, id).evaluate((e) => [e.getAttribute("marker-start"), e.getAttribute("marker-end")])));
  const before = { colours: await colours(), heads: await heads() };
  await node(page, API).click();
  await isOn(page);
  expect(await boxes(page, "near")).toEqual([...NEAR].sort());
  const all = await page.locator(".react-flow__node .c4-node").count();
  expect((await boxes(page, "faded")).length).toBe(all - NEAR.length);
  await expect.poll(() => opacityOf(page, "web-application")).toBe("0.3");
  await expect.poll(() => opacityOf(page, "database")).toBe("1");

  for (const [ids, way, word] of [
    [IN, "in", "In: "],
    [OUT, "out", "Out: "],
  ] as const)
    for (const id of ids) {
      await expect(label(page, id)).toHaveAttribute("data-focus", way);
      await expect(label(page, id)).toHaveAttribute("title", new RegExp(`^${word}`));
      await expect(page.locator(`.react-flow__edge[data-id="${id}"]`)).toHaveAttribute("aria-label", new RegExp(`^${word}Line from .+ to .+: .+`));
    }
  await expect(label(page, OTHER)).toHaveAttribute("data-focus", "faded");
  await expect.poll(() => label(page, OTHER).evaluate((e) => getComputedStyle(e).opacity)).toBe("0.3");
  await expect.poll(() => path(page, OTHER).evaluate((e) => getComputedStyle(e).opacity)).toBe("0.3");
  // The colour of a line says what kind it is, and that stays: of the lines, of the faded one and of the arrowheads. Its lines are stronger.
  expect(new Set(before.colours).size).toBeGreaterThan(2);
  expect(await colours()).toEqual(before.colours);
  expect(await heads()).toEqual(before.heads);
  for (const id of [...IN, ...OUT]) expect(await path(page, id).evaluate((e) => parseFloat(getComputedStyle(e).strokeWidth))).toBeGreaterThanOrEqual(2);
  // A light runs along its lines and along no other.
  await expect(page.locator(".edge-glow")).toHaveCount(IN.length + OUT.length);

  await page.keyboard.press("Escape");
  await isOff(page);
  await expect.poll(() => opacityOf(page, "web-application")).toBe("1");
  expect(await colours()).toEqual(before.colours);
  await node(page, API).click();
  await isOn(page);
  await clickEmptyCanvas(page);
  await isOff(page);

  // A box with no line has no focus, and neither have several boxes.
  await node(page, "statement-job").click();
  await expect(node(page, "statement-job")).toHaveClass(/selected/);
  await isOff(page);
  await node(page, API).click();
  await isOn(page);
  await node(page, "database").click({ modifiers: ["Shift"] });
  await expect(page.locator(".c4-node.selected")).toHaveCount(2);
  await isOff(page);
});

/** The lights on the lines, asked of the browser: how long a round takes, how far they go in one and how far apart they are, which way, and whether they still run. */
const lights = (page: Page) =>
  page.locator(".edge-glow").evaluateAll((all) =>
    all.map((e) => {
      const [run] = e.getAnimations();
      const s = getComputedStyle(e);
      const frames = (run!.effect as KeyframeEffect).getKeyframes();
      return {
        line: e.getAttribute("d")!,
        long: (e as SVGPathElement).getTotalLength(),
        running: run!.playState,
        rounds: run!.effect!.getComputedTiming().iterations,
        ms: run!.effect!.getComputedTiming().duration,
        back: s.animationDirection === "reverse",
        apart: s.strokeDasharray.split(",").reduce((sum, part) => sum + parseFloat(part), 0),
        // In a round the pattern moves by exactly its own length: the end of one looks like the start of the next.
        moves: [Math.min(...frames.map((f) => parseFloat(String(f.strokeDashoffset)))), Math.max(...frames.map((f) => parseFloat(String(f.strokeDashoffset))))],
      };
    }),
  );

test("the lights run for as long as the box is selected: evenly, at one pace on a short and a long line, each the way its line points", async ({ page, server }) => {
  const turned = IN[0]!;
  const styled = await fetch(`${server.url}api/styles/${encodeURIComponent(turned)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ arrow: "start" }) });
  expect(styled.ok, await styled.text()).toBe(true);
  await page.reload();
  await openDiagram(page, KEY);
  await page.clock.install();
  await node(page, API).click();
  await expect(page.locator(".edge-glow")).toHaveCount(IN.length + OUT.length);
  // Long after they once went out.
  await page.clock.runFor(10 * 60_000);
  await isOn(page);
  const all = await lights(page);
  expect(all).toHaveLength(IN.length + OUT.length);
  expect(Math.max(...all.map((l) => l.long))).toBeGreaterThan(4 * Math.min(...all.map((l) => l.long)));
  for (const l of all) expect(l).toMatchObject({ running: "running", rounds: Infinity, ms: all[0]!.ms, apart: all[0]!.apart, moves: [-l.apart, 0] });
  // Every line of the box has them, and only one goes against the way its line is drawn: that points at where it begins.
  const drawn = await Promise.all([...IN, ...OUT].map((id) => path(page, id).evaluate((e) => [e.getAttribute("d"), !e.getAttribute("marker-end") && !!e.getAttribute("marker-start")] as const)));
  expect(all.map((l) => [l.line, l.back]).sort()).toEqual(drawn.map((d) => [...d]).sort());
  expect(all.filter((l) => l.back)).toHaveLength(1);

  // The place of the lights is under the lines, the boxes and the labels, and they never take a click.
  expect(await page.locator(".edge-lights").evaluate((e) => [getComputedStyle(e).pointerEvents, Number(getComputedStyle(e).zIndex) < 0])).toEqual(["none", true]);
  await page.keyboard.press("Escape");
  await expect(page.locator(".edge-glow")).toHaveCount(0);
});

test("a downloaded picture has no light, and they run on after it", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, API).click();
  await expect(page.locator(".edge-glow")).toHaveCount(IN.length + OUT.length);
  const text = fs.readFileSync(await take(page, "svg"), "utf-8");
  expect(text).toContain("API Application");
  expect(text).not.toMatch(/stroke-dashoffset: ?-|edge-(glow|lights)|will-change: ?opacity/);
  expect((text.match(/<path/g) ?? []).length).toBeGreaterThan(20);
  await expect(page.locator(".edge-glow")).toHaveCount(IN.length + OUT.length);
});

test("with reduced motion no light runs, and the fading is there all the same", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openDiagram(page, KEY);
  await node(page, API).click();
  await isOn(page);
  expect(await opacityOf(page, "web-application")).toBe("0.3");
  // Whatever is there for the lights is not drawn and does not move.
  expect(await page.locator(".edge-glow").evaluateAll((all) => all.filter((e) => getComputedStyle(e).animationName !== "none" || e.getClientRects().length > 0).length)).toBe(0);
});

test("the focus waits while the box is dragged or renamed, and comes back", async ({ page }) => {
  await openDiagram(page, KEY);
  await node(page, API).click();
  await isOn(page);
  const at = (await node(page, API).boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + 15);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 60, at.y + 55, { steps: 6 });
  await isOff(page);
  await page.mouse.up();
  await isOn(page);

  await page.keyboard.press("F2");
  const name = node(page, API).getByRole("textbox", { name: "Name" });
  await expect(name).toBeFocused();
  await isOff(page);
  await name.press("Escape");
  await isOn(page);
});

test.describe("in a draft with the Changes overlay", () => {
  test.use({ sampleDraft: true });

  test("an unchanged neighbour stands at full strength, and what is not joined fades", async ({ page }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("draft-tell-customers-when-a-payment-is-held").click();
    await expect(node(page, "held-payment-notifier")).toHaveAttribute("data-change", "added");
    // Without a selection the unchanged box is drawn weaker than a changed one.
    await expect.poll(() => opacityOf(page, "database")).not.toBe("1");
    await node(page, API).click();
    await expect(node(page, "database")).toHaveClass(/near/);
    await expect.poll(() => opacityOf(page, "database")).toBe("1");
    await expect.poll(() => opacityOf(page, "web-application")).toBe("0.3");
  });
});

test("there is none during a step of a flow, with an overlay's Focus filter or in System Testing", async ({ page }) => {
  await openDiagram(page, "flow-sign-in");
  const inFlow = () => page.locator(".react-flow__node .c4-node").first();
  await inFlow().click();
  await expect(page.locator(".c4-node.near").first()).toBeAttached();
  await page.getByTestId("step-next").click();
  await inFlow().click();
  await expect(page.locator(".c4-node.selected")).toHaveCount(1);
  await isOff(page);

  await openDiagram(page, KEY);
  await node(page, API).click();
  await isOn(page);
  await page.getByTestId("dock-tags").click();
  await page.getByTestId("overlay-Tier").click();
  await page.getByTestId("chip-Tier 1").click();
  await page.getByTestId("filter-focus").click();
  await expect(page.locator(".c4-node.dimmed").first()).toBeAttached();
  await isOff(page);

  await page.reload();
  await openDiagram(page, KEY);
  await node(page, API).click();
  await isOn(page);
  await page.getByTestId("testing-toggle").click();
  await node(page, API).click();
  await expect(node(page, API)).toHaveClass(/selected/);
  await isOff(page);
});

test("by keyboard alone: Enter selects, Escape ends it, and the switch in the Key turns it off for this browser", async ({ page }) => {
  await openDiagram(page, KEY);
  const box = page.locator(`.react-flow__node[data-id="${API}"]`);
  await box.focus();
  await page.keyboard.press("Enter");
  await isOn(page);
  await page.keyboard.press("Escape");
  await isOff(page);
  await page.getByTestId("key-toggle").focus();
  await page.keyboard.press("Enter");
  const focusSwitch = page.getByRole("checkbox", { name: "Focus on the selected box" });
  await expect(focusSwitch).toBeChecked();
  await focusSwitch.focus();
  await page.keyboard.press(" ");
  await expect(focusSwitch).not.toBeChecked();
  await page.keyboard.press("Escape");
  await box.focus();
  await page.keyboard.press("Enter");
  await expect(node(page, API)).toHaveClass(/selected/);
  await isOff(page);

  await page.reload();
  await openDiagram(page, KEY);
  await node(page, API).click();
  await expect(node(page, API)).toHaveClass(/selected/);
  await isOff(page);
  await page.getByTestId("key-toggle").click();
  await expect(focusSwitch).not.toBeChecked();
  await focusSwitch.check();
  await isOn(page);
});

test("an export has the focus and its switch too, and asks nothing of a server", async ({ page: live, site }) => {
  // A page of its own, so that nothing of the served app is in what is recorded.
  const page = await live.context().newPage();
  const seen = watch(page);
  await openSite(page, site, `#/d/${KEY}`);
  await node(page, API).click();
  await isOn(page);
  await expect(label(page, IN[0]!)).toHaveAttribute("data-focus", "in");
  await expect(label(page, OUT[0]!)).toHaveAttribute("data-focus", "out");
  await page.getByTestId("key-toggle").click();
  await page.getByTestId("focus-switch").uncheck();
  await isOff(page);
  expect([seen.bad, seen.errors]).toEqual([[], []]);
});
