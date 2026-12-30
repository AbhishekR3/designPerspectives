/** The way from the report of an export to a text that may be a secret (Wave 38b, PRO-18): to the very field, row or paragraph, with the focus in it, and back to the choices and ticks as they were. */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { exportAssetsDir } from "../../src/core/project.js";
import { confirmDialog, expect, openDiagram, openPart, sizeTo, test as base, type Server } from "./fixtures.js";

const test = base.extend<{ built: void }>({
  localAdmin: true,
  sampleNotes: true,
  sampleRecords: true,
  built: [
    // eslint-disable-next-line no-empty-pattern -- Playwright wants the first argument taken apart
    async ({}, use, testInfo) => {
      testInfo.skip(exportAssetsDir() === null, "The export UI is not built (static-export/)");
      await use();
    },
    { auto: true },
  ],
});
test.slow();

/** A made-up key, another one for each number. In two pieces: whole, a push of this file would be refused. */
const key = (n: number): string => "sk_live_" + `000${n}aB3dE5fG7hJ2`;

const dialogOf = (page: Page): Locator => page.getByRole("dialog", { name: "Export the project as a page" });
const report = (page: Page): Locator => page.getByRole("heading", { name: "What you would pass on" });
const rows = (page: Page): Locator => page.getByTestId("export-secrets").getByRole("listitem");
const back = (page: Page): Locator => page.getByRole("button", { name: "Back to the export" });

async function openExport(page: Page): Promise<void> {
  await page.getByTestId("export").click();
  await page.getByTestId("export-page-open").click();
  await expect(dialogOf(page)).toBeVisible();
}
async function make(page: Page): Promise<void> {
  await page.getByTestId("export-make").click();
  await expect(report(page)).toBeVisible({ timeout: 45_000 });
}

// ---------------------------------------------------------------- planting

type Json = any; // the files as they are: a test writes what an edit in dp would refuse
const file = (server: Server, name: string): string => path.join(server.root, "architecture", name);
function change(server: Server, name: string, edit: (x: Json) => void): void {
  const x = JSON.parse(fs.readFileSync(file(server, name), "utf-8")) as Json;
  edit(x);
  fs.writeFileSync(file(server, name), JSON.stringify(x, null, 2) + "\n");
}
/** The element or relationship with this ID in a workspace. */
function objectIn(x: Json, id: string): Json {
  if (x === null || typeof x !== "object") return null;
  if (x.id === id && ("name" in x || "destinationId" in x)) return x;
  for (const v of Object.values(x)) {
    const found = objectIn(v, id);
    if (found) return found;
  }
  return null;
}
const model = (server: Server, id: string, edit: (x: Json, props: Json) => void): void =>
  change(server, "workspace.json", (w) => {
    const x = objectIn(w.model, id);
    edit(x, (x.properties ??= {}));
  });
/** Change what a `dp.*` property holds. */
const list = (props: Json, name: string, edit: (x: Json) => void): void => {
  const x = JSON.parse(props[name] ?? "[]") as Json;
  edit(x);
  props[name] = JSON.stringify(x);
};
const flow = (server: Server, id: string, edit: (x: Json) => void): void => change(server, "workspace.json", (w) => edit(w.views.dynamicViews.find((v: Json) => v.key === id)));

// ---------------------------------------------------------------- arriving

/** What has the outline and the focus: all of its text, typed or written. */
const shown = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const lit = document.querySelector<HTMLElement>("[data-lit]");
    const at = document.activeElement;
    if (!lit || !at || !(lit.contains(at) || at.contains(lit))) return null;
    return [lit, ...lit.querySelectorAll("*")].map((x) => ("value" in x ? String((x as HTMLInputElement).value) : "")).join("\n") + lit.textContent;
  });

/** Press the button of the row of `name`, and see that the text is on screen, with the focus on it. */
async function goTo(page: Page, name: RegExp, n: number): Promise<void> {
  const row = rows(page).filter({ has: page.locator("div").filter({ hasText: name }) });
  await expect(row, String(name)).toHaveCount(1);
  await row.getByRole("button", { name: /^Show it: / }).click();
  await expect(dialogOf(page)).toHaveCount(0);
  await expect.poll(() => shown(page), { message: String(name) }).toContain(key(n));
  await expect(page.locator("[data-lit]")).toBeInViewport();
  // Not the nearest thing that is there: then the notice names the file.
  await expect(page.getByTestId("toast-report")).toContainText("You came here from the export.");
  // In a field of several lines the very line is chosen, so that it is in sight.
  const line = await page.evaluate(() => {
    const at = document.activeElement;
    return at instanceof HTMLTextAreaElement && at.value.includes("\n") ? at.value.slice(at.selectionStart, at.selectionEnd) : null;
  });
  if (line !== null) expect([line.includes(key(n)), line.includes("\n")], String(name)).toEqual([true, false]);
}
/** To each, and back to the report, which is there at once. */
async function toEach(page: Page, all: readonly (readonly [RegExp, number])[]): Promise<void> {
  await openExport(page);
  await make(page);
  await expect(rows(page)).toHaveCount(all.length);
  for (const [name, n] of all) {
    await goTo(page, name, n);
    await back(page).click();
    await expect(report(page)).toBeVisible();
  }
}

