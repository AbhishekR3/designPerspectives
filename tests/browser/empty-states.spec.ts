/** What a reader sees where there is nothing to show (Wave 32b): each page of an empty project, and a filter or a search that finds nothing. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, openDiagram, openTab, test } from "./fixtures.js";

const go = (page: Page, hash: string) => page.evaluate((h) => (window.location.hash = h), hash);

test.describe("in an empty project", () => {
  test.use({ project: "empty" });

  test("every page says what is not there and what to do next", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    for (const [at, testId, title, next] of [
      ["model", "model-empty", "No elements in this model", "Add a person or a software system on the landscape."],
      ["model/lines", "model-empty", "No lines in this model", "Draw a line from one box to another"],
      ["model/technologies", "model-empty", "No technologies in this model", "Write what a container or a line is built with"],
      ["model/flows", "model-empty", "No flows in this model", "Choose New flow under Flows"],
      ["dependencies", "dependencies-empty", "No element is chosen", "Choose one on the page Model"],
      ["notes", "notes-empty", "No notes yet", "Click a box or a line on a diagram and write its note under Details"],
      ["access", "access-empty", "No data in this model", "List the data of a database, topic or bucket under Details"],
      ["metrics", "metrics-empty", "Nothing to measure yet", "Add software systems and the lines between them."],
      ["metrics/scan", "metrics-no-scan", "No code scan yet", "Import code"],
      ["characteristics", "characteristics-empty", "No part to rate yet", "Add a software system to the model."],
      ["review", "review-none", "No design reviewed yet", "It needs no LLM."],
      ["reference", "reference-empty", "No reference notes yet", "Add starter entries"],
      ["import/talk", "talk-empty", "Nothing to talk about yet", "Add a system to the model first"],
    ] as const) {
      await go(page, `#/d/landscape?p=${at}`);
      const empty = page.getByTestId(testId);
      await expect(empty.getByRole("heading"), at).toHaveText(title);
      await expect(empty, at).toContainText(next);
    }
    await go(page, "#/d/landscape?p=decisions");
    await expect(page.getByTestId("decisions-empty")).toHaveText("No decisions recorded yet.");
    await go(page, "#/d/landscape?p=import");
    await expect(page.getByTestId("import-drafts-empty")).toContainText("No import drafts yet.");
    for (const [at, testId, title] of [
      ["catalog", "catalog-no-data", "No data listed yet"],
      ["history", "history-no-git", "No history yet"],
      ["settings/credentials", "credentials-empty", "No credentials yet"],
    ] as const) {
      await go(page, `#/${at}`);
      await expect(page.getByTestId(testId).getByRole("heading"), at).toHaveText(title);
    }
  });

  test("the search says that the model is empty, and which words it did not find", async ({ page }) => {
    await page.getByTestId("breadcrumb").waitFor();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByTestId("search-empty")).toHaveText("This model is empty.");
    // A word that dp's own help does not have either: the search looks there too.
    await page.keyboard.type("zzqqzz");
    await expect(page.getByTestId("search-empty")).toHaveText("Nothing matches “zzqqzz”.");
  });
});

test("filters that leave nothing on Data access are not called an empty model", async ({ page, server }) => {
  // The demo's data without the word that marks some of it: "Sensitive data only" leaves nothing.
  const file = path.join(server.root, "architecture", "workspace.json");
  fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/(\\"sensitive\\": ?)true/g, "$1false"));
  await page.reload();
  await page.getByTestId("breadcrumb").waitFor();
  await go(page, "#/d/landscape?p=access");
  await page.getByLabel("Sensitive data only").check();
  await expect(page.getByTestId("access-empty")).toContainText("No data matches the filters");
  await expect(page.getByTestId("access-empty")).not.toContainText("in this model");
  await go(page, "#/catalog");
  await page.getByTestId("data-filter-sensitive").click();
  await expect(page.getByTestId("catalog-no-match")).toHaveText("No data matches this filter. Choose All to see the rest.");
  await page.getByTestId("data-filter-all").click();
  await expect(page.getByTestId("catalog-assets")).toBeVisible();
});

test("a box with no line to it says which way there is none", async ({ page, server }) => {
  const made = await fetch(`${server.url}api/elements`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "softwareSystem", name: "Alone" }),
  });
  const { id } = (await made.json()) as { id: string };
  await page.reload();
  await openDiagram(page, "landscape");
  await page.getByTestId(`node-${id}`).click();
  await openTab(page, "connections");
  await expect(page.getByTestId("neighbours-empty")).toHaveText("No incoming or outgoing lines.");
});
