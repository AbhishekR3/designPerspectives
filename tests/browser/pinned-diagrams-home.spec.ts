/** The home page of a hub with pinned diagrams and "Last opened" (Wave 38b, HUB-03): the pictures of a project's pins and how many more there are, what was opened last over two projects, for each person, without what is gone and without a jump, and all of it in a small window. */

import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import type { Page } from "@playwright/test";
import { fixedKey } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { expect, plain, ROLE_USERS, sizeTo, testPassword, writeTestUsers, type TestUser } from "./fixtures.js";
import { call, group, lastOpened, mark, newest, openedKeys, openHome, openSearch, remembered, setPins } from "./searchHelpers.js";

/** The demo hub, whose projects have the pins that `pins` says and no others. `users`: sign-in on, one role for the whole hub. */
const test = plain.extend<{ pins: Record<string, string[]>; people: { list: TestUser[] } | null; hub: { url: string; root: string } }>({
  pins: [{}, { option: true }],
  people: [null, { option: true }],
  hub: async ({ pins, people }, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-pins-"));
    copyDemoHub(root);
    for (const id of ["payments", "onboarding", "catalog"]) setPins(path.join(root, id), pins[id] ?? []);
    if (people) writeTestUsers(root, people.list);
    const { app } = createHubApp(root, { keys: fixedKey("e2e-test-key") });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, root });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  },
});

/** Look at a diagram of a project of the hub until it is on screen and remembered. */
async function look(page: Page, project: string, key: string): Promise<void> {
  await page.evaluate(([p, k]) => (window.location.hash = `#/d/${k}?pr=${p}`), [project, key] as const);
  await expect.poll(() => newest(page)).toBe(key);
  await expect(page.getByTestId("canvas")).toBeVisible();
}

/** The home page as it is painted from its first picture on: the top and the foot of "Last opened" and the top of the projects, counted from the foot of the page's head (null: the row is not there). */
interface Painted {
  row: [number, number] | null;
  projects: number;
}

/** Write down every other picture of the home page from now on. `seen` gives the different ones, in their order. */
async function watchHome(page: Page): Promise<{ seen: () => Promise<Painted[]> }> {
  await page.evaluate(() => {
    const all: string[] = ((window as unknown as { painted: string[] }).painted = []);
    const look = () => {
      const [head, tools, row] = [".home-head", ".home-toolbar", ".last-opened"].map((q) => document.querySelector(q)?.getBoundingClientRect());
      if (head && tools) {
        const now = JSON.stringify({ row: row ? [row.top - head.bottom, row.bottom - head.bottom] : null, projects: tools.top - head.bottom });
        if (all.at(-1) !== now) all.push(now);
      }
      requestAnimationFrame(look);
    };
    look();
  });
  return { seen: () => page.evaluate(() => (window as unknown as { painted: string[] }).painted.map((p) => JSON.parse(p) as Painted)) };
}

/** Hold back what the server says of the diagrams opened last, until `go`. */
async function holdBack(page: Page): Promise<{ asked: Promise<unknown>; go: () => void }> {
  let go!: () => void;
  const held = new Promise<void>((r) => (go = r));
  await page.route("**/api/home/diagrams?*", async (route) => {
    await held;
    await route.continue();
  });
  return { asked: page.waitForRequest("**/api/home/diagrams?*"), go };
}

/** How far the tops of these are apart, and how many there are. */
const rowsOf = (page: Page, css: string) =>
  page.locator(css).evaluateAll((all) => {
    const tops = all.map((el) => el.getBoundingClientRect().top);
    return { count: all.length, apart: Math.max(...tops) - Math.min(...tops) };
  });

