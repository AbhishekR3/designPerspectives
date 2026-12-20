/** Files on this computer in the browser (Wave 16b): a local reference shows Open only where dp may open files (a stand-in opener records the one call and starts nothing), and Copy path always. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDF } from "../unit/attachmentFiles.js";
import { expect, node, openDiagram, test, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";
const API = "api-application";

async function referenceFile(server: Server): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-open-"));
  const file = path.join(dir, "report.pdf");
  fs.writeFileSync(file, PDF);
  const r = await fetch(`${server.url}api/elements/${API}/attachments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ add: [{ local: file, name: "report.pdf" }] }),
  });
  expect(r.status, await r.text()).toBe(200);
  return file;
}

test.describe("a reference to a file on this computer", () => {
  test.describe("where dp may open files", () => {
    test.use({ opener: "stub" });
    test("Open sends one call with the stored path", async ({ page, server }) => {
      const file = await referenceFile(server);
      await openDiagram(page, KEY);
      await node(page, API).click();
      const chip = page.getByTestId(`attachment-${file}`);
      await expect(chip).toBeVisible();
      await expect(page.getByTestId("attachment-copy-path")).toBeVisible();
      await page.getByTestId("attachment-open").click();
      await expect.poll(() => server.opened?.length).toBe(1);
      expect(server.opened![0]!.args).toContain(fs.realpathSync(file));
    });
  });

  test("without an opener only Copy path shows", async ({ page, server }) => {
    const file = await referenceFile(server);
    await openDiagram(page, KEY);
    await node(page, API).click();
    await expect(page.getByTestId(`attachment-${file}`)).toBeVisible();
    await expect(page.getByTestId("attachment-copy-path")).toBeVisible();
    await expect(page.getByTestId("attachment-open")).toHaveCount(0);
  });
});
