/** Code files in the page (Wave 16b): on main a file opens labelled "Original (code folder), read-only" with no save; in a draft a planned change is labelled with the draft, with Planned change, Original and Compare tabs (a planned new file says it is not in the code folder); "Open in your editor" shows only with an opener for a source or data file the code folder holds, never for a script type, and records one call with -t and the real path. */

import fs from "node:fs";
import path from "node:path";
import { expect, node, openDiagram, test, type Server } from "./fixtures.js";

const CODE_KEY = "code-accounts-summary-controller";
const REL = "sample_code/api/accounts.py";
const json = { "Content-Type": "application/json" };

async function createDraft(server: Server, title: string): Promise<string> {
  const r = await fetch(server.url + "api/drafts", { method: "POST", headers: json, body: JSON.stringify({ title }) });
  return (await r.json()).id;
}

const inDraft = (id: string) => ({ ...json, "X-DP-Model": `draft:${id}` });

/** A decision that links to a code file, so the page can open any file of the code folder. */
async function linkTo(server: Server, target: string): Promise<string> {
  const r = await fetch(server.url + "api/decisions", {
    method: "POST",
    headers: json,
    body: JSON.stringify({ title: "Look at the code", links: [{ title: "File", kind: "code", target, note: "" }] }),
  });
  expect(r.status, await r.clone().text()).toBe(200);
  return (await r.json()).id;
}

async function openFromDecision(page: import("@playwright/test").Page, id: string) {
  await openDiagram(page, "containers-internet-banking-system");
  await page.getByTestId("open-decisions").click();
  await page.getByTestId(`decision-${id}`).click();
  await page.getByTestId("decision-link-0").click();
  await expect(page.getByTestId("code-version-label")).toBeVisible();
}

test("on main a code file is labelled the original, read-only, and cannot be saved", async ({ page }) => {
  await openDiagram(page, CODE_KEY);
  await node(page, `file:${REL}`).dblclick();
  await expect(page.getByTestId("code-version-label")).toHaveText("Original (code folder), read-only");
  await expect(page.getByTestId("code-readonly-note")).toContainText("Code files are not changed on main");
  await expect(page.getByTestId("code-save")).toHaveCount(0);
  await expect(page.getByTestId("code-tab-compare")).toHaveCount(0);
});

test("in a draft a planned change names the draft; Compare shows the code folder's text and the planned text", async ({ page, server }) => {
  const id = await createDraft(server, "Accounts v2");
  const disk = fs.readFileSync(path.join(server.root, REL), "utf-8");
  const r = await fetch(server.url + "api/code/file", { method: "PUT", headers: inDraft(id), body: JSON.stringify({ path: REL, content: "# planned rewrite\n" }) });
  expect(r.status, await r.text()).toBe(200);
  await openDiagram(page, CODE_KEY);
  await page.getByTestId(`draft-${id}`).click();
  await expect(page.getByTestId("draft-banner")).toBeVisible();
  await node(page, `file:${REL}`).dblclick();
  await expect(page.getByTestId("code-version-label")).toHaveText("Planned change in draft Accounts v2");
  for (const t of ["planned", "original", "compare"]) await expect(page.getByTestId(`code-tab-${t}`)).toBeVisible();
  await expect(page.getByTestId("code-editor")).toHaveValue("# planned rewrite\n");
  await page.getByTestId("code-tab-original").click();
  await expect(page.getByTestId("code-original")).toHaveValue(disk);
  await page.getByTestId("code-tab-compare").click();
  await expect(page.getByTestId("code-compare")).toBeVisible();
  await expect(page.getByTestId("code-compare-original")).toHaveValue(disk);
  await expect(page.getByTestId("code-compare-planned")).toHaveValue("# planned rewrite\n");
  // The code folder is untouched.
  expect(fs.readFileSync(path.join(server.root, REL), "utf-8")).toBe(disk);
});

test("a planned new file says its original pane is not in the code folder", async ({ page, server }) => {
  const id = await createDraft(server, "Audit");
  const rel = "sample_code/api/audit.py";
  const r = await fetch(server.url + "api/code/file", { method: "POST", headers: inDraft(id), body: JSON.stringify({ path: rel, content: "x = 1\n", mapTo: "accounts-summary-controller" }) });
  expect(r.status, await r.text()).toBe(200);
  await openDiagram(page, CODE_KEY);
  await page.getByTestId(`draft-${id}`).click();
  await node(page, `file:${rel}`).dblclick();
  await expect(page.getByTestId("code-version-label")).toHaveText("Planned change in draft Audit");
  await page.getByTestId("code-tab-original").click();
  await expect(page.getByTestId("code-original")).toHaveValue("Not in the code folder: a new file planned in this draft.");
  await page.getByTestId("code-tab-compare").click();
  await expect(page.getByTestId("code-compare-original")).toHaveValue("Not in the code folder: a new file planned in this draft.");
  await expect(page.getByTestId("code-compare-planned")).toHaveValue("x = 1\n");
});

test.describe("Open in your editor", () => {
  test.use({ opener: "stub" });

  test("shows for a source file the code folder holds and records one call with -t and the real path", async ({ page, server }) => {
    const file = path.join(server.root, "src", "app.ts");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "export const x = 1;\n");
    await openFromDecision(page, await linkTo(server, "src/app.ts"));
    await expect(page.getByTestId("code-version-label")).toHaveText("Original (code folder), read-only");
    await page.getByTestId("code-open-editor").click();
    await expect.poll(() => server.opened!.length).toBe(1);
    const args = server.opened![0]!.args;
    expect(args).toContain("-t");
    expect(args.at(-1)).toBe(fs.realpathSync(file));
    await page.waitForTimeout(300);
    expect(server.opened).toHaveLength(1);
  });

  test("does not show for a script type such as the demo's .py files", async ({ page, server }) => {
    await openFromDecision(page, await linkTo(server, REL));
    await expect(page.getByTestId("code-editor")).toBeVisible();
    await expect(page.getByTestId("code-open-editor")).toHaveCount(0);
    expect(server.opened).toHaveLength(0);
  });
});

test("without an opener Open in your editor never shows", async ({ page, server }) => {
  fs.mkdirSync(path.join(server.root, "src"), { recursive: true });
  fs.writeFileSync(path.join(server.root, "src", "app.ts"), "export const x = 1;\n");
  await openFromDecision(page, await linkTo(server, "src/app.ts"));
  await expect(page.getByTestId("code-editor")).toBeVisible();
  await expect(page.getByTestId("code-open-editor")).toHaveCount(0);
});