test.describe("the home page of a hub", () => {
  test.describe("pictures of the pinned diagrams", () => {
    const PINS = ["landscape", "context-payments", "containers-payments"];
    test.use({ pins: { payments: PINS } });

    test("each opens its diagram; a card with no pin has no such part", async ({ page, hub }) => {
      await page.goto(`${hub.url}#/home`);
      const pins = page.getByTestId("pins-payments");
      await expect(pins.getByRole("link")).toHaveCount(PINS.length);
      await expect(pins).toHaveAccessibleName("Pinned diagrams of Payments");
      await expect(page.locator('[data-testid^="pins-onboarding"]')).toHaveCount(0);
      await expect(page.getByText(/^\d+ more$/)).toHaveCount(0);
      // Each has its title as its name, and a picture with boxes in it (or the icon of its level).
      const link = page.getByTestId("pins-payments-containers-payments");
      await expect(link).toHaveAccessibleName("Payments — containers");
      expect(await link.locator("svg.thumb rect").count()).toBeGreaterThan(1);
      await link.click();
      await expect(page).toHaveURL(/#\/d\/containers-payments\?pr=payments$/);
      await expect(page.getByTestId("node-payments-api")).toBeVisible();
      await expect(mark(page, "containers-payments")).toBeVisible();
      await page.goBack();
      // By keyboard: the pictures are links after the buttons of the card.
      await page.getByTestId("project-settings-payments").focus();
      await page.keyboard.press("Tab");
      await expect(pins.getByRole("link").first()).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/#\/d\/landscape\?pr=payments$/);
    });

    test("three show, and how many more are pinned", async ({ page, hub }) => {
      const flow = await call(hub.url, "POST", "/flows", { title: "Pay" }, { "X-DP-Project": "payments" });
      const code = await call(hub.url, "PATCH", "/elements/payments-api", { codePaths: ["src"] }, { "X-DP-Project": "payments" });
      expect(code).toBeTruthy();
      for (const key of [flow.key as string, "components-payments-api", "code-payments-api"]) await call(hub.url, "PUT", `/diagrams/${key}/pin`, { pinned: true }, { "X-DP-Project": "payments" });
      await page.goto(`${hub.url}#/home`);
      await expect(page.getByTestId("pins-payments").getByRole("link")).toHaveCount(3);
      await expect(page.getByText("3 more", { exact: true })).toBeVisible();
      // Beside each other, however narrow the card is.
      for (const width of [1600, 1280, 1024]) {
        await sizeTo(page, width, 800);
        expect(await rowsOf(page, '[data-testid="pins-payments"] .d-pic'), String(width)).toEqual({ count: 3, apart: 0 });
      }
    });
  });

  test("a project whose files name a diagram with half of a character pair does not take the page of all projects down", async ({ page, hub }) => {
    const file = path.join(hub.root, "payments", "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf-8")) as { model: { softwareSystems: { id: string; name: string }[] } };
    ws.model.softwareSystems.push({ id: "half-\ud83d", name: "Half a sign" });
    fs.writeFileSync(file, JSON.stringify(ws, null, 2));
    setPins(path.join(hub.root, "payments"), ["context-half-\ud83d"]);
    await page.goto(`${hub.url}#/home`);
    await expect(page.getByTestId("project-onboarding")).toBeVisible();
    await expect(page.getByTestId("pins-payments").getByRole("link")).toHaveAccessibleName("Half a sign — context");
    await page.evaluate(() => (window.location.hash = "#/d/landscape?pr=payments"));
    await expect(page.getByTestId("canvas")).toBeVisible();
    await openSearch(page, "half a sign");
    await expect(group(page, "exact").getByRole("option")).toHaveCount(1);
    await expect(group(page, "exact").getByRole("option")).toHaveAttribute("aria-selected", "true");
  });

  test("“Last opened” has what was opened in two projects, newest first, and leads there; on a first visit there is nothing and nothing is asked", async ({ page, hub }) => {
    const asked: string[] = [];
    page.on("request", (r) => r.url().includes("/api/home/diagrams") && asked.push(r.url()));
    await page.goto(`${hub.url}#/home`);
    await expect(page.getByTestId("project-payments")).toBeVisible();
    await expect(lastOpened(page)).toHaveCount(0);
    expect(asked).toEqual([]);

    await look(page, "payments", "containers-payments");
    await look(page, "onboarding", "context-onboarding");
    await look(page, "payments", "landscape");
    await look(page, "payments", "containers-payments");
    await openHome(page);
    await expect(lastOpened(page)).toBeVisible();
    expect(await openedKeys(page)).toEqual(["containers-payments", "landscape", "context-onboarding"]);
    await expect(lastOpened(page).getByRole("heading", { name: "Last opened" })).toBeVisible();
    // In a hub each says whose it is.
    await expect(page.getByTestId("last-opened-context-onboarding")).toContainText("Customer onboarding");
    await page.getByTestId("last-opened-context-onboarding").click();
    await expect(page).toHaveURL(/#\/d\/context-onboarding\?pr=onboarding$/);
    await expect.poll(() => newest(page)).toBe("context-onboarding");
    await openHome(page);
    // It was looked at again, so it is the first now.
    await expect.poll(() => openedKeys(page)).toEqual(["context-onboarding", "containers-payments", "landscape"]);
  });

  test("a diagram that is deleted goes from the row and from the browser's list; those of a project that cannot be read stay remembered and come back", async ({ page, hub }) => {
    const { id } = await call(hub.url, "POST", "/elements", { kind: "softwareSystem", name: "Short lived" }, { "X-DP-Project": "payments" });
    await page.goto(`${hub.url}#/home`);
    await look(page, "payments", "landscape");
    await look(page, "payments", `context-${id}`);
    await look(page, "onboarding", "containers-onboarding");
    await openHome(page);
    await expect(page.getByTestId(`last-opened-context-${id}`)).toBeVisible();

    await call(hub.url, "DELETE", `/elements/${id}`, undefined, { "X-DP-Project": "payments" });
    const file = path.join(hub.root, "onboarding", "architecture", "workspace.json");
    const good = fs.readFileSync(file, "utf-8");
    fs.writeFileSync(file, "{ not a model");
    await page.reload();
    await expect.poll(() => openedKeys(page)).toEqual(["landscape"]);
    // It is gone without a word, and the browser forgot it; what could not be asked about is kept.
    const kept = async () =>
      Object.values(await remembered(page))
        .flat()
        .sort();
    await expect.poll(kept).toEqual(["containers-onboarding", "landscape"]);
    await expect(page.locator(".toast.error, .toast.warn")).toHaveCount(0);
    fs.writeFileSync(file, good);
    await page.reload();
    await expect.poll(() => openedKeys(page)).toEqual(["containers-onboarding", "landscape"]);
  });

  test("an answer that does not come takes nothing out of the browser's list, and the page is there all the same", async ({ page, hub }) => {
    await page.goto(`${hub.url}#/home`);
    await look(page, "payments", "landscape");
    const failed = page.waitForResponse((r) => r.url().includes("/api/home/diagrams"));
    await page.route("**/api/home/diagrams?*", (route) => route.fulfill({ status: 500, json: { detail: "Busy." } }));
    await openHome(page);
    await failed;
    await expect(page.getByTestId("project-payments")).toBeVisible();
    await expect(lastOpened(page)).toHaveCount(0);
    expect(Object.values(await remembered(page))).toEqual([["landscape"]]);
    await page.unroute("**/api/home/diagrams?*");
    await page.reload();
    await expect(page.getByTestId("last-opened-landscape")).toBeVisible();
  });

  test("the row stands above the projects with its room kept free, and nothing on the page moves when it comes", async ({ page, hub }) => {
    await page.goto(`${hub.url}#/home`);
    await look(page, "payments", "landscape");
    const answer = await holdBack(page);
    const home = await watchHome(page);
    await openHome(page);
    await answer.asked;
    await expect(page.getByTestId("project-payments").locator("svg.thumb")).toBeVisible();
    const places = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('.home-head, .home-toolbar, [data-testid^="project-"], [data-testid="home-attention"], [data-testid="home-shared"]')].map((el) => {
          const r = el.getBoundingClientRect();
          return [el.getAttribute("data-testid") ?? el.className, r.x, r.y, r.width, r.height];
        }),
      );
    const before = await places();
    expect(before.length).toBeGreaterThan(5);
    await expect(lastOpened(page).locator("a")).toHaveCount(0);
    answer.go();
    await expect(lastOpened(page).locator("a")).toHaveCount(1);
    expect(await places()).toEqual(before);
    // From the first picture of the page on, and not only since the server was asked.
    await expect.poll(async () => (await home.seen()).length).toBeGreaterThan(0);
    const seen = await home.seen();
    expect(seen).toEqual([{ row: [expect.any(Number), expect.any(Number)], projects: expect.any(Number) }]);
    const { row, projects } = seen[0]!;
    expect(row![0]).toBeGreaterThanOrEqual(0);
    expect(row![1] - row![0]).toBeGreaterThan(100);
    expect(projects).toBeGreaterThanOrEqual(row![1]);
  });

  test("when none of the diagrams is there any more, their room closes once and with its heading: the projects stand where they do on a first visit", async ({ page, hub }) => {
    await page.goto(`${hub.url}#/home`);
    await expect(page.getByTestId("project-payments")).toBeVisible();
    const first = await watchHome(page);
    await expect.poll(first.seen).toHaveLength(1);
    const bare = (await first.seen())[0]!;
    expect(bare.row).toBeNull();
    const ids: string[] = [];
    for (const [project, name] of [
      ["payments", "Short lived"],
      ["onboarding", "Not for long"],
    ] as const) {
      const { id } = await call(hub.url, "POST", "/elements", { kind: "softwareSystem", name }, { "X-DP-Project": project });
      await look(page, project, `context-${id}`);
      ids.push(id as string);
    }
    for (const [i, project] of ["payments", "onboarding"].entries()) await call(hub.url, "DELETE", `/elements/${ids[i]}`, undefined, { "X-DP-Project": project });
    const answer = await holdBack(page);
    const home = await watchHome(page);
    await openHome(page);
    await answer.asked;
    // Until the server says so nobody knows that they are gone.
    await expect(lastOpened(page).getByRole("heading", { name: "Last opened" })).toBeVisible();
    await expect.poll(home.seen).toHaveLength(1);
    answer.go();
    await expect(lastOpened(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Last opened" })).toHaveCount(0);
    await expect.poll(async () => Object.values(await remembered(page)).flat()).toEqual([]);
    await expect.poll(home.seen).toHaveLength(2);
    const [open, closed] = (await home.seen()) as [Painted, Painted];
    expect(open.row).not.toBeNull();
    expect(open.projects).toBeGreaterThan(bare.projects + 100);
    expect(closed).toEqual(bare);
    await expect(page.locator(".toast.error, .toast.warn")).toHaveCount(0);
  });

  test("the row stays one row at every width: as many as stand beside each other, the newest first, and the same room before they come", async ({ page, hub }) => {
    const keys = ["landscape", "context-payments", "containers-payments", "components-payments-api"];
    await page.goto(`${hub.url}#/home`);
    await look(page, "onboarding", "landscape");
    await look(page, "onboarding", "context-onboarding");
    await look(page, "onboarding", "containers-onboarding");
    for (const key of keys) await look(page, "payments", key);
    const newestFirst = [...keys].reverse().concat("containers-onboarding", "context-onboarding", "landscape");
    const counts: number[] = [];
    for (const width of [1720, 1280, 1024]) {
      await page.evaluate(() => (window.location.hash = "#/catalog"));
      await expect(page.getByTestId("home-page")).toHaveCount(0);
      await sizeTo(page, width, 800);
      const answer = await holdBack(page);
      await openHome(page);
      await answer.asked;
      const room = await rowsOf(page, ".last-opened .d-pic");
      expect(room.apart, String(width)).toBe(0);
      const before = await lastOpened(page).boundingBox();
      answer.go();
      await expect(lastOpened(page).getByRole("link").first()).toBeVisible();
      expect(await rowsOf(page, ".last-opened a.d-pic"), String(width)).toEqual(room);
      expect(await lastOpened(page).boundingBox(), String(width)).toEqual(before);
      expect(await openedKeys(page), String(width)).toEqual(newestFirst.slice(0, room.count));
      counts.push(room.count);
      await page.unrouteAll({ behavior: "wait" });
    }
    // The widths are far enough apart to show different numbers, and the last one does not show all.
    const [wide, , narrow] = counts as [number, number, number];
    expect(wide).toBeGreaterThan(narrow);
    expect(narrow).toBeGreaterThan(1);
  });

  test.describe("with people who sign in", () => {
    test.use({ people: { list: ROLE_USERS } });

    /** Sign in on the page, wherever it is. */
    async function enter(page: Page, name: string): Promise<void> {
      await page.getByTestId("sign-in-name").fill(name);
      await page.getByTestId("sign-in-password").fill(testPassword(name));
      await page.getByTestId("sign-in-submit").click();
      await expect(page.getByTestId("home-page")).toBeVisible();
    }

    test("somebody else in the same browser sees nothing of what the first person opened, and the first finds it again", async ({ page, hub }) => {
      const leave = async () => {
        await page.request.post(`${hub.url}api/logout`, { headers: { "Content-Type": "application/json" }, data: {} });
        await page.goto(`${hub.url}#/home`);
        await page.reload();
      };
      await page.goto(`${hub.url}#/home`);
      await enter(page, "architect");
      await look(page, "payments", "containers-payments");
      await openHome(page);
      await expect(page.getByTestId("last-opened-containers-payments")).toBeVisible();
      await leave();
      await enter(page, "engineer");
      await expect(page.getByTestId("project-payments")).toBeVisible();
      await expect(lastOpened(page)).toHaveCount(0);
      await look(page, "payments", "landscape");
      await openSearch(page);
      await expect(group(page, "recent")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await leave();
      await enter(page, "architect");
      await expect.poll(() => openedKeys(page)).toEqual(["containers-payments"]);
    });
  });

  for (const scheme of ["dark", "light"] as const)
    test.describe(`in a small window (${scheme})`, () => {
      test.use({ pins: { payments: ["landscape", "context-payments", "containers-payments"], onboarding: ["containers-onboarding"] } });
      test("nothing is cut off: every picture and title is inside its card and the window", async ({ page, hub }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(`${hub.url}#/home`);
        await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
        await look(page, "payments", "containers-payments");
        await look(page, "onboarding", "containers-onboarding");
        await sizeTo(page, 1024, 700);
        await openHome(page);
        await expect(lastOpened(page)).toBeVisible();
        const out = await page.evaluate(() =>
          [...document.querySelectorAll(".d-pic")].flatMap((a) => {
            const inside = (a.closest(".p-card-wrap") ?? a.closest("section"))!.getBoundingClientRect();
            const title = a.querySelector<HTMLElement>(".d-pic-title")!;
            const bad = [a, ...a.children].some((el) => {
              const r = el.getBoundingClientRect();
              return r.left < inside.left - 0.5 || r.right > inside.right + 0.5 || r.top < inside.top - 0.5 || r.bottom > inside.bottom + 0.5 || r.width < 1 || r.right > window.innerWidth;
            });
            return bad || title.scrollHeight > title.clientHeight + 1 ? [title.textContent] : [];
          }),
        );
        expect(out).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
        // The last picture can be scrolled to and pressed.
        await page.getByTestId("last-opened-containers-payments").click();
        await expect(page).toHaveURL(/containers-payments\?pr=payments/);
      });
    });
});
