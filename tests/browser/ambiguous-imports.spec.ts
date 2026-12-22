/** Imports that match several files (Wave 5b, COD-10): the code diagram's panel lists them with their files and draws no line, a row opens the file at the line, and "Ask BMO" shows one verified choice and one that does not hold with its reason (a fake backend: no model, no network). */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { api, expect, openDiagram, test, type Server } from "./fixtures.js";

const ELEMENT = "pii-masker";
const DIAGRAM = "code-pii-masker";
const MASK = "sample_code/pipeline/mask_pii.py";
const EVENTS = "sample_code/libs_events/common/masking.py";
const LOGS = "sample_code/libs_logs/common/masking.py";
const RETRY = "sample_code/libs_events/common/retry.py";

const cite = (ref: string, lines: string) => ({ kind: "file" as const, ref, lines });
const ANSWER = citedAnswer([
  { text: "It redacts an event.", cites: [cite(MASK, "1"), cite(EVENTS, "1-2")] },
  { text: "It retries a call.", cites: [cite(MASK, "2"), cite(EVENTS, "1")] },
]);

test.use({ bmoFake: { answers: { "resolve-imports": ANSWER } } });

function write(server: Server, rel: string, text: string): void {
  const file = path.join(server.root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** The demo, where the PII Masker's file imports two names that two folders each hold. */
async function openProject(page: Page, server: Server): Promise<void> {
  write(server, MASK, "import common.masking\nimport common.retry\n\n\ndef mask(events):\n    return [common.masking.redact(e) for e in events]\n");
  write(server, EVENTS, "def redact(event):\n    return dict(event)\n");
  write(server, LOGS, "def redact(line):\n    return line.strip()\n");
  write(server, RETRY, "def again(call):\n    return call()\n");
  write(server, "sample_code/libs_logs/common/retry.py", "def again(call):\n    return call()\n");
  // The candidates are files of the component too, so a line to one of them could be drawn.
  const patch = await fetch(`${server.url}api/elements/${ELEMENT}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codePaths: [MASK, "sample_code/libs_events", "sample_code/libs_logs"] }),
  });
  expect(patch.status, await patch.clone().text()).toBe(200);
  await page.reload();
  await openDiagram(page, DIAGRAM);
  if (await page.getByTestId("panel-open").isVisible()) await page.getByTestId("panel-open").click();
}

test("the panel lists both imports with their files, draws no line for them, and a row opens the file at its line", async ({ page, server }) => {
  await openProject(page, server);
  const list = page.getByTestId("code-ambiguous");
  await expect(list.locator("summary")).toHaveText("Imports that match several files (2)");
  await list.locator("summary").click();
  await expect(list).toContainText("dp does not guess, so no line is drawn for these.");
  const rows = list.getByTestId("code-ambiguous-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("common.masking");
  await expect(rows.first()).toContainText(`matches 2 files: ${EVENTS}, ${LOGS}`);
  const diagram = await api(server, `/diagrams/${DIAGRAM}`);
  expect(diagram.nodes.filter((n: { kind: string }) => n.kind === "file").length).toBeGreaterThanOrEqual(5);
  expect(diagram.edges.filter((e: { id: string }) => e.id.startsWith("file:"))).toEqual([]);

  await rows
    .nth(1)
    .getByRole("button", { name: `${MASK}:2` })
    .click();
  const editor = page.getByTestId("code-editor");
  await expect(editor).toBeVisible();
  await expect.poll(() => editor.evaluate((t: HTMLTextAreaElement) => t.value.slice(t.selectionStart, t.selectionEnd))).toBe("import common.retry");
});

test("Ask BMO shows a verified choice and one that does not hold, and saves nothing", async ({ page, server }) => {
  await openProject(page, server);
  const file = path.join(server.root, "architecture", "workspace.json");
  const before = fs.readFileSync(file, "utf-8");
  await page.getByTestId("code-ambiguous").locator("summary").click();
  await page.getByTestId("code-ask-imports").click();
  await expect(page.getByTestId("bmo-sheet")).toContainText("Which file is meant: PII Masker");
  await page.getByTestId("bmo-send").click();
  const imports = page.getByTestId("bmo-imports");
  await expect(imports).toContainText("This is only shown: dp draws no line from it and saves nothing.");
  const rows = imports.getByTestId("bmo-import-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute("data-verified", "true");
  await expect(rows.first()).toContainText("common.masking");
  await expect(rows.first().getByRole("button", { name: EVENTS })).toBeVisible();
  await expect(rows.nth(1)).toHaveAttribute("data-verified", "false");
  await expect(rows.nth(1)).toContainText("Not verified: The file of the other cite is not one of the files this import matches.");
  expect(server.bmo!.calls.map((r) => r.task)).toEqual(["resolve-imports"]);
  expect(fs.readFileSync(file, "utf-8")).toBe(before);

  await rows.first().getByRole("button", { name: EVENTS }).click();
  await expect(page.getByTestId("code-editor")).toHaveValue(/def redact\(event\)/);
});
