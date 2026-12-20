/** Conditions on lines (the panel fields, the chip, the Show lines filter) and variant flows (the menu groups, tabs, Compare with, Make a variant), in main, in a draft, read-only and signed in without edit. */

import type { Page } from "@playwright/test";
import { api, callAs, expect, openDiagram, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";

const COND_DIAGRAM = "components-payments-service";
const COND_REL = "payment-orchestrator--fraud-check-client";
const COND_TITLE = "instant-low-value = off; always on for payments of £30 or more";

const patch = (s: Server, p: string, body: object, draft?: string) =>
  fetch(`${s.url}api${p}`, { method: "PATCH", headers: { "Content-Type": "application/json", ...(draft ? { "X-DP-Model": `draft:${draft}` } : {}) }, body: JSON.stringify(body) });
const stateOf = async (s: Server) => api(s, "/state");
const relOf = async (s: Server, id: string) => (await stateOf(s)).relationships.find((r: { id: string }) => r.id === id);

/** Edges of a diagram: the one with the demo's condition and one that has none and stands for a single relationship of its own. */
async function edgesOf(s: Server, key: string) {
  const d = await api(s, `/diagrams/${key}`);
  const ids = new Set((d.nodes as { id: string }[]).map((n) => n.id));
  const edges = (d.edges as { id: string; source: string; target: string; relationshipIds: string[]; conditions?: { chips: string[] } }[]).filter((e) => ids.has(e.source) && ids.has(e.target));
  const plain = edges.filter((e) => !(e.conditions?.chips.length ?? 0));
  return { edges, plain, with: edges.filter((e) => e.conditions?.chips.length) };
}

async function selectEdge(page: Page, id: string) {
  await page.getByTestId(`edge-${id}`).click({ force: true });
  await expect(page.getByTestId("edge-panel")).toBeVisible();
}

test.describe("conditions on lines", () => {
  test("the chip on the line carries the condition, its title the full words", async ({ page, server }) => {
    await openDiagram(page, COND_DIAGRAM);
    const chip = page.getByTestId(`cond-chip-${COND_REL}`);
    await expect(chip).toHaveText("instant-low-value = off");
    await expect(chip).toHaveAttribute("title", COND_TITLE);
    await expect(chip).toHaveAttribute("aria-label", `Condition: ${COND_TITLE}`);
    await selectEdge(page, COND_REL);
    await expect(page.getByTestId("cond-flag")).toHaveValue("instant-low-value");
    await expect(page.getByTestId("cond-value")).toHaveValue("off");
    await expect(page.getByTestId("cond-text")).toHaveValue("always on for payments of £30 or more");
    expect((await relOf(server, COND_REL)).condition).toEqual({ flag: "instant-low-value", value: "off", text: "always on for payments of £30 or more" });
  });

  test("set Flag, Value and Text on a line; a value without a flag waits with a hint; Remove condition", async ({ page, server }) => {
    await openDiagram(page, COND_DIAGRAM);
    const { plain } = await edgesOf(server, COND_DIAGRAM);
    const target = plain.find((e) => e.relationshipIds.length === 1)!;
    const relId = target.relationshipIds[0]!;
    await selectEdge(page, target.id);
    const sec = page.getByTestId("sec-rel-condition");
    await sec.getByRole("button", { name: /Condition/ }).click();
    await expect(page.getByTestId("cond-remove")).toHaveCount(0);

    // A value with no flag: the server's words are shown and nothing is saved.
    await page.getByTestId("cond-value").fill("on");
    await page.getByTestId("cond-value").blur();
    await expect(page.getByTestId("cond-hint")).toContainText("A value needs a flag.");
    expect((await relOf(server, relId)).condition ?? null).toBeNull();

    await page.getByTestId("cond-flag").fill("beta-checkout");
    await page.getByTestId("cond-flag").blur();
    await waitUntil(async () => (await relOf(server, relId)).condition?.flag === "beta-checkout");
    await page.getByTestId("cond-value").fill("on");
    await page.getByTestId("cond-value").blur();
    await page.getByTestId("cond-text").fill("ten percent of users");
    await page.getByTestId("cond-text").blur();
    await waitUntil(async () => (await relOf(server, relId)).condition?.text === "ten percent of users");
    expect((await relOf(server, relId)).condition).toEqual({ flag: "beta-checkout", value: "on", text: "ten percent of users" });
    const chip = page.getByTestId(`cond-chip-${target.id}`);
    await expect(chip).toHaveText("beta-checkout = on");
    await expect(chip).toHaveAttribute("title", "beta-checkout = on; ten percent of users");

    await page.getByTestId("cond-remove").click();
    await waitUntil(async () => !(await relOf(server, relId)).condition);
    await expect(page.getByTestId(`cond-chip-${target.id}`)).toHaveCount(0);
    await expect(page.getByTestId("cond-remove")).toHaveCount(0);
  });

  test("text alone is a condition and shows as the chip; an over-long chip is cut with an ellipsis", async ({ page, server }) => {
    const { plain } = await edgesOf(server, COND_DIAGRAM);
    const target = plain.find((e) => e.relationshipIds.length === 1)!;
    const relId = target.relationshipIds[0]!;
    const long = "only when the customer has agreed to the new terms of use";
    expect((await patch(server, `/relationships/${relId}`, { condition: { text: long } })).status).toBe(200);
    await openDiagram(page, COND_DIAGRAM);
    const chip = page.getByTestId(`cond-chip-${target.id}`);
    const text = (await chip.textContent())!;
    expect(text.endsWith("…")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(28);
    await expect(chip).toHaveAttribute("title", long);
  });

  test("Show lines: each choice hides the right lines, the notice counts them, Show all resets", async ({ page, server }) => {
    await openDiagram(page, COND_DIAGRAM);
    const { edges, plain, with: withCond } = await edgesOf(server, COND_DIAGRAM);
    expect(withCond.map((e) => e.id)).toEqual([COND_REL]);
    expect(plain.length).toBeGreaterThan(1);
    const filter = page.getByTestId("line-filter");
    await expect(filter).toHaveValue("all");
    await expect(filter.locator("option")).toHaveText(["All lines", "Lines without a condition", "Lines with a condition", 'Only flag "instant-low-value"']);
    await expect(page.getByTestId("line-filter-notice")).toHaveCount(0);

    await filter.selectOption("plain");
    await expect(page.getByTestId(`edge-${COND_REL}`)).toHaveCount(0);
    await expect(page.getByTestId(`edge-${plain[0]!.id}`)).toHaveCount(1);
    await expect(page.getByTestId("line-filter-notice")).toContainText("1 line hidden by the line filter");

    await filter.selectOption("with");
    await expect(page.getByTestId(`edge-${COND_REL}`)).toHaveCount(1);
    await expect(page.getByTestId(`edge-${plain[0]!.id}`)).toHaveCount(0);
    await expect(page.getByTestId("line-filter-notice")).toContainText(`${plain.length} lines hidden by the line filter`);

    await filter.selectOption("flag:instant-low-value");
    await expect(page.getByTestId(`edge-${COND_REL}`)).toHaveCount(1);
    await expect(page.getByTestId("line-filter-notice")).toContainText(`${edges.length - 1} lines hidden`);

    await page.getByTestId("line-filter-show-all").click();
    await expect(filter).toHaveValue("all");
    await expect(page.getByTestId("line-filter-notice")).toHaveCount(0);
    for (const e of edges) await expect(page.getByTestId(`edge-${e.id}`)).toHaveCount(1);
  });

  test("the filter does not survive a reload or a change of diagram; a diagram with no condition has no filter", async ({ page }) => {
    await openDiagram(page, COND_DIAGRAM);
    await page.getByTestId("line-filter").selectOption("with");
    await expect(page.getByTestId("line-filter-notice")).toBeVisible();
    // A change of diagram (the code diagram has the same line but no Show lines choice, so the filter must not linger there).
    await openDiagram(page, "code-fraud-check-client");
    await expect(page.getByTestId("line-filter-notice")).toHaveCount(0);
    await expect(page.getByTestId(`edge-${COND_REL}`)).toHaveCount(1);
    await openDiagram(page, COND_DIAGRAM);
    await expect(page.getByTestId("line-filter")).toHaveValue("all");
    await page.getByTestId("line-filter").selectOption("plain");
    await page.reload();
    await page.getByTestId("breadcrumb").waitFor();
    await expect(page.getByTestId("line-filter")).toHaveValue("all");
    await expect(page.getByTestId("line-filter-notice")).toHaveCount(0);
    // A diagram with no condition on any line has no choice to make.
    await openDiagram(page, "landscape");
    await expect(page.getByTestId("line-filter")).toHaveCount(0);
  });

  test("a condition on a line shows as the chip on the diagram a level up (a derived line)", async ({ page, server }) => {
    expect((await patch(server, "/relationships/security-component--database", { condition: { flag: "audit", value: "on" } })).status).toBe(200);
    await openDiagram(page, "containers-internet-banking-system");
    const chip = page.getByTestId("cond-chip-derived:api-application->database");
    await expect(chip).toHaveText("audit = on");
  });
});

test.describe("conditions: read-only and without edit", () => {
  test.describe("a read-only server", () => {
    test.use({ readOnly: true });
    test("no condition fields; the chip, the words and the filter work", async ({ page }) => {
      await openDiagram(page, COND_DIAGRAM);
      await selectEdge(page, COND_REL);
      await expect(page.getByTestId("cond-flag")).toHaveCount(0);
      await expect(page.getByTestId("sec-rel-condition")).toHaveCount(0);
      await expect(page.getByTestId("cond-readonly")).toContainText(COND_TITLE);
      await expect(page.getByTestId(`cond-chip-${COND_REL}`)).toBeVisible();
      await page.keyboard.press("Escape");
      await page.getByTestId("line-filter").selectOption("plain");
      await expect(page.getByTestId("line-filter-notice")).toContainText("1 line hidden");
    });
  });

  test.describe("a signed-in person without edit", () => {
    test.use({ users: { list: ROLE_USERS } });
    test("no condition fields; the server refuses the change", async ({ page, server }) => {
      await signIn(page, "viewer");
      await openDiagram(page, COND_DIAGRAM);
      await selectEdge(page, COND_REL);
      await expect(page.getByTestId("cond-flag")).toHaveCount(0);
      await expect(page.getByTestId("cond-readonly")).toContainText(COND_TITLE);
      await page.keyboard.press("Escape");
      await page.getByTestId("line-filter").selectOption("with");
      await expect(page.getByTestId("line-filter-notice")).toBeVisible();
      const r = await callAs(server, "viewer", "PATCH", `/relationships/${COND_REL}`, { body: { condition: null } });
      expect(r.status).toBe(403);
    });
  });
});

// ---- Variants ----

const A = "flow-make-a-payment";
const B = "flow-make-a-payment-variant-b";

async function stepOf(page: Page): Promise<string> {
  return page.getByTestId("step-counter").inputValue();
}

test.describe("variant flows", () => {
  test("the flows menu groups the two under the group's name", async ({ page }) => {
    await openDiagram(page, "landscape");
    await page.getByTestId("flows-menu").click();
    const group = page.getByTestId("flow-group-Make a payment");
    await expect(group).toBeVisible();
    await expect(group.getByTestId(`flow-${A}`)).toContainText("16 steps");
    await expect(group.getByTestId(`flow-${B}`)).toContainText("13 steps");
    await expect(group.getByTestId(`flow-${A}`).locator(".pill")).toHaveText("A");
    await expect(group.getByTestId(`flow-${B}`).locator(".pill")).toHaveText("B");
    await expect(group.getByTestId("flow-flow-sign-in")).toHaveCount(0);
    await expect(page.getByTestId("flow-list").getByTestId("flow-flow-sign-in")).toBeVisible();
  });

  test("a tab switch keeps the step, by click and by arrow keys; a step past the end is clamped", async ({ page }) => {
    await openDiagram(page, A);
    const tabs = page.getByTestId("variant-tabs");
    await expect(tabs).toBeVisible();
    await expect(page.getByTestId("variant-tab-A")).toHaveAttribute("aria-selected", "true");
    for (let i = 0; i < 3; i++) await page.getByTestId("step-next").click();
    expect(await stepOf(page)).toBe("2");
    await page.getByTestId("variant-tab-B").click();
    await expect(page.getByTestId("variant-tab-B")).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(/flow-make-a-payment-variant-b/);
    await expect(page.getByTestId("step-counter")).toHaveValue("2");
    await expect(page.getByTestId("step-counter").locator("option")).toHaveCount(13 + 2);
    // By keyboard: ArrowLeft on the tablist goes back to A (wraps), still step 3.
    await page.getByTestId("variant-tab-B").focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("variant-tab-A")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("variant-tab-A")).toBeFocused();
    await expect(page.getByTestId("step-counter")).toHaveValue("2");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("variant-tab-B")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("step-counter")).toHaveValue("2");

    // A step past B's length: from A at step 15 of 16, B has 13 steps; the step is clamped to its last.
    await page.getByTestId("variant-tab-A").click();
    await page.getByTestId("step-counter").selectOption("15");
    await page.getByTestId("variant-tab-B").click();
    await expect(page.getByTestId("variant-tab-B")).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => stepOf(page)).toMatch(/^(12|end)$/);
  });

  test("Compare with: A marks steps 8, 9 and 10; B compared with A counts what A has more", async ({ page }) => {
    await openDiagram(page, A);
    await page.getByTestId("variant-compare").selectOption("B");
    await expect(page.getByTestId("variant-diff")).toBeVisible();
    await expect(page.getByTestId("variant-other-count")).toContainText("Variant B has 0 steps this one does not");
    for (const n of [8, 9, 10]) await expect(page.getByTestId(`variant-only-${n}`)).toContainText("Only in this variant");
    await expect(page.locator('[data-testid^="variant-only-"]')).toHaveCount(3);
    await expect(page.getByTestId("step-counter").locator("option", { hasText: "Step 8 of 16 (only in this variant)" })).toHaveCount(1);
    await expect(page.getByTestId("step-counter").locator("option", { hasText: "Step 7 of 16" })).not.toContainText("only in this variant");
    // The link goes to the step.
    await page.getByTestId("variant-only-9").getByRole("button").click();
    await expect(page.getByTestId("step-counter")).toHaveValue("8");

    await page.getByTestId("variant-tab-B").click();
    await page.getByTestId("variant-compare").selectOption("A");
    await expect(page.getByTestId("variant-other-count")).toContainText("Variant A has 3 steps this one does not");
    await expect(page.locator('[data-testid^="variant-only-"]')).toHaveCount(0);
    await page.getByTestId("variant-compare").selectOption("");
    await expect(page.getByTestId("variant-diff")).toHaveCount(0);
  });

  test("the flow panel shows the label and group; renaming the group moves the tabs", async ({ page, server }) => {
    await openDiagram(page, A);
    await expect(page.getByTestId("flow-variant-label")).toHaveValue("A");
    await expect(page.getByTestId("flow-variant-group")).toHaveValue("Make a payment");
    await page.getByTestId("flow-variant-label").fill("A2");
    await page.getByTestId("flow-variant-label").blur();
    await waitUntil(async () => (await stateOf(server)).flows.find((f: { key: string }) => f.key === A).variant === "A2");
    await expect(page.getByTestId("variant-tab-A2")).toBeVisible();
  });

  test("Make a variant on a flow with no group: asks the group and the labels, opens the copy, one Undo removes it", async ({ page, server }) => {
    await openDiagram(page, "flow-sign-in");
    const before = (await stateOf(server)).flows.length;
    await page
      .getByTestId("sec-flow-variant")
      .getByRole("button", { name: /Variant/ })
      .click();
    await page.getByTestId("make-variant").click();
    const dialog = page.getByTestId("variant-dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("variant-create")).toBeDisabled();
    await expect(page.getByTestId("variant-group-name")).toHaveValue(/Sign/i);
    await expect(page.getByTestId("variant-source-label")).toHaveValue("A");
    await page.getByTestId("variant-group-name").fill("Sign in paths");
    await page.getByTestId("variant-source-label").fill("Old");
    await page.getByTestId("variant-new-label").fill("New");
    await page.getByTestId("variant-create").click();
    await expect(dialog).toHaveCount(0);
    const flows = (await stateOf(server)).flows as { key: string; variant?: string; variantOf?: string; steps: unknown[] }[];
    expect(flows).toHaveLength(before + 1);
    const copy = flows.find((f) => f.variant === "New")!;
    const orig = flows.find((f) => f.key === "flow-sign-in")!;
    expect(orig).toMatchObject({ variant: "Old", variantOf: "Sign in paths" });
    expect(copy.variantOf).toBe("Sign in paths");
    expect(copy.steps).toHaveLength(orig.steps.length);
    // The copy is open.
    await expect(page).toHaveURL(new RegExp(copy.key));
    await expect(page.getByTestId("variant-tab-New")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("variant-tab-Old")).toBeVisible();

    // One Undo removes the copy and both labels.
    await page.getByTestId("undo").click();
    await waitUntil(async () => (await stateOf(server)).flows.length === before);
    const after = (await stateOf(server)).flows.find((f: { key: string }) => f.key === "flow-sign-in");
    expect(after.variant).toBeUndefined();
    expect(after.variantOf).toBeUndefined();
  });

  test("a duplicate label is refused with the server's message and the dialog stays", async ({ page }) => {
    await openDiagram(page, A);
    await page.getByTestId("make-variant").click();
    await expect(page.getByTestId("variant-group-name")).toHaveCount(0);
    await page.getByTestId("variant-new-label").fill("b");
    await page.getByTestId("variant-create").click();
    await expect(page.getByTestId("error")).toContainText(/already|label/i);
    await expect(page.getByTestId("variant-dialog")).toBeVisible();
  });

  test("in a draft the same works, and main is untouched", async ({ page, server }) => {
    const r = await fetch(`${server.url}api/drafts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Variants" }) });
    const id = (await r.json()).id as string;
    await openDiagram(page, A);
    await page.getByTestId(`draft-${id}`).click();
    await expect(page.getByTestId("draft-banner")).toBeVisible();
    await page.getByTestId("make-variant").click();
    await page.getByTestId("variant-new-label").fill("C");
    await page.getByTestId("variant-create").click();
    await expect(page.getByTestId("variant-dialog")).toHaveCount(0);
    await expect(page.getByTestId("variant-tab-C")).toHaveAttribute("aria-selected", "true");
    const inDraft = await fetch(`${server.url}api/state`, { headers: { "X-DP-Model": `draft:${id}` } }).then((x) => x.json());
    expect(inDraft.flows.filter((f: { variantOf?: string }) => f.variantOf === "Make a payment")).toHaveLength(3);
    expect((await stateOf(server)).flows.filter((f: { variantOf?: string }) => f.variantOf === "Make a payment")).toHaveLength(2);
  });
});

test.describe("variants: read-only and without edit", () => {
  test.describe("a read-only server", () => {
    test.use({ readOnly: true });
    test("no Make a variant and no variant fields; the tabs and Compare with work", async ({ page }) => {
      await openDiagram(page, A);
      await expect(page.getByTestId("make-variant")).toHaveCount(0);
      await expect(page.getByTestId("flow-variant-label")).toHaveCount(0);
      await expect(page.getByTestId("flow-variant-group")).toHaveCount(0);
      await expect(page.getByTestId("flow-variant-readonly")).toContainText("Variant A of Make a payment");
      await page.getByTestId("variant-compare").selectOption("B");
      await expect(page.getByTestId("variant-only-8")).toBeVisible();
      await page.getByTestId("variant-tab-B").click();
      await expect(page.getByTestId("variant-tab-B")).toHaveAttribute("aria-selected", "true");
    });
  });

  test.describe("a signed-in person without edit", () => {
    test.use({ users: { list: ROLE_USERS } });
    test("no variant controls; the tabs work; the server refuses Make a variant", async ({ page, server }) => {
      await signIn(page, "viewer");
      await openDiagram(page, A);
      await expect(page.getByTestId("make-variant")).toHaveCount(0);
      await expect(page.getByTestId("flow-variant-label")).toHaveCount(0);
      await page.getByTestId("variant-tab-B").click();
      await expect(page.getByTestId("variant-tab-B")).toHaveAttribute("aria-selected", "true");
      const r = await callAs(server, "viewer", "POST", `/flows/${A}/variants`, { body: { label: "Z" } });
      expect(r.status).toBe(403);
    });
  });
});

test.describe("review fixes", () => {
  test("a half-typed variant label stays with its flow, not the next one", async ({ page, server }) => {
    const openSection = () =>
      page
        .getByTestId("sec-flow-variant")
        .getByRole("button", { name: /Variant/ })
        .click();
    await openDiagram(page, "flow-sign-in");
    await openSection();
    await page.getByTestId("flow-variant-label").fill("B");
    await page.getByTestId("flow-variant-label").blur();
    await expect(page.getByTestId("make-variant")).toBeDisabled();
    await openDiagram(page, "flow-view-account-balances");
    await openSection();
    await expect(page.getByTestId("flow-variant-label")).toHaveValue("");
    await expect(page.getByTestId("flow-variant-group")).toHaveValue("");
    await page.getByTestId("flow-variant-group").fill("Balances");
    await page.getByTestId("flow-variant-group").blur();
    const flows = (await stateOf(server)).flows as { key: string; variant?: string; variantOf?: string }[];
    expect(flows.find((f) => f.key === "flow-view-account-balances")?.variant).toBeUndefined();
  });

  test("two condition fields saved one right after the other both keep their parts", async ({ page, server }) => {
    await openDiagram(page, COND_DIAGRAM);
    const { plain } = await edgesOf(server, COND_DIAGRAM);
    const target = plain.find((e) => e.relationshipIds.length === 1)!;
    const relId = target.relationshipIds[0]!;
    await selectEdge(page, target.id);
    await page
      .getByTestId("sec-rel-condition")
      .getByRole("button", { name: /Condition/ })
      .click();
    await page.getByTestId("cond-flag").fill("fast-lane");
    await page.keyboard.press("Tab");
    await page.getByTestId("cond-value").fill("on");
    await page.keyboard.press("Tab");
    await page.getByTestId("cond-text").fill("some words");
    await page.keyboard.press("Tab");
    await waitUntil(async () => (await relOf(server, relId)).condition?.text === "some words");
    expect((await relOf(server, relId)).condition).toEqual({ flag: "fast-lane", value: "on", text: "some words" });
    await expect(page.getByTestId("error")).toHaveCount(0);
  });

  test("a value typed before its flag waits, with a hint, and is saved once the flag is there", async ({ page, server }) => {
    await openDiagram(page, COND_DIAGRAM);
    const { plain } = await edgesOf(server, COND_DIAGRAM);
    const target = plain.find((e) => e.relationshipIds.length === 1)!;
    const relId = target.relationshipIds[0]!;
    await selectEdge(page, target.id);
    await page
      .getByTestId("sec-rel-condition")
      .getByRole("button", { name: /Condition/ })
      .click();
    await page.getByTestId("cond-value").fill("on");
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("cond-hint")).toContainText("A value needs a flag.");
    expect((await relOf(server, relId)).condition ?? null).toBeNull();
    await page.getByTestId("cond-flag").fill("late-flag");
    await page.keyboard.press("Tab");
    await waitUntil(async () => (await relOf(server, relId)).condition?.value === "on");
    expect((await relOf(server, relId)).condition).toMatchObject({ flag: "late-flag", value: "on" });
    await expect(page.getByTestId("cond-hint")).toHaveCount(0);
  });
});
