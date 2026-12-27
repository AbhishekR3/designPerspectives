/** The Digests section of the Import page (COD-13): what its tests share. */

import path from "node:path";
import type { Page } from "@playwright/test";
import { Project } from "../../src/core/project.js";
import { buildDigests, DigestShelf } from "../../src/import/digests.js";
import { writeAccepted, writeProposal } from "../../src/import/digestSummaries.js";
import { expect, openDiagram, type Server } from "./fixtures.js";

export const folder = (server: Server) => path.join(server.root, "architecture", "import", "digests");
export const digestFile = (server: Server, name: string) => path.join(folder(server), name);
export const codeFile = (server: Server, name: string) => path.join(server.root, "sample_code", name);
export const buildAll = (server: Server) => buildDigests(new Project(server.root), { today: "2026-12-01" });

const printOf = (server: Server, id: string) => new DigestShelf(new Project(server.root)).digest(id).fingerprint!;
/** A summary that BMO wrote for Ada on this computer, of the digest as it is now. */
export const propose = (server: Server, id: string, text: string) =>
  void writeProposal(server.root, id, { text, by: "Ada", at: "2026-12-01T09:30:00.000Z", fingerprint: printOf(server, id), backend: "fake", model: "a-model" });
/** One in the project's files, accepted by Grace. */
export const accept = (server: Server, id: string, text: string) => void writeAccepted(server.root, id, { text, by: "Grace", at: "2026-12-02", fingerprint: printOf(server, id) });

export const at = {
  head: (page: Page) => page.getByTestId("digests-head"),
  rows: (page: Page) => page.getByTestId("digests-list").locator("[data-state]"),
  row: (page: Page, id: string) => page.getByTestId(`digest-${id}`),
  all: (page: Page) => page.getByTestId("digests-build-all"),
  due: (page: Page) => page.getByTestId("digests-build-due"),
  look: (page: Page) => page.getByTestId("digests-look"),
  built: (page: Page) => page.getByTestId("digests-built"),
};

/** The Import page, once dp has looked at the digests. The diagram behind it is laid out and saved before: that is a change of the model, and dp looks again after it. */
export async function openDigests(page: Page): Promise<void> {
  await openDiagram(page, "landscape");
  await page.evaluate(() => (window.location.hash = "#/d/landscape?p=import"));
  await expect(page.getByTestId("digests")).toBeVisible();
  await expect(page.getByTestId("digests-looking")).toHaveCount(0);
  await expect(at.look(page)).toBeVisible();
}

/** The dialog of one digest, once its text is there. */
export async function openDigest(page: Page, id: string): Promise<void> {
  await page.getByTestId(`digest-open-${id}`).click();
  await expect(page.getByTestId("digest-about")).toBeVisible();
}
