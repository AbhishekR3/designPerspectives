/** Where the save of a decision goes and what becomes of the typed text while the answer is slow (REC-04): to the project it was begun in, also when the person is in another one by then; a refused save that still has its text; and a line that is saved by pressing another pencil, however long that is held. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import type { Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { center, expect, openPart, savePart, test as base, waitUntil } from "./fixtures.js";
import { showDecision, stored } from "./decisionHelpers.js";

/** Two projects with a decision of the same number in each. */
const HERE = "payments";
const THERE = "onboarding";
interface Hub {
  url: string;
  /** Every change of a decision that reached the server: `METHOD path project`. */
  changes: string[];
  /** How long a read of one decision takes: the first request of each save. */
  slow: { get: number };
  call(project: string, method: string, path: string, body?: unknown): Promise<any>;
}
const test = base.extend<{ hub: Hub }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take their dependencies as an object pattern
  hub: async ({}, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-saves-"));
    copyDemoHub(root);
    const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key") });
    const changes: string[] = [];
    const slow = { get: 0 };
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve(
        {
          port: 0,
          hostname: "127.0.0.1",
          fetch: async (req: Request) => {
            const { pathname } = new URL(req.url);
            if (/^\/api\/decisions\/\d+/.test(pathname)) {
              if (req.method !== "GET") changes.push(`${req.method} ${pathname} ${req.headers.get("X-DP-Project")}`);
              else if (!pathname.endsWith("/history")) await new Promise((r) => setTimeout(r, slow.get));
            }
            return app.fetch(req);
          },
        },
        () => resolve(s),
      );
    });
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`;
    const call = async (project: string, method: string, p: string, body?: unknown) => {
      const r = await fetch(`${url}api${p}`, { method, headers: { "Content-Type": "application/json", "X-DP-Project": project }, body: body === undefined ? undefined : JSON.stringify(body) });
      expect(r.status, `${method} ${p}`).toBeLessThan(300);
      return r.json();
    };
    await use({ url, changes, slow, call });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  },
});

/** A proposed decision with something to tick in both projects, under one number, and the page on the one of `HERE`. */
async function twins(page: Page, hub: Hub): Promise<string> {
  const ids: string[] = [];
  for (const project of [HERE, THERE]) {
    // The numbers go on from the last one of each project: the same in both once the shorter list has caught up.
    const { id } = await hub.call(project, "POST", "/decisions", { title: `Of ${project}`, triggers: [{ text: "Load doubles", met: false }] });
    ids.push(id);
  }
  expect(new Set(ids).size, `one number in both projects (${ids.join(", ")})`).toBe(1);
  await page.goto(`${hub.url}#/d/landscape?pr=${HERE}&p=decisions/${ids[0]}`);
  await expect(page.locator(".dec-title")).toHaveText(`Of ${HERE}`);
  hub.changes.length = 0;
  hub.slow.get = 400;
  return ids[0]!;
}

const MOVES: [string, (page: Page, id: string) => Promise<unknown>][] = [
  ["the address of another project", (page, id) => page.evaluate(([p, d]) => (window.location.hash = `#/d/landscape?pr=${p}&p=decisions/${d}`), [THERE, id])],
  ["Home", (page) => page.getByTestId("go-home").click()],
];

test.describe("a move to another project while a save is on its way", () => {
  for (const [name, move] of MOVES)
    test(`by ${name}: a title is saved to the decision it was typed for`, async ({ page, hub }) => {
      const id = await twins(page, hub);
      await openPart(page, "title");
      await page.getByTestId("decision-title").fill("Typed here");
      // Left first: the save has begun with the read of the decision, and nothing is sent yet.
      const begun = page.waitForRequest((r) => r.method() === "GET" && r.url().endsWith(`/api/decisions/${id}`));
      await page.getByTestId("decision-title").blur();
      await begun;
      await move(page, id);
      await waitUntil(async () => hub.changes.length > 0);
      hub.slow.get = 0;
      await waitUntil(async () => (await hub.call(HERE, "GET", `/decisions/${id}`)).title === "Typed here");
      expect(hub.changes).toEqual([`PUT /api/decisions/${id} ${HERE}`]);
      expect((await hub.call(THERE, "GET", `/decisions/${id}`)).title).toBe(`Of ${THERE}`);
    });

  test("a status and a tick go to the decision they were pressed on", async ({ page, hub }) => {
    const id = await twins(page, hub);
    const [[, toOther]] = MOVES as [(typeof MOVES)[number]];
    const back = async () => {
      await page.evaluate(([p, d]) => (window.location.hash = `#/d/landscape?pr=${p}&p=decisions/${d}`), [HERE, id]);
      await expect(page.locator(".dec-title")).toHaveText(`Of ${HERE}`);
    };
    for (const [what, sent] of [
      ["decision-trigger-0", `PUT /api/decisions/${id}`],
      ["decision-accept", `PATCH /api/decisions/${id}/status`],
    ] as const) {
      const begun = page.waitForRequest((r) => r.method() === "GET" && r.url().endsWith(`/api/decisions/${id}`));
      await page.getByTestId(what).click();
      await begun;
      await toOther(page, id);
      await expect(page.locator(".dec-title")).toHaveText(`Of ${THERE}`);
      await waitUntil(async () => hub.changes.length > 0);
      expect(hub.changes, what).toEqual([`${sent} ${HERE}`]);
      await back();
      hub.changes.length = 0;
    }
    hub.slow.get = 0;
    expect(await hub.call(HERE, "GET", `/decisions/${id}`)).toMatchObject({ status: "accepted", triggers: [{ met: true }] });
    expect(await hub.call(THERE, "GET", `/decisions/${id}`)).toMatchObject({ status: "proposed", triggers: [{ met: false }] });
  });
});

