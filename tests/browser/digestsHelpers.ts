/** The Digests section of the Import page (COD-13): what its tests share. */

import path from "node:path";
import type { Page } from "@playwright/test";
import type { BmoRequest } from "../../src/assistant/backend.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { Project } from "../../src/core/project.js";
import { buildDigests, DigestShelf } from "../../src/import/digests.js";
import { writeAccepted, writeProposal } from "../../src/import/digestSummaries.js";
import type { DigestsResponse } from "../../src/shared/types.js";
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

// ------------------------------------------------------------------ summaries, written by a fake BMO

/** What the fake BMO says of each part: drawn as Markdown it would have slanted words and a piece of code. */
export const said = (id: string) => `It is what the digest of ${id} says, *no more*, as \`text\`; see https://example.org/${id}.`;
export const answer = (req: BmoRequest): string => {
  const [ref, id] = /digest:([a-z0-9-]+):1\b/.exec(req.user)!;
  return citedAnswer([{ text: said(id!), cites: [{ kind: "fact", ref }] }]);
};
export const isRun = (r: { method(): string; url(): string }) => r.method() === "POST" && /\/api\/bmo\/run$/.test(r.url());
export const isDecision = (r: { method(): string; url(): string }) => r.method() === "POST" && r.url().endsWith("/summary");
export const isLook = (r: { method(): string; url(): string }) => r.method() === "GET" && r.url().endsWith("/api/digests");

export const summaryFile = (server: Server, id: string) => digestFile(server, `${id}.summary.md`);
export const sheet = (page: Page) => page.getByTestId("bmo-sheet");
export const dialog = (page: Page) => page.getByTestId("digest-dialog");
export const made = (page: Page) => page.getByTestId("digest-answer");
export const mark = (page: Page, id: string) => at.row(page, id).getByTestId("digest-summary-state");
/** In the sheet while it is open, else in the digest below it, which has the same summary. */
export const button = (page: Page, what: "accept" | "discard" | "remove" | "next") =>
  page
    .getByRole("dialog")
    .last()
    .getByTestId(what === "next" ? "digest-next" : `digest-summary-${what}`);

/** The parts of the demo that have a digest, in the order of the list. */
const rowsOf = async (server: Server) => ((await (await fetch(`${server.url}api/digests`)).json()) as DigestsResponse).rows;
/** An accepted summary for every part but these. */
export async function acceptAllBut(server: Server, ...ids: string[]): Promise<void> {
  for (const { id } of await rowsOf(server)) if (!ids.includes(id)) accept(server, id, "A short text.");
}

/** From the list to the preview of one part. */
export async function askFor(page: Page, id: string): Promise<void> {
  await openDigest(page, id);
  await page.getByTestId("digest-summarise").click();
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
}
export async function send(page: Page): Promise<void> {
  await page.getByTestId("bmo-send").click();
  await expect(made(page)).toBeVisible();
}