test.describe("“Show it” leads to the very text", () => {
  test("of a box: its fields, the rows of its sections, also in one that is folded, and on another diagram", async ({ page, server }) => {
    model(server, "payments-service", (x, p) => {
      x.description = `Pays with ${key(1)}`;
      // Far down in a long note.
      p["dp.notes"] = [...Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of the notes, long enough to wrap in the narrow field that they are shown in.`), `Uses ${key(2)}`, "The end"].join("\n");
      p["dp.owner"] = `Team ${key(3)}`;
      p["dp.run.url"] = `http://localhost:4203/?token=${key(4)}`;
      list(p, "dp.links", (l) => l.push({ title: "Wiki", url: `https://example.org/${key(5)}` }));
      list(p, "dp.details", (l) => (l[0].rows[1][1] = key(6)));
      list(p, "dp.tradeoffs", (l) => (l[0].text = `Chose ${key(7)}`));
      list(p, "dp.usage", (l) => (l[0].users = `People with ${key(8)}`));
      list(p, "dp.sensitive", (l) => (l[0].item = `Card ${key(9)}`));
      list(p, "dp.characteristics", (l) => (l[1].note = `Needs ${key(10)}`));
      list(p, "dp.cost", (l) => (l[0].item = `Hosting ${key(11)}`));
    });
    model(server, "database", (_x, p) => list(p, "dp.data", (l) => (l[0].name = `customers ${key(12)}`)));
    model(server, "currency-converter", (_x, p) => list(p, "dp.code.key", (l) => (l[0].note = `Has ${key(13)}`)));
    model(server, "personal-banking-customer", (_x, p) => (p["dp.notes"] = `Knows ${key(14)}`));
    await page.reload();
    await openDiagram(page, "landscape");
    const of = (what: string, thing: string) => new RegExp(`^${what} of ${thing}`);
    const pay = "Payments Service";
    await toEach(page, [
      [of("Description", pay), 1],
      [of("Notes", pay), 2],
      [of("Owner", pay), 3],
      [of("Address", pay), 4],
      [of("Links", pay), 5],
      [of("Details", pay), 6],
      [of("Tradeoffs", pay), 7],
      [of("Usage", pay), 8],
      [of("Sensitive information", pay), 9],
      [of("Characteristics", pay), 10],
      [of("Costs", pay), 11],
      [of("Data", "Database"), 12],
      [of("Key code", "Currency Converter"), 13],
      [of("Notes", "Personal Banking Customer"), 14],
    ]);
  });

  test("of a line: its fields, and the stage of its connector", async ({ page, server }) => {
    const pays = "single-page-application--payments-controller";
    model(server, pays, (x, p) => {
      x.description = `Calls ${key(1)}`;
      p["dp.notes"] = `Sends ${key(2)}`;
      list(p, "dp.endpoints", (l) => (l[1].path = `/api/${key(3)}`));
      p["dp.example"] = JSON.stringify({ from: "acc-1029", token: key(4) }, null, 2);
      p["dp.format"] = `JSON with ${key(5)}`;
      list(p, "dp.contract", (l) => (l[0].pointer = `/paths/${key(6)}`));
    });
    model(server, "payment-orchestrator--fraud-check-client", (_x, p) => (p["dp.condition"] = JSON.stringify({ flag: "low", text: `on for ${key(7)}` })));
    model(server, "mainframe-banking-system--statement-store", (_x, p) => {
      list(p, "dp.stages", (l) => ((l[2].description = `Checks ${key(8)}`), (l[3].example = `Row ${key(9)}`)));
      list(p, "dp.sensitive", (l) => (l[0].item = `Numbers ${key(10)}`));
    });
    await page.reload();
    await openDiagram(page, "landscape");
    await openExport(page);
    await make(page);
    // Two stages in one field are one text: the way leads to the first of them.
    await expect(rows(page)).toHaveCount(9);
    for (const [name, n] of [
      [/^Description of Single-Page Application → Payments Controller/, 1],
      [/^Notes of/, 2],
      [/^API endpoints of/, 3],
      [/^Example data of/, 4],
      [/^Data format of/, 5],
      [/^Contract of/, 6],
      [/^Condition of/, 7],
      [/^Stages of/, 8],
      [/^Sensitive information of/, 10],
    ] as const) {
      await goTo(page, name, n);
      await back(page).click();
      await expect(report(page)).toBeVisible();
    }
  });

  test("of a flow and a diagram: a step that is folded, its example data, a variant, a sticky note, an attached file", async ({ page, server }) => {
    const pay = "flow-make-a-payment";
    flow(server, pay, (v) => {
      v.relationships[11].description = `Clears with ${key(1)}`;
      v.description = `A customer pays with ${key(2)}.`;
      const samples = JSON.parse(v.properties["dp.stepData"]) as Json;
      samples["15"].example = `key: pay_7c1e\n{"id": "${key(3)}"}`;
      v.properties["dp.stepData"] = JSON.stringify(samples);
      v.properties["dp.variantOf"] = `Payment ${key(4)}`;
    });
    change(server, "workspace.json", (w) => {
      const view = w.views.containerViews.find((v: Json) => v.key === "containers-internet-banking-system");
      list(view.properties, "dp.stickies", (l) => (l[0].text = `Ask about ${key(5)}`));
    });
    // The name of a stored file is the hash of what it holds.
    const text = `Restart it with ${key(6)}\n`;
    const hash = crypto.createHash("sha256").update(text).digest("hex");
    fs.writeFileSync(file(server, `attachments/${hash}.txt`), text);
    model(server, "payments-service", (_x, p) => list(p, "dp.attachments", (l) => l.push({ ...l[0], hash, name: "restart.md", size: text.length })));
    await page.reload();
    await openDiagram(page, "landscape");
    await openExport(page);
    await page.getByTestId("export-with-attachments").check();
    await make(page);
    // The runbook of the demo is one more.
    await expect(rows(page)).toHaveCount(7);
    for (const [name, n] of [
      [/^Step 12 of the flow “Make a payment”/, 1],
      [/^Description of the flow “Make a payment”/, 2],
      [/^Example data of the steps of the flow/, 3],
      [/^Name of the variants of the flow/, 4],
      [/^Sticky notes of the diagram/, 5],
    ] as const) {
      await goTo(page, name, n);
      await back(page).click();
      await expect(report(page)).toBeVisible();
    }
    // Of a file the name is on screen, and it opens from there.
    await rows(page).filter({ hasText: "The attached file restart.md" }).getByRole("button").click();
    await expect.poll(() => shown(page)).toContain("restart.md");
  });

  test("of a decision, a reference note, a reply, an item of the checklist and an acknowledgement", async ({ page, server }) => {
    const decision = file(server, "decisions/0004-choose-a-fraud-scoring-provider.md");
    fs.writeFileSync(decision, fs.readFileSync(decision, "utf-8").replace("Not tested on our payments yet.", `Its key is ${key(1)}`));
    fs.appendFileSync(file(server, "reference/cqrs.md"), `\n## My notes\nTry it with ${key(2)}\n`);
    change(server, "comments/c-0de0000001.json", (t) => (t.replies = [{ id: "m-0de0000001", author: "Ana", at: "2026-11-11T09:30:00.000Z", text: `Use ${key(3)}` }]));
    change(server, "checklist/k-0de0000001.json", (t) => (t.text = `Take ${key(4)} away`));
    model(server, "mainframe-banking-system", (_x, p) => list(p, "dp.acks", (l) => (l[0].reason = `Known: ${key(5)}`)));
    await page.reload();
    await openDiagram(page, "landscape");
    await openExport(page);
    await page.getByTestId("export-with-checklist").check();
    await make(page);
    await expect(rows(page)).toHaveCount(5);
    for (const [name, n] of [
      [/^The text of decision 0004/, 1],
      [/^The text of the reference note cqrs/, 2],
      [/^A reply to a comment on/, 3],
      [/^An item of the checklist/, 4],
      [/^Acknowledgements of Mainframe Banking System/, 5],
    ] as const) {
      await goTo(page, name, n);
      await back(page).click();
      await expect(report(page)).toBeVisible();
    }
  });

  test("of a part of a decision whose form is open: the very row in it, and the whole form once its rows were changed", async ({ page, server }) => {
    const decision = (name: string, edit: (text: string) => string) => {
      const at = file(server, `decisions/${name}.md`);
      fs.writeFileSync(at, edit(fs.readFileSync(at, "utf-8")));
    };
    decision("0003-build-statements-in-a-nightly-batch-not-a", (t) => t.replace("Product asks for intraday statements", `Product asks for ${key(2)}`));
    decision("0004-choose-a-fraud-scoring-provider", (t) => t.replace("Not tested on our payments yet.", `Its key is ${key(3)}`));
    decision("0006-mask-personal-data-before-it-leaves-the-bank-s-own", (t) => t.replace("sample_code/pipeline/mask_pii.py#L3-L7", `sample_code/${key(4)}.py`));
    await page.reload();
    await openDiagram(page, "landscape");
    await openExport(page);
    await make(page);
    // Not the title: its field closes when it is left.
    for (const [id, part, n, focused] of [
      ["0003", "triggers", 2, "decision-trigger-1-text"],
      ["0004", "alternatives", 3, "decision-alt-1-name"],
      ["0006", "links", 4, "decision-link-1-target"],
    ] as const) {
      await goTo(page, new RegExp(`^The text of decision ${id}`), n);
      await openPart(page, part);
      await back(page).click();
      await goTo(page, new RegExp(`^The text of decision ${id}`), n);
      await expect(page.getByTestId(focused)).toBeFocused();
      if (part !== "links") await back(page).click();
    }
    // The first link is taken out and not saved: the place of the second one says nothing now.
    await page.getByTestId("decision-link-row-0").getByRole("button", { name: "Remove this link" }).click();
    await back(page).click();
    await showButton(page, "decision 0006").click();
    await expect(page.locator('[data-lit][data-part="links"]')).toHaveCount(1);
    await expect(page.getByTestId("toast-report")).toContainText("It stands in architecture/decisions/0006-");
  });

  test("of a decision or a reference note whose place a form has taken: the form is left, and what is typed in it is asked about", async ({ page, server }) => {
    const decision = file(server, "decisions/0004-choose-a-fraud-scoring-provider.md");
    fs.writeFileSync(decision, fs.readFileSync(decision, "utf-8").replace("Not tested on our payments yet.", `Its key is ${key(1)}`));
    fs.appendFileSync(file(server, "reference/cqrs.md"), `\n## My notes\nTry it with ${key(2)}\n`);
    await page.reload();
    await openDiagram(page, "landscape");
    await openExport(page);
    await make(page);
    for (const [open, form, field, name, n] of [
      ["decision-new", "decision-new-form", "decision-new-title", /^The text of decision 0004/, 1],
      ["reference-edit", "reference-editor", "reference-field-summary", /^The text of the reference note cqrs/, 2],
      ["reference-new", "reference-editor", "reference-field-summary", /^The text of the reference note cqrs/, 2],
    ] as const) {
      await goTo(page, name, n);
      await page.getByTestId(open).click();
      await expect(page.getByTestId(form)).toBeVisible();
      await back(page).click();
      await goTo(page, name, n);
      await expect(page.getByTestId(form)).toHaveCount(0);

      // With a text in it: “Cancel” keeps the person in the report, and the form as it is.
      await page.getByTestId(open).click();
      await page.getByTestId(field).fill("Half written");
      await back(page).click();
      const row = rows(page).filter({ has: page.locator("div").filter({ hasText: name }) });
      await row.getByRole("button", { name: /^Show it: / }).click();
      await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
      await page.getByTestId("dialog-cancel").click();
      await expect(report(page)).toBeVisible();
      await expect(page.getByTestId(field)).toHaveValue("Half written");
      await row.getByRole("button", { name: /^Show it: / }).click();
      await confirmDialog(page);
      await expect.poll(() => shown(page)).toContain(key(n));
      await expect(page.getByTestId(form)).toHaveCount(0);
      await back(page).click();
    }
  });

  test("of the settings and the project: the dialog where it is changed", async ({ page, server }) => {
    change(server, "designperspectives.json", (c) => {
      c.lenses[2].name = `Ops ${key(1)}`;
      c.tagGroups[1].values[0].name = `New ${key(2)}`;
      c.tagGroups[3].description = `Where ${key(3)} runs`;
      c.characteristics[4].description = `Holds ${key(4)}`;
      c.cost = {
        currency: "USD",
        bands: [
          { name: `Low ${key(5)}`, max: 100, color: "#22c55e" },
          { name: "High", max: null, color: "#ef4444" },
        ],
      };
    });
    change(server, "workspace.json", (w) => (w.name = `Big Bank ${key(6)}`));
    await page.reload();
    await openDiagram(page, "landscape");
    await openExport(page);
    await make(page);
    await expect(rows(page)).toHaveCount(6);
    for (const [field, n] of [
      ["sidecar.lenses", 1],
      ["sidecar.tagGroups[1]", 2],
      ["sidecar.tagGroups[3]", 3],
      ["sidecar.characteristics[4]", 4],
      ["sidecar.cost", 5],
    ] as const) {
      await rows(page).filter({ hasText: field }).getByRole("button").click();
      await expect(dialogOf(page)).toHaveCount(0);
      await expect.poll(() => shown(page), { message: field }).toContain(key(n));
      await expect(page.locator("[data-lit]")).toBeInViewport();
      await back(page).click();
      await expect(report(page)).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(1);
    }
    await rows(page).filter({ hasText: "The name of the project" }).getByRole("button").click();
    await expect(page.getByTestId("dialog-input")).toHaveValue(`Big Bank ${key(6)}`);
    await expect(page.getByTestId("dialog-input")).toBeFocused();
    // The question for the name goes with the way back: nothing stands above the export, and the keys are the export's.
    await back(page).click();
    await expect(report(page)).toBeVisible();
    await expect(page.getByTestId("dialog-input")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("dialog-input")).toHaveValue(`Big Bank ${key(6)}`);
    // Another name that is typed there is asked about first, and stays with the answer "Cancel".
    await page.getByTestId("dialog-input").fill("Bigger Bank");
    await back(page).click();
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("dialog-input")).toHaveValue("Bigger Bank");
    await expect(page.getByTestId("dialog-input")).toBeFocused();
    // A second press while the question waits is no second way: nothing opens under it, and the report is there after it.
    await back(page).click({ clickCount: 2, delay: 5 });
    await expect(page.getByTestId("dialog")).toContainText("Discard your unsaved changes?");
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await confirmDialog(page);
    await expect(report(page)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    // The question for the name knows after another question too where the focus was before it.
    await rows(page).filter({ hasText: "The name of the project" }).getByRole("button").click();
    await page.getByTestId("dialog-input").fill("Bigger Bank");
    await back(page).click();
    await page.getByTestId("dialog-cancel").click();
    await expect(page.getByTestId("dialog-input")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  });
});

const PAY = "payments-service";
/** Three texts of one box. */
const plant = (server: Server): void =>
  model(server, PAY, (_x, p) => {
    p["dp.owner"] = `Team ${key(1)}`;
    p["dp.notes"] = `Uses ${key(2)}`;
    list(p, "dp.cost", (l) => (l[0].item = `Hosting ${key(3)}`));
  });
const row = (page: Page, name: string): Locator => rows(page).filter({ hasText: name });
const showButton = (page: Page, name: string): Locator => row(page, name).getByRole("button", { name: /^Show it: / });
const tick = (page: Page, name: string): Locator => row(page, name).getByRole("checkbox");
const making = (page: Page): string[] => {
  const asked: string[] = [];
  page.on("request", (r) => r.method() === "POST" && r.url().endsWith("/api/export") && asked.push(r.postData()!));
  return asked;
};

test.describe("coming back to the export", () => {
  test("the report, the choices and the ticks are there again at once; after a change the page is made again, and only the tick of a text that is another one now is gone", async ({
    page,
    server,
  }) => {
    plant(server);
    await page.reload();
    await openDiagram(page, "landscape");
    const asked = making(page);
    await openExport(page);
    await page.getByTestId("export-without-links").check();
    await page.getByTestId("export-date").fill("2026-12-17");
    await make(page);
    await tick(page, "Owner").check();
    await tick(page, "Costs").check();
    await showButton(page, "Costs").click();
    await expect.poll(() => shown(page)).toContain(key(3));
    await expect(page.getByTestId("toast-report")).toContainText("You came here from the export.");
    // It is about this moment: nothing to read later in the bell.
    await page.getByTestId("notifications").click();
    await expect(page.getByTestId("notifications-panel")).not.toContainText("came here from the export");
    await page.keyboard.press("Escape");
    await back(page).click();
    await expect(page.getByTestId("toast-report")).toHaveCount(0);
    await expect(showButton(page, "Costs")).toBeFocused();
    await expect(tick(page, "Owner")).toBeChecked();
    await expect(tick(page, "Costs")).toBeChecked();
    await expect(tick(page, "Notes")).not.toBeChecked();
    expect(asked).toHaveLength(1);

    // The one text is no secret any more, and a ticked one is another.
    await showButton(page, "Notes").click();
    await expect(page.getByTestId("field-notes")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Uses the vault");
    await page.getByTestId("field-owner").fill(`Team ${key(4)}`);
    await page.getByTestId("field-owner").blur();
    await expect.poll(() => fs.readFileSync(file(server, "workspace.json"), "utf-8")).toContain(key(4));
    await back(page).click();
    await expect(report(page)).toBeVisible({ timeout: 45_000 });
    expect(asked).toHaveLength(2);
    expect(JSON.parse(asked[1]!)).toEqual({ version: "main", without: ["links"], date: "2026-12-17" });
    await expect(rows(page)).toHaveCount(2);
    await expect(tick(page, "Costs")).toBeChecked();
    await expect(tick(page, "Owner")).not.toBeChecked();

    // Closed and opened from the menu: the first step, as it was left. A reload forgets it.
    await page.keyboard.press("Escape");
    await openExport(page);
    await expect(page.getByTestId("export-without-links")).toBeChecked();
    await make(page);
    await expect(tick(page, "Costs")).toBeChecked();
    await page.reload();
    await openExport(page);
    await expect(page.getByTestId("export-without-links")).not.toBeChecked();
    await make(page);
    await expect(tick(page, "Costs")).not.toBeChecked();
  });

  test("a file that was downloaded is still there after the way to a text; one whose texts somebody else changed meanwhile is made again, without the tick of a text that is another one now", async ({
    page,
    server,
  }) => {
    plant(server);
    await page.reload();
    await openDiagram(page, "landscape");
    const asked = making(page);
    await openExport(page);
    await make(page);
    for (const name of ["Owner", "Notes", "Costs"]) await tick(page, name).check();
    const button = page.getByTestId("export-download");
    const download = async (): Promise<string> => {
      const [d] = await Promise.all([page.waitForEvent("download"), button.click()]);
      return fs.readFileSync(await d.path(), "utf-8");
    };
    const first = await download();
    await showButton(page, "Costs").click();
    await back(page).click();
    await expect(showButton(page, "Costs")).toBeFocused();
    expect(await download()).toBe(first);
    expect(asked).toHaveLength(1);

    // Made anew and not downloaded yet: while the person looks at one text, another program writes another one.
    await page.getByTestId("export-back").click();
    await make(page);
    await showButton(page, "Owner").click();
    model(server, PAY, (_x, p) => (p["dp.owner"] = `Team ${key(4)}`));
    await back(page).click();
    await button.click();
    await expect(page.getByTestId("export-failed")).toContainText("Something in the project was changed after this export was made.");
    await expect(button).toHaveText("Make it again");
    await button.click();
    await expect(report(page)).toBeFocused({ timeout: 45_000 });
    await expect(tick(page, "Owner")).not.toBeChecked();
    await expect(tick(page, "Notes")).toBeChecked();
    await tick(page, "Owner").check();
    expect(await download()).toContain(key(4));
  });

  test("the notice goes when it is dismissed and when the export is opened from the menu", async ({ page, server }) => {
    plant(server);
    await page.reload();
    await openDiagram(page, "landscape");
    await openExport(page);
    await make(page);
    await showButton(page, "Costs").click();
    const notice = page.getByTestId("toast-report");
    await notice.getByRole("button", { name: "Dismiss" }).click();
    await expect(notice).toHaveCount(0);
    // The menu leads to the same place.
    await openExport(page);
    await expect(report(page)).toBeVisible();
    await showButton(page, "Notes").click();
    await expect(notice).toBeVisible();
    await openExport(page);
    await expect(report(page)).toBeVisible();
    await expect(notice).toHaveCount(0);
    // It is a way back, and nothing to read again later.
    await page.keyboard.press("Escape");
    await page.getByTestId("notifications").click();
    await expect(page.getByTestId("notifications-panel")).toBeVisible();
    await expect(page.getByTestId("notifications-panel")).not.toContainText("the export");
  });
});

test("by keyboard alone: to the text, another text in its place, and back by the notice", async ({ page, server }) => {
  plant(server);
  await page.reload();
  await openDiagram(page, "landscape");
  const press = async (name: string, times = 1) => {
    for (let i = 0; i < times; i++) await page.keyboard.press(name);
  };
  /** Tab until the focus is on it. */
  const tabTo = async (target: Locator, by: "Tab" | "Shift+Tab" = "Tab") => {
    for (let i = 0; i < 200; i++) {
      if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
      await page.keyboard.press(by);
    }
    await expect(target).toBeFocused();
  };
  await page.getByTestId("export").focus();
  await press("Enter");
  await tabTo(page.getByTestId("export-page-open"));
  await press("Enter");
  await tabTo(page.getByTestId("export-make"));
  await press("Enter");
  await expect(report(page)).toBeFocused({ timeout: 45_000 });
  await tabTo(showButton(page, "Notes"));
  await press("Enter");
  await expect(page.getByTestId("field-notes")).toBeFocused();
  await press("ControlOrMeta+a");
  await page.keyboard.type("Uses the vault");
  await tabTo(back(page), "Shift+Tab");
  await press("Enter");
  // The text was saved when the field was left: the page is made again, without it.
  await expect(report(page)).toBeFocused({ timeout: 45_000 });
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, "Notes")).toHaveCount(0);
});

test("text that is not saved is asked about: with “Cancel” the person stays in the report, and nothing is lost", async ({ page, server }) => {
  plant(server);
  await page.reload();
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("node-database").click({ button: "right" });
  await page.getByTestId("ctx-comment").click();
  await page.getByTestId("new-comment-text").fill("Which version?");
  await page.getByTestId("new-comment-name").fill("Sam");
  await page.getByTestId("new-comment-submit").click();
  const thread = page.locator("[data-testid^=thread-]").first();
  await thread.getByRole("button", { name: "Edit" }).click();
  const typed = thread.locator("[data-testid^=edit-][data-testid$=-text]");
  await typed.fill("Not sent yet");
  await openExport(page);
  await make(page);
  await showButton(page, "Notes").click();
  const question = page.getByTestId("dialog");
  await expect(question).toContainText("Discard your unsaved changes?");
  await question.getByTestId("dialog-cancel").click();
  await expect(report(page)).toBeVisible();
  await expect(page.getByTestId("toast-report")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(typed).toHaveValue("Not sent yet");
  await openExport(page);
  await make(page);
  await showButton(page, "Notes").click();
  await confirmDialog(page);
  await expect.poll(() => shown(page)).toContain(key(2));
});

test("while a draft is on screen the way leads to the main model, which was exported", async ({ page, server }) => {
  plant(server);
  const made = await fetch(`${server.url}api/drafts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Another owner" }) });
  const { id } = (await made.json()) as { id: string };
  await page.reload();
  await openDiagram(page, `landscape?m=draft%3A${id}`);
  await expect(page.getByTestId("draft-plan")).toBeVisible();
  await openExport(page);
  await make(page);
  await showButton(page, "Notes").click();
  await expect(page.getByTestId("draft-plan")).toHaveCount(0);
  await expect.poll(() => shown(page)).toContain(key(2));
  await back(page).click();
  await expect(showButton(page, "Notes")).toBeFocused();
});

test("in a git version, which cannot be changed, a field that takes no focus still has the outline, and what is only in the file says so", async ({ page, server }) => {
  plant(server);
  model(server, PAY, (_x, p) => (p["dp.run.url"] = `http://localhost:4203/?token=${key(4)}`));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: server.root });
  git("init", "-q", "-b", "main");
  git("add", "architecture");
  git("commit", "-q", "-m", "First");
  await page.reload();
  await openDiagram(page, "landscape");
  await openExport(page);
  await page.getByTestId("export-version").selectOption("ref:main");
  await make(page);
  await expect(row(page, "Address").getByTestId("export-only-file")).toContainText("architecture/workspace.json");
  await showButton(page, "Notes").click();
  await expect.poll(() => shown(page)).toContain(key(2));
  await expect(page.getByTestId("field-notes")).toBeDisabled();
  expect(await page.evaluate(() => document.activeElement!.tagName)).not.toBe("BODY");
});

test("a section that the lens hides is shown for this box, and the notice says why", async ({ page, server }) => {
  plant(server);
  await page.reload();
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("lens-select").selectOption("security-review");
  await page.getByTestId("node-database").click();
  await expect(page.getByTestId("sec-notes")).toBeVisible();
  await expect(page.getByTestId("sec-cost")).toHaveCount(0);
  await openExport(page);
  await make(page);
  await showButton(page, "Costs").click();
  await expect.poll(() => shown(page)).toContain(key(3));
  await expect(page.getByTestId("toast-report")).toContainText("The lens “Security review” hides this part of the panel. It is shown here for now.");
  await page.getByTestId("node-database").click();
  await expect(page.getByTestId("sec-notes")).toBeVisible();
  await expect(page.getByTestId("sec-cost")).toHaveCount(0);
});

test("in a window with no room for the details panel the box is selected, and the notice says where the text is", async ({ page, server }) => {
  plant(server);
  await page.reload();
  await openDiagram(page, "landscape");
  await openExport(page);
  await make(page);
  await sizeTo(page, 560, 700);
  await showButton(page, "Notes").click();
  await expect(page.getByTestId("toast-report")).toContainText("The text is in the details panel, and the window is too narrow for it.");
  await expect(page.getByTestId(`node-${PAY}`)).toBeVisible();
});

test("what no page shows names its file, with its path to copy, and has no button that leads nowhere", async ({ page, server }) => {
  model(server, PAY, (_x, p) => (p["custom.thing"] = `Old ${key(1)}`));
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.reload();
  await openDiagram(page, "landscape");
  await openExport(page);
  await make(page);
  const only = row(page, "A property of Payments Service");
  await expect(only.getByRole("button", { name: /^Show it/ })).toHaveCount(0);
  await expect(only).toContainText("It cannot be shown here. It stands in architecture/workspace.json");
  await only.getByRole("button", { name: "Copy path" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("architecture/workspace.json");
});

test("a secret is in no address, title, tooltip or line of the dialog, also when the name and the ID of a thing are one", async ({ page, server }) => {
  /** The ID that dp makes of such a name is as telling as the name. */
  const id = key(1).toLowerCase().replaceAll("_", "-");
  const told = /sk[-_]live/i;
  change(server, "workspace.json", (w) => {
    w.model.softwareSystems.push({
      id,
      name: key(1),
      tags: "Element,Software System",
      containers: [{ id: "box-inside", name: "Box inside", tags: "Element,Container", properties: { "dp.notes": `Uses ${key(2)}` } }],
    });
    // Of this one the name alone tells: its diagram has it in its title, at an address that says nothing.
    objectIn(w.model, "internet-banking-system").name = `Vault ${key(5)}`;
    objectIn(w.model, "database").properties["dp.notes"] = `Uses ${key(6)}`;
    w.model.people[0].relationships.push({ id: "person--telling", sourceId: w.model.people[0].id, destinationId: id, description: `Calls ${key(3)}`, tags: "Relationship" });
  });
  fs.writeFileSync(file(server, `reference/${id}.md`), `---\nkind: pattern\n---\n\n# A note\n\n## Summary\nUses ${key(4)}\n`);
  await page.addInitScript(() => {
    // Whatever the browser's history gets: the addresses, and the title that a page has when it is left.
    const kept = ((window as unknown as { kept: string[] }).kept = [] as string[]);
    for (const name of ["pushState", "replaceState"] as const) {
      const was = history[name].bind(history);
      history[name] = (...args) => {
        kept.push(document.title, String(args[2] ?? ""), JSON.stringify(args[0] ?? null));
        was(...args);
      };
    }
  });
  await page.reload();
  await openDiagram(page, "landscape");
  await openExport(page);
  await make(page);
  const dialog = await dialogOf(page).evaluate((d) => d.outerHTML);
  expect(dialog).not.toMatch(told);
  // At its address the ID would stand: the file is named, and of a file with such a name only the folder.
  await expect(row(page, "A text of a reference note").getByTestId("export-only-file")).toContainText("It stands in a file of the folder architecture/reference/");
  // An element is not in the address: the page leads to it, though dp did not say its ID.
  await expect(row(page, "Name of an element whose own name may be a secret").getByTestId("export-show")).toBeVisible();
  const ways = await rows(page)
    .getByRole("button", { name: /^Show it: / })
    .count();
  expect(ways).toBeGreaterThan(3);
  const went: string[] = [];
  // What a person opened before is theirs: from here on the export leads.
  await page.evaluate(() => void ((window as unknown as { kept: string[] }).kept.length = 0));
  for (let i = 0; i < ways; i++) {
    await rows(page)
      .getByRole("button", { name: /^Show it: / })
      .nth(i)
      .click();
    await expect.poll(() => shown(page)).toMatch(told);
    expect(await page.title()).not.toMatch(told);
    went.push(page.url());
    await expect(page.getByTestId("toast-report")).not.toContainText(told);
    await back(page).click();
    await expect(report(page)).toBeVisible();
  }
  expect(went.join("\n")).toContain("containers-internet-banking-system");
  const kept = await page.evaluate(() => (window as unknown as { kept: string[] }).kept);
  expect(kept.length).toBeGreaterThan(0);
  expect([...went, ...kept].join("\n")).not.toMatch(told);
});