/** Holds each change of decision 0002 until `answer` is called; with a reason it is refused, as by a full disk. */
async function holdSaves(page: Page): Promise<{ waiting: () => boolean; answer(refuse?: string): void }> {
  let go: ((refuse?: string) => void) | null = null;
  await page.route("**/api/decisions/0002", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    const refuse = await new Promise<string | undefined>((resolve) => (go = resolve));
    go = null;
    return refuse ? route.fulfill({ status: 422, json: { detail: refuse } }) : route.continue();
  });
  return { waiting: () => go !== null, answer: (refuse) => go?.(refuse) };
}

test.describe("a slow answer", () => {
  test("a long text whose save is refused after the person went on can be copied; they were asked before they went", async ({ page, server, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await showDecision(page, server, "0002");
    const old = (await stored(server, "0002")).context;
    const saves = await holdSaves(page);
    await openPart(page, "context");
    await page.getByTestId("decision-context").fill("A long text of mine\n\nwith two paragraphs");
    await page.getByTestId("decision-save").click();
    await waitUntil(async () => saves.waiting());
    // Not stored yet, so it counts as unsaved.
    await page.getByTestId("decision-0003").click();
    const dialog = page.getByTestId("dialog");
    await expect(dialog).toContainText("Discard your unsaved changes?");
    await dialog.getByTestId("dialog-confirm").click();
    await expect(page.getByTestId("decision-record").locator(".dec-num").first()).toHaveText("0003");
    saves.answer("The disk is full.");
    await expect(page.getByTestId("error")).toContainText("The disk is full.");
    await expect(page.getByTestId("error-action")).toHaveText("Copy what you typed");
    await page.getByTestId("error-action").click();
    await waitUntil(async () => (await page.evaluate(() => navigator.clipboard.readText())) === "A long text of mine\n\nwith two paragraphs");
    expect((await stored(server, "0002")).context).toBe(old);
  });

  test("once a long text is stored, the next pencil asks nothing", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    const saves = await holdSaves(page);
    await openPart(page, "context");
    await page.getByTestId("decision-context").fill("Stored a moment later");
    await page.getByTestId("decision-save").click();
    await waitUntil(async () => saves.waiting());
    // Pressed while it is on its way: it waits for the answer, and then opens with no question.
    await page.getByTestId("decision-change-consequences").click();
    await expect(page.getByTestId("decision-consequences")).toHaveCount(0);
    saves.answer();
    await expect(page.getByTestId("decision-consequences")).toBeFocused();
    await expect(page.getByTestId("dialog")).toHaveCount(0);
    expect((await stored(server, "0002")).context).toBe("Stored a moment later");
  });

  test("the same when it is refused: the text keeps its fields, and the other part stays closed", async ({ page, server }) => {
    await showDecision(page, server, "0002");
    const saves = await holdSaves(page);
    await openPart(page, "context");
    await page.getByTestId("decision-context").fill("Not stored");
    await page.getByTestId("decision-save").click();
    await waitUntil(async () => saves.waiting());
    await page.getByTestId("decision-change-consequences").click();
    saves.answer("The disk is full.");
    await expect(page.getByTestId("error")).toContainText("The disk is full.");
    await expect(page.getByTestId("decision-context")).toHaveValue("Not stored");
    await expect(page.getByTestId("decision-consequences")).toHaveCount(0);
    // It can be saved again.
    await expect(page.getByTestId("decision-save")).not.toHaveAttribute("aria-disabled", "true");
    await page.unroute("**/api/decisions/0002");
    await savePart(page);
    expect((await stored(server, "0002")).context).toBe("Not stored");
  });

  for (const hold of [0, 300, 900])
    test(`a title is saved by pressing another pencil, also one that is held down for ${hold} ms: no question, and that part opens`, async ({ page, server }) => {
      await showDecision(page, server, "0002");
      await openPart(page, "title");
      await page.getByTestId("decision-title").fill("Another title");
      const { x, y } = await center(page, "decision-change-context");
      await page.mouse.move(x, y);
      await page.mouse.down();
      if (hold) {
        // Stored while the button is still down, and the page does not move under it.
        await waitUntil(async () => (await stored(server, "0002")).title === "Another title");
        await page.waitForTimeout(hold); // how long a person holds it: the thing that is tested
        expect(await center(page, "decision-change-context")).toEqual({ x, y });
      }
      await page.mouse.up();
      await expect(page.getByTestId("decision-context")).toBeFocused();
      await expect(page.getByTestId("dialog")).toHaveCount(0);
      await expect(page.locator(".dec-title")).toHaveText("Another title");
      expect((await stored(server, "0002")).title).toBe("Another title");
    });
});
