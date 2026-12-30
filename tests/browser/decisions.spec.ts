/** Decision records in the browser (REC-04): the page, a conditional decision, and the element panel. */

import fs from "node:fs";
import path from "node:path";
import { api, expect, node, openDiagram, openPart, openTab, savePart, test } from "./fixtures.js";

const KEY = "containers-internet-banking-system";

test.describe("decisions", () => {
  test("record a conditional decision, watch its conditions, and find it from the element", async ({ page, server }) => {
    await openDiagram(page, KEY);
    await page.getByTestId("open-decisions").click();
    await expect(page.getByTestId("decisions-page")).toBeVisible();
    // The demo's decisions are listed, newest number first.
    await expect(page.getByTestId("decision-0003")).toContainText("nightly batch");

    await page.getByTestId("decision-new").click();
    await page.getByTestId("decision-new-title").fill("Keep the session cache single-region");
    await page.getByTestId("decision-new-kind-conditional").check();
    await page.getByTestId("decision-new-create").click();
    // It opens as a document, and its empty parts invite: the first one has the focus.
    await expect(page.getByTestId("decision-add-context")).toBeFocused();

    await openPart(page, "context");
    // A pasted key is flagged before it reaches git.
    await page.getByTestId("decision-context").fill("Customers sign in from one country. api_key=sk_live_abcdefghijklmnop");
    await expect(page.getByTestId("decision-secret-warning")).toBeVisible();
    await page.getByTestId("decision-context").fill("Customers sign in from one country.");
    await expect(page.getByTestId("decision-secret-warning")).toHaveCount(0);
    await savePart(page);
    await openPart(page, "decision");
    await page.getByTestId("decision-decision").fill("One Redis cache in one region.");
    await savePart(page);
    // What it is about is saved when the field is left.
    await openPart(page, "about");
    await page.getByTestId("decision-affects-add").selectOption("session-cache");
    await openPart(page, "alternatives");
    await expect(page.getByTestId("decision-about-session-cache")).toBeVisible();
    await page.getByTestId("decision-alt-0-name").fill("Multi-region cache");
    await page.getByTestId("decision-alt-0-why").fill("Cross-region replication costs more than it saves.");
    await page.getByTestId("decision-alt-0-if").fill("we opened in a second country\nlatency complaints passed 1%");
    await savePart(page);
    await openPart(page, "triggers");
    await page.getByTestId("decision-copy-conditions").click();
    await expect(page.getByTestId("decision-trigger-1-text")).toHaveValue("latency complaints passed 1%");
    await savePart(page);

    const record = page.getByTestId("decision-record");
    await expect(record).toContainText("What we would choose instead, and when");
    await expect(record).toContainText("we opened in a second country");
    const state = await api(server, "/state");
    const made = state.decisions.find((d: any) => d.title === "Keep the session cache single-region");
    expect(made).toMatchObject({ kind: "conditional", status: "proposed", affects: ["session-cache"], triggers: { open: 2, met: 0 } });
    const file = fs.readdirSync(path.join(server.root, "architecture", "decisions")).find((f) => f.startsWith(made.id));
    expect(fs.readFileSync(path.join(server.root, "architecture", "decisions", file!), "utf-8")).toContain("- [ ] we opened in a second country (→ Multi-region cache)");

    // Accept it, then mark a trigger as met: the decision now asks for a look.
    await page.getByTestId("decision-accept").click();
    await expect(record).toContainText("Accepted");
    // The box follows the saved record (it is ticked once the save is back).
    await page.getByTestId("decision-trigger-0").click();
    await expect(page.getByTestId("decision-trigger-0")).toBeChecked();
    await expect(record).toContainText("1 trigger met");
    // Two need a look: this one (a trigger is met) and the demo's proposed decision (it waits for an answer).
    await expect(page.getByTestId("open-decisions")).toContainText("2");

    // "About" jumps to the element; its panel lists the decision and opens it again.
    await page.getByTestId("decision-about-session-cache").click();
    await expect(page.getByTestId("decisions-page")).toHaveCount(0);
    await expect(node(page, "session-cache")).toBeVisible();
    await openTab(page, "appears-in");
    await page.getByTestId(`panel-decision-${made.id}`).click();
    await expect(page.getByTestId("decision-record")).toContainText("Keep the session cache single-region");

    // Back closes the page and returns to the diagram.
    await page.getByTestId("decisions-close").click();
    await expect(page.getByTestId("decisions-page")).toHaveCount(0);
  });

  test("a decision edited in a draft shows in the draft's changes, not on main", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const r = await fetch(`${server.url}api/drafts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Plan" }) });
    const { id } = await r.json();
    await fetch(`${server.url}api/decisions/0004`, { method: "PUT", headers: { "Content-Type": "application/json", "X-DP-Model": `draft:${id}` }, body: JSON.stringify({ status: "accepted" }) });
    await page.goto(`${server.url}#/d/${KEY}?m=draft%3A${id}&c=base&p=decisions/0004`);
    await expect(page.getByTestId("decision-record")).toContainText("Accepted");
    await expect(page.getByTestId("decisions-page")).toContainText("Draft: Plan");
    await page.getByTestId("decisions-close").click();
    await expect(page.getByTestId("change-0004")).toContainText("status");
    await page.getByTestId("change-0004").click();
    await expect(page.getByTestId("decision-record")).toContainText("Choose a fraud scoring provider");
    expect((await api(server, "/decisions/0004")).status).toBe("proposed");
  });

  test("the home page counts decisions like the top-bar badge, and its header counts every listed item", async ({ page, server }) => {
    await page.goto(`${server.url}#/home`);
    const box = page.getByTestId("home-attention");
    await expect(box).toBeVisible();
    const lines = await box.locator('li[data-kind="decision"]').count();
    const items = await box.locator("li.attn-item").count();
    expect(lines).toBeGreaterThan(0);
    const header = (await page.getByTestId("home-summary").textContent()) ?? "";
    expect(header).toContain(`${items} ${items === 1 ? "thing needs" : "things need"} a look`);
    await page.goto(server.url);
    await openDiagram(page, KEY);
    await expect(page.getByTestId("open-decisions")).toContainText(String(lines));
  });

  test("links, Markdown, the topic filter, and a wrong assumption", async ({ page, server }) => {
    const json = (method: string, p: string, body: unknown) => fetch(`${server.url}api${p}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const item = await (await json("POST", "/checklist", { text: "Traffic stays under 100 requests a second", kind: "assumption" })).json();
    const r = await json("PUT", "/decisions/0003", {
      context: "Why we chose it:\n\n- first reason\n- second reason",
      compliance: "Checked by hand each quarter.",
      assumptions: [item.id],
      links: [
        { title: "Design doc", kind: "web", target: "https://example.com/design", note: "the proposal" },
        { title: "The pipeline", kind: "code", target: "demo/sample_code/pipeline/dag.py", lines: { from: 1, to: 3 }, note: "" },
        { title: "Spec", kind: "local", target: "~/specs/design.pdf", note: "private copy" },
        { title: "~/specs/other.pdf", kind: "local", target: "~/specs/other.pdf", note: "" },
        { title: "https://example.com/plain", kind: "web", target: "https://example.com/plain", note: "" },
        { title: "demo/sample_code/pipeline/dag.py", kind: "code", target: "demo/sample_code/pipeline/dag.py", lines: { from: 1, to: 3 }, note: "" },
      ],
    });
    expect(r.status).toBeLessThan(300);

    await page.goto(`${server.url}#/d/${KEY}?p=decisions/0003`);
    const record = page.getByTestId("decision-record");
    await expect(record.locator("li", { hasText: "first reason" })).toBeVisible();
    await expect(record).toContainText("Checked by hand each quarter.");
    const web = page.getByTestId("decision-link-0");
    await expect(web).toHaveAttribute("target", "_blank");
    await expect(web).toHaveAttribute("rel", /noopener/);
    await expect(page.getByTestId("decision-link-copy-2")).toBeVisible();
    // Where a link leads stands once: beside a title of its own, else in the title's place.
    const line = async (i: number) => (await page.getByTestId("decision-links").locator("li").nth(i).innerText()).replace(/\s+/g, " ").trim();
    expect(await line(0)).toBe("Design doc https://example.com/design — the proposal");
    expect(await line(1)).toBe("The pipeline demo/sample_code/pipeline/dag.py:1-3");
    expect(await line(2)).toBe("Spec ~/specs/design.pdf Copy path — private copy");
    expect(await line(3)).toBe("~/specs/other.pdf Copy path");
    expect(await line(4)).toBe("https://example.com/plain");
    expect(await line(5)).toBe("demo/sample_code/pipeline/dag.py:1-3");
    await expect(page.getByTestId("decision-assumption-" + item.id)).toContainText("Traffic stays under");
    await page.getByTestId("decision-link-1").click();
    await expect(page.getByRole("dialog", { name: "demo/sample_code/pipeline/dag.py" })).toBeVisible();
    await expect(page.getByTestId("code-version-label")).toContainText("read-only");
    await page.reload();

    // The topic filter narrows the list.
    await page.goto(`${server.url}#/d/${KEY}?p=decisions`);
    await expect(page.getByTestId("decision-0002")).toBeVisible();
    await page.getByTestId("filter-tag").selectOption("data");
    await expect(page.getByTestId("decision-0003")).toBeVisible();
    await expect(page.getByTestId("decision-0002")).toHaveCount(0);
    await page.getByTestId("filter-tag").selectOption("");
    await page.getByTestId("filter-about").selectOption("payment-events");
    await expect(page.getByTestId("decision-0002")).toBeVisible();
    await expect(page.getByTestId("decision-0003")).toHaveCount(0);

    // Marking the assumption wrong puts the decision under "Needs a look".
    await openDiagram(page, KEY);
    await page.keyboard.press("l");
    await page.getByTestId(`checklist-wrong-btn-${item.id}`).click();
    await expect(page.getByTestId(`checklist-wrong-${item.id}`)).toBeVisible();
    await expect(page.getByTestId(`checklist-cited-${item.id}`)).toContainText("0003");
    await page.getByTestId("open-decisions").click();
    await page.getByTestId("filter-attention").click();
    await expect(page.getByTestId("decision-0003")).toBeVisible();
    await page.getByTestId("decision-0003").click();
    await expect(page.getByTestId("decision-record")).toContainText("Marked wrong");
  });
});

test("Escape closes the Decisions page, but not from a field or a form; a changed editor asks first", async ({ page }) => {
  await openDiagram(page, KEY);
  const button = page.getByTestId("open-decisions");
  const view = page.getByTestId("decisions-page");
  // The list, then an open decision: one Escape each, and the focus is on the toolbar button.
  await button.press("Enter");
  await expect(view).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(view).toHaveCount(0);
  await expect(button).toBeFocused();
  await button.press("Enter");
  await page.getByTestId("decision-0002").press("Enter");
  await expect(page.getByTestId("decision-record")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(view).toHaveCount(0);
  await expect(button).toBeFocused();

  // A field and the New decision form keep the page.
  await button.press("Enter");
  await page.getByTestId("decisions-search").press("Escape");
  await expect(view).toBeVisible();
  await page.getByTestId("decision-new").click();
  await page.getByTestId("decision-new-title").fill("Half typed");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("decision-new-title")).toHaveValue("Half typed");

  // A record picked in the list takes the place of the form, once the typed title is discarded.
  await page.getByTestId("decision-0002").click();
  await expect(page.getByTestId("dialog")).toContainText("The new decision is not made yet.");
  await page.getByTestId("dialog-confirm").click();
  await expect(page.getByTestId("decision-new-form")).toHaveCount(0);
  await expect(page.getByTestId("decision-record")).toBeVisible();

  // A part with nothing changed closes, and the focus is on the button that opened it.
  await page.getByTestId("decision-change-context").press("Enter");
  await page.getByTestId("decision-context").press("Escape");
  await expect(page.getByTestId("decision-editor")).toHaveCount(0);
  await expect(page.getByTestId("decision-change-context")).toBeFocused();

  // A field of one line takes the old text back without a question, as a cell of the Model page does, also with a tag half typed.
  const title = await page.getByTestId("decision-record").getByRole("heading", { level: 2 }).innerText();
  await page.getByTestId("decision-change-title").press("Enter");
  await page.getByTestId("decision-title").fill("Changed title");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("decision-change-title")).toBeFocused();
  await expect(page.getByTestId("decision-record").getByRole("heading", { level: 2 })).toHaveText(title);
  await openPart(page, "tags");
  await page.getByTestId("decision-tags-input").fill("Ali");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("decision-editor")).toHaveCount(0);
  await expect(page.getByTestId("decision-record")).not.toContainText("Ali");
  await expect(view).toBeVisible();

  // A half-typed assumption is asked about.
  await openPart(page, "assumptions");
  await page.getByTestId("decision-assumption-new").fill("One region is enough");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
  await page.getByTestId("dialog-cancel").click();
  await expect(page.getByTestId("decision-assumption-new")).toHaveValue("One region is enough");
  await page.getByTestId("decision-assumption-new").fill("");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("decision-editor")).toHaveCount(0);

  // A text with a change asks; Cancel keeps it, Discard goes back to the document, not out of the page.
  await openPart(page, "context");
  await page.getByTestId("decision-context").fill("Changed context");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
  await page.getByTestId("dialog-cancel").click();
  await expect(page.getByTestId("decision-context")).toHaveValue("Changed context");
  await page.getByTestId("decision-context").press("Escape");
  await page.getByTestId("dialog-confirm").click();
  await expect(page.getByTestId("decision-editor")).toHaveCount(0);
  await expect(page.getByTestId("decision-record")).toBeVisible();
});
