/** Sticky notes on the canvas (REC-03, Wave 2a): add, stick to a box, follow it, edit, delete, the keyboard list, viewers, Markdown links, and a file put in while the person types on (Wave 16a). */

import crypto from "node:crypto";
import type { Page } from "@playwright/test";
import { PNG } from "../unit/attachmentFiles.js";
import { callAs, clickEmptyCanvas, confirmDialog, expect, node, openDiagram, ROLE_USERS, signIn, test, waitUntil, type Server } from "./fixtures.js";

const KEY = "containers-internet-banking-system";

const stickiesOf = async (server: Server, key = KEY): Promise<any[]> => {
  const d = await (await fetch(`${server.url}api/diagrams/${key}`)).json();
  return d.stickies ?? [];
};
const addViaApi = async (server: Server, body: object): Promise<string> => {
  const r = await fetch(`${server.url}api/diagrams/${KEY}/stickies`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return (await r.json()).id;
};
const centre = async (page: Page, testId: string) => {
  const b = (await page.getByTestId(testId).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const emptyRightClick = async (page: Page) => {
  const canvas = page.getByTestId("canvas");
  const box = (await canvas.boundingBox())!;
  await canvas.click({ button: "right", position: { x: box.width - 40, y: box.height / 2 } });
};

test("add a sticky on empty canvas from the menu; it is saved and shown after a reload", async ({ page, server }) => {
  await openDiagram(page, KEY);
  const before = (await stickiesOf(server)).length;
  await emptyRightClick(page);
  await page.getByTestId("ctx-add-sticky").click();
  await expect(page.getByTestId("canvas-sticky-composer")).toBeVisible();
  await page.getByTestId("new-sticky-text").fill("Remember the **rate limit**");
  await page.getByTestId("new-sticky-submit").click();
  await expect(page.getByTestId("canvas-sticky-composer")).toHaveCount(0);
  const list = await waitUntil(async () => {
    const s = await stickiesOf(server);
    return s.length === before + 1 ? s : null;
  });
  const made = list.find((s) => s.text === "Remember the **rate limit**");
  expect(made).toBeTruthy();
  const card = page.getByTestId(`sticky-${made.id}`);
  await expect(card).toContainText("Remember the rate limit");
  await expect(card).toHaveAttribute("data-on", "");
  await page.reload();
  await openDiagram(page, KEY);
  await expect(page.getByTestId(`sticky-${made.id}`)).toContainText("Remember the rate limit");
});

test("a sticky added to a box follows the box when it is dragged, can be edited, and is deleted after a confirm", async ({ page, server }) => {
  await openDiagram(page, KEY);
  await node(page, "mobile-app").click({ button: "right" });
  await page.getByTestId("ctx-add-sticky").click();
  await page.getByTestId("new-sticky-text").fill("Stuck here");
  await page.getByTestId("new-sticky-submit").click();
  const made = await waitUntil(async () => (await stickiesOf(server)).find((s) => s.text === "Stuck here"));
  expect(made.on).toBe("mobile-app");
  const card = page.getByTestId(`sticky-${made.id}`);
  await expect(card).toHaveAttribute("data-on", "mobile-app");

  // Drag the box: the card moves by the same distance.
  const c0 = (await card.boundingBox())!;
  const n0 = await centre(page, "node-mobile-app");
  await page.mouse.move(n0.x, n0.y);
  await page.mouse.down();
  await page.mouse.move(n0.x + 40, n0.y + 90, { steps: 8 });
  await page.mouse.up();
  const n1 = await centre(page, "node-mobile-app");
  const dx = n1.x - n0.x;
  const dy = n1.y - n0.y;
  expect(Math.abs(dx)).toBeGreaterThan(20);
  await expect
    .poll(async () => {
      const c1 = (await card.boundingBox())!;
      return Math.abs(c1.x - c0.x - dx) < 3 && Math.abs(c1.y - c0.y - dy) < 3;
    })
    .toBe(true);

  // Edit in place.
  await card.hover();
  await page.getByTestId(`sticky-edit-btn-${made.id}`).click();
  await page.getByTestId(`sticky-edit-${made.id}-text`).fill("Stuck here, edited");
  await page.getByTestId(`sticky-edit-${made.id}-submit`).click({ timeout: 4000 });
  await expect(page.getByTestId(`sticky-${made.id}`)).toContainText("Stuck here, edited");
  await waitUntil(async () => (await stickiesOf(server)).some((s) => s.id === made.id && s.text === "Stuck here, edited"));

  // Delete asks first.
  await page.getByTestId(`sticky-${made.id}`).hover();
  await page.getByTestId(`sticky-delete-${made.id}`).click();
  await confirmDialog(page);
  await expect(page.getByTestId(`sticky-${made.id}`)).toHaveCount(0);
  await waitUntil(async () => !(await stickiesOf(server)).some((s) => s.id === made.id));
});

test("the keyboard list: Tab to a row, Enter focuses its sticky", async ({ page, server }) => {
  const id = await addViaApi(server, { text: "Keyboard sticky", x: 100, y: 100 });
  await openDiagram(page, KEY);
  await clickEmptyCanvas(page);
  const list = page.getByTestId("sticky-list");
  await expect(list).toBeVisible();
  const row = page.getByTestId(`sticky-row-${id}`);
  await expect(row).toContainText("Keyboard sticky");
  await row.getByRole("button").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId(`sticky-${id}`)).toBeFocused();
});

test("deleting the box leaves the sticky in place and free", async ({ page, server }) => {
  const id = await addViaApi(server, { text: "Outlives its box", x: 10, y: 10, on: "mobile-app" });
  await openDiagram(page, KEY);
  await expect(page.getByTestId(`sticky-${id}`)).toHaveAttribute("data-on", "mobile-app");
  const r = await fetch(`${server.url}api/elements/mobile-app`, { method: "DELETE" });
  expect(r.ok).toBe(true);
  await page.reload();
  await openDiagram(page, KEY);
  await expect(node(page, "mobile-app")).toHaveCount(0);
  const card = page.getByTestId(`sticky-${id}`);
  await expect(card).toContainText("Outlives its box");
  await expect(card).toHaveAttribute("data-on", "");
});

test.describe("a viewer", () => {
  test.use({ users: { list: ROLE_USERS } });
  test("sees stickies but cannot add or edit them", async ({ page, server }) => {
    const made = await callAs(server, "architect", "POST", `/diagrams/${KEY}/stickies`, { body: { text: "Look only", x: 50, y: 50 } });
    expect(made.status).toBeLessThan(300);
    await signIn(page, "viewer");
    await openDiagram(page, KEY);
    const card = page.getByTestId(`sticky-${made.json.id}`);
    await expect(card).toContainText("Look only");
    await card.hover();
    await expect(page.locator("[data-testid^=sticky-edit-btn-]")).toHaveCount(0);
    await expect(page.locator("[data-testid^=sticky-delete-]")).toHaveCount(0);
    await emptyRightClick(page);
    await expect(page.getByTestId("ctx-add-sticky")).toHaveCount(0);
  });
});

test("a sticky's Markdown links: javascript: is plain text, https is a safe link", async ({ page, server }) => {
  const id = await addViaApi(server, { text: "[x](javascript:alert(1)) and [ok](https://example.com)", x: 60, y: 60 });
  await openDiagram(page, KEY);
  const card = page.getByTestId(`sticky-${id}`);
  await expect(card).toContainText("[x](javascript:alert(1))".slice(0, 3));
  await expect(card.locator("a[href^='javascript' i]")).toHaveCount(0);
  const links = card.locator("a");
  await expect(links).toHaveCount(1);
  await expect(links).toHaveAttribute("href", "https://example.com/");
  expect(await links.getAttribute("rel")).toContain("noopener");
});

test("a sticky dropped inside a boundary but on no box stays free: the boundary is not something to stick to", async ({ page, server }) => {
  const id = await addViaApi(server, {
    text: "Inside the boundary",
    // Clear of the bars and the palette, which lie over the diagram: a note under them cannot be taken hold of.
    x: -100,
    y: -300,
  });
  const diagram = await (await fetch(`${server.url}api/diagrams/${KEY}`)).json();
  await openDiagram(page, KEY);
  const card = page.getByTestId(`sticky-${id}`);
  await expect(card).toHaveAttribute("data-on", "");
  const boundary = (await page.getByTestId("boundary").first().boundingBox())!;
  // The boxes and the straight lines between the centres of connected boxes, on screen.
  const boxes = new Map<string, { x: number; y: number; width: number; height: number }>();
  for (const n of diagram.nodes) {
    const b = await page.getByTestId(`node-${n.id}`).boundingBox();
    if (b) boxes.set(n.id, b);
  }
  const mid = (b: { x: number; y: number; width: number; height: number }) => ({
    x: b.x + b.width / 2,
    y: b.y + b.height / 2,
  });
  const segs = diagram.edges.flatMap((e: any) => (boxes.has(e.source) && boxes.has(e.target) ? [[mid(boxes.get(e.source)!), mid(boxes.get(e.target)!)]] : []));
  const toSeg = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  };
  const clearance = (p: { x: number; y: number }) => {
    let d = Infinity;
    for (const b of boxes.values()) d = Math.min(d, Math.max(b.x - p.x, p.x - b.x - b.width, b.y - p.y, p.y - b.y - b.height));
    for (const [a, b] of segs) d = Math.min(d, toSeg(p, a, b));
    return d;
  };
  // The point inside the boundary farthest from every box and line.
  let spot = { x: 0, y: 0 };
  let best = -Infinity;
  for (let fx = 0.05; fx < 0.96; fx += 0.03) {
    for (let fy = 0.1; fy < 0.92; fy += 0.03) {
      const p = {
        x: boundary.x + boundary.width * fx,
        y: boundary.y + boundary.height * fy,
      };
      const d = clearance(p);
      if (d > best) [best, spot] = [d, p];
    }
  }
  expect(best).toBeGreaterThan(30);
  const c = await centre(page, `sticky-${id}`);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(spot.x, spot.y, { steps: 10 });
  await page.mouse.up();
  const moved = await waitUntil(async () => {
    const s = (await stickiesOf(server)).find((x) => x.id === id);
    return s && s.x !== -100 ? s : null;
  });
  expect(moved.on).toBeUndefined();
  await expect(card).toHaveAttribute("data-on", "");
  await expect(page.getByTestId("toast-error")).toHaveCount(0);
});

test.describe("a file put in a sticky note while the person types on (Wave 16a)", () => {
  const sha = (b: Uint8Array | string) => crypto.createHash("sha256").update(b).digest("hex");

  /** Open the new sticky composer with `start` typed, and hold every upload until `release` is called. */
  async function composerWithHeldUpload(page: Page, start: string) {
    await openDiagram(page, KEY);
    await emptyRightClick(page);
    await page.getByTestId("ctx-add-sticky").click();
    const composer = page.getByTestId("canvas-sticky-composer");
    const text = composer.getByTestId("new-sticky-text");
    await text.fill(start);
    let release!: () => void;
    const held = new Promise<void>((done) => (release = done));
    const state = { uploads: 0 };
    await page.route("**/api/attachments", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      state.uploads++;
      await held;
      await route.continue();
    });
    return { composer, text, release: () => release(), uploading: () => waitUntil(async () => state.uploads === 1) };
  }

  /** Put the cursor at the end of the field and type there, as a person who goes on writing. */
  const typeAtEnd = async (page: Page, text: ReturnType<Page["getByTestId"]>, words: string) => {
    await text.evaluate((el: HTMLTextAreaElement) => {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    await page.keyboard.type(words);
  };

  test("a pasted image: what is typed while it uploads stays, and the image goes where it was pasted", async ({ page, server }) => {
    const { composer, text, release, uploading } = await composerWithHeldUpload(page, "Before the photo.");
    await text.evaluate((el: HTMLTextAreaElement, b64: string) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], "photo.png", { type: "image/png" }));
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, PNG.toString("base64"));
    await uploading();
    await typeAtEnd(page, text, " Typed while it uploads.");
    await expect(text).toHaveValue("Before the photo. Typed while it uploads.");
    release();
    const want = new RegExp(`^Before the photo\\.!\\[pasted-image-[0-9-]+\\.png\\]\\(attachment:${sha(PNG)}\\) Typed while it uploads\\.$`);
    await expect(text).toHaveValue(want);
    // The cursor stayed where the person was typing: more words go on at the end.
    await page.keyboard.type(" More.");
    await expect(text).toHaveValue(new RegExp(`${want.source.slice(0, -1)} More\\.$`));
    await composer.getByTestId("new-sticky-submit").click();
    const saved = await waitUntil(async () => (await stickiesOf(server)).find((s) => s.text.includes("More.")) ?? null);
    expect(saved.text).toMatch(new RegExp(`${want.source.slice(0, -1)} More\\.$`));
  });

  test("a file picked with the attach button: what is typed while it uploads stays, and the file goes where the cursor was", async ({ page, server }) => {
    const { composer, text, release, uploading } = await composerWithHeldUpload(page, "Before the file.");
    const runbook = "Restart the service.\n";
    const chooser = page.waitForEvent("filechooser");
    await composer.getByTestId("attach-button").click();
    await (await chooser).setFiles({ name: "runbook.txt", mimeType: "text/plain", buffer: Buffer.from(runbook) });
    await uploading();
    await typeAtEnd(page, text, " Typed while it uploads.");
    release();
    const want = `Before the file.[runbook.txt](attachment:${sha(runbook)}) Typed while it uploads.`;
    await expect(text).toHaveValue(want);
    await composer.getByTestId("new-sticky-submit").click();
    const saved = await waitUntil(async () => (await stickiesOf(server)).find((s) => s.text.includes("runbook.txt")) ?? null);
    expect(saved.text).toBe(want);
  });
});
