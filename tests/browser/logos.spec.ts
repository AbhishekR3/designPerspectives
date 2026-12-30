/** The logos of technologies (MOD-23): each can be seen on what is behind it in both themes; where they show, never without the name and never named twice; that nothing moves when they come and nothing is missing when they do not; the list of known technologies with the keyboard and the mouse; and the logos in a downloaded picture. */

import fs from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { LOGOS, type LogoDrawings } from "../../src/shared/logos.js";
import { logoAddress, logoForm, TILE } from "../../ui/src/common/logoPicture.js";
import { DRAWINGS_FILE } from "../../scripts/make-logos.js";
import { api, expect, node, openDiagram, sizeTo, test } from "./fixtures.js";
import { differentPixels, logoAddressesIn, logosIn, readSvg, take } from "./pictureHelpers.js";
import { cell, DIAGRAM, edit, elementOf, openPage, send } from "./tablesHelpers.js";

const PAY = "components-payments-service";
const FILE = "**/assets/logos.json";

// ---------------------------------------------------------------- each logo can be seen

/** What a logo stands on in the app at the hardest: the ground of the boxes and panels that is nearest to the middle in each theme. */
const GROUND = { dark: "#24282e", light: "#eceef1" } as const;

test("each logo can be seen in both themes: the parts that make its shape have a contrast of 3 to 1 to what is behind them", async ({ page }) => {
  const drawings = JSON.parse(fs.readFileSync(DRAWINGS_FILE, "utf8")) as LogoDrawings;
  const all = (["dark", "light"] as const).flatMap((theme) =>
    LOGOS.flatMap(({ id, needs }) =>
      // On the ground of the theme, and on a colour that somebody set, where it always has a tile.
      [false, true].map((onFill) => {
        const form = logoForm(needs, theme, onFill);
        return { what: `${id}, ${theme}${onFill ? ", on a tile" : ""}`, src: logoAddress(drawings[id]!, form), tile: form.tile, ground: form.tile ? TILE[form.tone] : GROUND[theme] };
      }),
    ),
  );
  expect(all.length).toBeGreaterThan(1600);
  const unseen = await page.evaluate(async (all) => {
    type Reach = Record<"left" | "right" | "top" | "bottom", number>;
    const SIZE = 80;
    const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    const light = (r: number, g: number, b: number) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const unseen: string[] = [];
    for (const { what, src, tile, ground } of all) {
      const img = new Image();
      img.src = src;
      await img.decode();
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(ground.slice(i, i + 2), 16)) as [number, number, number];
      const behind = light(r, g, b);
      ctx.clearRect(0, 0, SIZE, SIZE);
      ctx.drawImage(img, 0, 0, SIZE, SIZE);
      const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
      const [seen, faint]: [number[], number[]] = [[], []];
      /** From where to where the logo reaches, and what of it is seen. */
      const [whole, part] = [0, 0].map(() => ({ left: SIZE, right: 0, top: SIZE, bottom: 0 })) as [Reach, Reach];
      const reach = (o: Reach, x: number, y: number) => Object.assign(o, { left: Math.min(o.left, x), right: Math.max(o.right, x), top: Math.min(o.top, y), bottom: Math.max(o.bottom, y) });
      // What has the colour of the tile is the tile.
      for (let y = 0; y < SIZE; y++)
        for (let x = 0; x < SIZE; x++) {
          const i = 4 * (y * SIZE + x);
          const a = data[i + 3]! / 255;
          if (a < 0.5 || (tile && Math.abs(data[i]! - r) + Math.abs(data[i + 1]! - g) + Math.abs(data[i + 2]! - b) < 6)) continue;
          const at = light(data[i]! * a + r * (1 - a), data[i + 1]! * a + g * (1 - a), data[i + 2]! * a + b * (1 - a));
          reach(whole, x, y);
          if (contrast(at, behind) < 3) faint.push(at);
          else {
            seen.push(at);
            reach(part, x, y);
          }
        }
      const share = seen.length / Math.max(1, seen.length + faint.length);
      const [wide, high] = [(part.right - part.left + 1) / (whole.right - whole.left + 1), (part.bottom - part.top + 1) / (whole.bottom - whole.top + 1)];
      // Half of the logo is seen; or less of it, all over the logo; or it is a sign on a plaque, where the plaque may be faint and the sign is not.
      const best = seen.sort((x, y) => contrast(y, behind) - contrast(x, behind))[seen.length >> 2] ?? behind;
      const plaque = faint.sort((x, y) => x - y)[faint.length >> 1] ?? behind;
      const sign = share >= 0.08 && contrast(best, plaque) >= 3 && Math.max(wide, high) >= 0.5;
      if (!(share >= 0.5 || (share >= 0.3 && wide >= 0.6 && high >= 0.6) || sign)) unseen.push(`${what}: ${share.toFixed(2)} of it`);
    }
    return unseen;
  }, all);
  expect(unseen).toEqual([]);
});

// ---------------------------------------------------------------- where they show

test("a logo stands before each technology that has one: on a line, in the overlay and its key, in the panel, in both tables and in the search", async ({ page }) => {
  await openDiagram(page, PAY);
  // A name keeps its logo when it is one of several, and what has none keeps the sign for a technology.
  const label = page.getByTestId("edge-event-publisher--payment-events");
  expect(await logosIn(label)).toEqual(["Kafka", "JSON"]);
  await expect(label.locator(".edge-tech")).toHaveText("Kafka, JSON");
  await expect(label.locator(".edge-tech > svg")).toHaveCount(0);
  const plain = page.getByTestId("edge-payment-validator--mainframe-banking-system");
  await expect(plain.locator(".edge-tech > svg")).toHaveCount(1);
  await expect(plain.locator(".tech-logo")).toHaveCount(0);

  await page.getByTestId("dock-tech").click();
  await page.getByTestId("overlay-@tech").click();
  expect(await logosIn(page.getByTestId("chip-Redis"))).toEqual(["Redis"]);
  await expect(page.getByTestId("chip-KafkaJS").locator(".tech-logo")).toHaveCount(0);
  expect(await logosIn(page.getByTestId("badge-single-page-application"))).toEqual(["JavaScript", "Angular"]);
  await page.getByTestId("key-toggle").click();
  await expect(page.getByTestId("key-row-overlay-Redis").locator("svg image")).toHaveAttribute("href", /^data:image\/svg\+xml,/);
  await expect(page.getByTestId("key-row-overlay-KafkaJS").locator("svg image")).toHaveCount(0);
  await page.getByTestId("key-toggle").click();

  await node(page, "session-cache").click();
  const field = page.getByTestId("field-technology");
  expect(await logosIn(field)).toEqual(["Redis"]);
  await expect(field.locator(".chip")).toHaveAccessibleName("");
  await expect(field.getByRole("img")).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("search-input").fill("session cache");
  expect(await logosIn(page.getByTestId("result-session-cache"))).toEqual(["Redis"]);
  await expect(page.getByTestId("result-session-cache")).toContainText("Container · Redis");
  await page.keyboard.press("Escape");

  await openPage(page, "model");
  expect(await logosIn(cell(page, "technology", "single-page-application"))).toEqual(["JavaScript", "Angular"]);
  await expect(cell(page, "technology", "single-page-application")).toContainText("JavaScript, Angular");
  await openPage(page, "model/technologies");
  const names = page.getByTestId("model-table").locator("tbody tr");
  expect(await logosIn(names.filter({ hasText: "Spring MVC Rest Controller" }))).toEqual(["Spring"]);
  await expect(names.filter({ hasText: "ISO 20022" }).locator(".tech-logo")).toHaveCount(0);
});

test("in a box the logos stand before the technologies near and in the middle, larger there, and far there is only the name", async ({ page }) => {
  await openDiagram(page, "containers-internet-banking-system");
  const line = node(page, "single-page-application").locator(".c4-type");
  const at = async (level: string) => {
    await page.locator(".canvas[data-detail]").evaluate((e: HTMLElement, level) => (e.dataset.detail = level), level);
    return line.evaluate((e) => {
      const zoom = e.getBoundingClientRect().height / (e as HTMLElement).offsetHeight;
      const of = (part: Element) => part.getBoundingClientRect().height / zoom;
      return { logos: [...e.querySelectorAll("img")].map(of), letters: parseFloat(getComputedStyle(e).fontSize), clipped: getComputedStyle(e).clipPath !== "none" };
    });
  };
  const near = await at("near");
  expect(await logosIn(line)).toEqual(["JavaScript", "Angular"]);
  await expect(line).toHaveText("Container · JavaScript, Angular");
  const middle = await at("middle");
  expect(await logosIn(line)).toEqual(["JavaScript", "Angular"]);
  for (const { logos, letters } of [near, middle]) for (const h of logos) expect(h / letters).toBeCloseTo(1.35, 1);
  expect(near.logos[0]).toBeGreaterThan(11.5);
  expect(near.logos[0]).toBeLessThan(14.5);
  expect(middle.logos[0]).toBeGreaterThan(near.logos[0]!);
  expect((await at("far")).clipped).toBe(true);
});

test("a box with more technologies than it has room for: the names end in dots, and no logo is cut through", async ({ page, server }) => {
  await send(server, "PATCH", "/elements/session-cache", { technology: ["Redis", "PostgreSQL", "Kubernetes", "Terraform", "Snowflake", "Databricks", "Elasticsearch"] });
  await page.reload();
  await openDiagram(page, "containers-internet-banking-system");
  const line = node(page, "session-cache").locator(".c4-type");
  for (const level of ["near", "middle"]) {
    await page.locator(".canvas[data-detail]").evaluate((e: HTMLElement, level) => (e.dataset.detail = level), level);
    expect(await logosIn(line)).toEqual(["Redis", "PostgreSQL", "Kubernetes", "Terraform", "Snowflake", "Databricks", "Elasticsearch"]);
    expect(await line.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
    // Left out by the browser with the names behind the dots, or whole: what is at the right end of each logo that begins inside is the logo itself.
    const halves = await line.evaluate((e) => {
      const end = e.getBoundingClientRect().right;
      return [...e.querySelectorAll("img")].filter((i) => {
        const r = i.getBoundingClientRect();
        return r.left < end && r.right > end && document.elementFromPoint((r.left + end) / 2, (r.top + r.bottom) / 2) === i;
      }).length;
    });
    expect(halves, level).toBe(0);
  }
});

test("a technology that is typed gets its logo at once, also with a version behind it, and several selected boxes have them too", async ({ page }) => {
  await openDiagram(page, DIAGRAM);
  await node(page, "session-cache").click();
  const input = page.getByTestId("field-technology-input");
  const field = page.getByTestId("field-technology");
  for (const [i, typed] of ["postgres 16", "Our own store"].entries()) {
    await input.fill(typed);
    await input.press("Enter");
    await expect(field.locator(".chip")).toHaveCount(2 + i);
  }
  expect(await logosIn(field)).toEqual(["Redis", "postgres"]);
  await node(page, "database").click({ modifiers: ["Shift"] });
  expect(await logosIn(page.getByTestId("multi-technology-chip-postgres 16"))).toEqual(["postgres"]);
});

test("on a colour that an overlay gives, and in a tag, a logo stands on a tile; the theme changes its form", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openDiagram(page, PAY);
  await node(page, "single-page-application").click();
  const src = async (of: Locator) => decodeURIComponent((await of.locator("img.tech-logo").first().getAttribute("src"))!);
  const inTag = page.getByTestId("field-technology");
  await logosIn(inTag);
  expect(await src(inTag)).toContain(`fill="${TILE.light}"`);
  const label = page.getByTestId("edge-event-publisher--payment-events");
  // Black on light, and white on dark.
  const black = await src(label);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const white = await src(label);
  expect(white).not.toBe(black);
  expect(white).toContain('fill="#fff"');
  expect(await src(inTag)).toContain(`fill="${TILE.dark}"`);
});

test("in a box a logo stands on the box, and on a tile where an overlay or a person gave it a colour", async ({ page, server }) => {
  await openDiagram(page, PAY);
  const line = node(page, "single-page-application").locator(".c4-type");
  const tiles = async () => {
    await logosIn(line);
    return line.locator("img").evaluateAll((all, tile) => all.map((i) => decodeURIComponent(i.getAttribute("src")!).includes(`fill="${tile}"`)), TILE.dark);
  };
  expect(await tiles()).toEqual([false, false]);
  await page.getByTestId("dock-tech").click();
  await page.getByTestId("overlay-@tech").click();
  await expect(page.getByTestId("badge-single-page-application")).toBeVisible();
  expect(await tiles()).toEqual([true, true]);
  await page.getByTestId("overlay-@tech").click();
  await expect(page.getByTestId("badge-single-page-application")).toHaveCount(0);
  expect(await tiles()).toEqual([false, false]);
  await send(server, "PUT", "/styles/single-page-application", { fill: "#ffcc00" });
  await page.reload();
  await openDiagram(page, PAY);
  expect(await tiles()).toEqual([true, true]);
});

// ---------------------------------------------------------------- nothing moves

test("the page shows the names at once, nothing moves when the logos come, and each stays when they do not", async ({ page }) => {
  let give: (() => void) | null = null;
  const asked: string[] = [];
  await page.route(FILE, async (route) => {
    asked.push(route.request().url());
    await new Promise<void>((done) => (give = done));
    await route.continue();
  });
  await page.reload();
  await openDiagram(page, PAY);
  const label = page.getByTestId("edge-event-publisher--payment-events");
  await expect(label).toContainText("Kafka, JSON");
  await expect(label.locator("span.tech-logo")).toHaveCount(2);
  const places = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".edge-label, .edge-label *, .react-flow__node, path.react-flow__edge-path")].map((e) => {
        const { x, y, width, height } = e.getBoundingClientRect();
        return [e.classList[0] ?? "", x, y, width, height].join(" ");
      }),
    );
  const before = await places();
  expect(before.filter((p) => p.startsWith("tech-logo")).length).toBeGreaterThan(2);
  await expect.poll(() => give !== null).toBe(true);
  give!();
  await logosIn(label);
  expect(await places()).toEqual(before);
  // One file for the whole page.
  expect(asked).toHaveLength(1);

  await page.unroute(FILE);
  await page.route(FILE, (route) => route.abort());
  await page.reload();
  await openDiagram(page, PAY);
  await expect(label).toContainText("Kafka, JSON");
  expect(await places()).toEqual(before);
  await expect(page.getByTestId("error")).toHaveCount(0);
});

test("a page without a technology asks for no logos", async ({ page, server }) => {
  const asked: string[] = [];
  page.on("request", (r) => /logos/.test(r.url()) && asked.push(r.url()));
  await page.goto(`${server.url}#/d/landscape?p=decisions`);
  await page.reload();
  await expect(page.getByTestId("decisions-page")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(asked).toEqual([]);
});

// ---------------------------------------------------------------- the list of known technologies

test.describe("the list below the Technology field", () => {
  const list = (page: Page) => page.getByTestId("field-technology-input-list");
  const technologies = async (server: Parameters<typeof api>[0], id: string) => (await elementOf(server, id)).technologies;

  test("offers the known ones that hold what is typed, each with its logo, and the keyboard picks one", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    await node(page, "session-cache").click();
    const input = page.getByTestId("field-technology-input");
    await input.focus();
    await expect(list(page)).toHaveCount(0);
    await expect(input).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.type("spring");
    await expect(input).toHaveAttribute("aria-expanded", "true");
    const options = list(page).getByRole("option");
    // Those of dP and of this model, then the others with a logo.
    const names = await options.allTextContents();
    expect(names.slice(0, 6)).toEqual(["Spring MVC", "Spring MVC Rest Controller", "Spring Bean", "Spring Boot", "Spring", "Spring Framework"]);
    expect(names).toContain("Spring Cloud Gateway");
    expect(await logosIn(list(page))).toHaveLength(names.length);
    // The arrows go through the list, and from its ends back to the field.
    await page.keyboard.press("ArrowDown");
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    await expect(input).toHaveAttribute("aria-activedescendant", (await options.first().getAttribute("id"))!);
    await page.keyboard.press("ArrowUp");
    await expect(list(page).locator('[aria-selected="true"]')).toHaveCount(0);
    await page.keyboard.press("ArrowUp");
    await expect(options.last()).toHaveAttribute("aria-selected", "true");
    await expect(input).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => technologies(server, "session-cache")).toEqual(["Redis", names.at(-1)]);
    await expect(input).toHaveValue("");
    await expect(input).toBeFocused();
    await expect(list(page)).toHaveCount(0);
  });

  test("offers the services of the clouds that nobody used yet, by any name of the cloud", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    await node(page, "session-cache").click();
    const input = page.getByTestId("field-technology-input");
    const option = (name: string) => list(page).getByRole("option", { name, exact: true });
    await input.fill("azure");
    for (const name of ["Azure Functions", "Azure Event Hubs", "Azure Kubernetes Service", "Azure Cosmos DB"]) await expect(option(name).locator("img.tech-logo"), name).toHaveCount(1);
    await input.fill("databricks");
    await expect(option("Databricks").locator("img.tech-logo")).toHaveCount(1);
    await input.fill("aws ec");
    await option("Amazon EC2").click();
    await expect.poll(() => technologies(server, "session-cache")).toEqual(["Redis", "Amazon EC2"]);
  });

  test("what is typed counts: Enter and leaving the field add it as it is, and Escape closes the list and nothing else", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    await node(page, "session-cache").click();
    const input = page.getByTestId("field-technology-input");
    await input.pressSequentially("Spring");
    await expect(list(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list(page)).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("Spring");
    await expect(page.getByTestId("field-technology")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect.poll(() => technologies(server, "session-cache")).toEqual(["Redis", "Spring"]);
    await input.pressSequentially("Kafk");
    await page.keyboard.press("Tab");
    await expect.poll(() => technologies(server, "session-cache")).toEqual(["Redis", "Spring", "Kafk"]);
    await expect(list(page)).toHaveCount(0);
  });

  test("a click on a name adds it and not what was typed, and the names that are there already are not offered", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    await node(page, "session-cache").click();
    const input = page.getByTestId("field-technology-input");
    await input.click();
    await expect(list(page)).toBeVisible();
    await expect(list(page).getByRole("option", { name: "Redis", exact: true })).toHaveCount(0);
    await page.keyboard.type("moNGo");
    await list(page).getByRole("option", { name: "MongoDB", exact: true }).click();
    await expect.poll(() => technologies(server, "session-cache")).toEqual(["Redis", "MongoDB"]);
    await expect(input).toBeFocused();
  });

  test("a press on the list beside its names leaves the field as it is: nothing half typed is stored", async ({ page, server }) => {
    await openDiagram(page, DIAGRAM);
    await node(page, "session-cache").click();
    const input = page.getByTestId("field-technology-input");
    await input.pressSequentially("Kaf");
    await expect(list(page).getByRole("option").first()).toBeVisible();
    const [around, first] = [(await list(page).boundingBox())!, (await list(page).getByRole("option").first().boundingBox())!];
    // Above the first name, inside the list.
    const at = { x: around.x + around.width / 2, y: (around.y + first.y) / 2 };
    expect(first.y - around.y).toBeGreaterThan(1);
    await page.mouse.click(at.x, at.y);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("Kaf");
    await expect(list(page)).toBeVisible();
    expect(await technologies(server, "session-cache")).toEqual(["Redis"]);
    await list(page).getByRole("option").first().click();
    await expect.poll(() => technologies(server, "session-cache")).toHaveLength(2);
    expect(await technologies(server, "session-cache")).not.toContain("Kaf");
  });

  test("in a table it is not cut off, stays inside a small window, and its Escape leaves the page and the cell open", async ({ page, server }) => {
    await sizeTo(page, 1024, 700);
    await openPage(page, "model");
    for (const id of ["single-page-application", "store-uploader"]) {
      const input = await edit(page, "technology", id);
      await page.keyboard.type("a");
      const names = page.getByTestId(`model-technology-${id}-field-input-list`);
      await expect(names).toBeInViewport({ ratio: 1 });
      // The whole of it is on top: nothing lies over its corners.
      expect(
        await names.evaluate((e) => {
          const { left, right, top, bottom } = e.getBoundingClientRect();
          return [
            [left + 4, top + 4],
            [right - 4, top + 4],
            [left + 4, bottom - 4],
            [right - 20, bottom - 4],
          ].map(([x, y]) => e.contains(document.elementFromPoint(x!, y!)));
        }),
      ).toEqual([true, true, true, true]);
      await page.keyboard.press("Escape");
      await expect(names).toHaveCount(0);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue("a");
      // An empty field offers every name again, and the next Escape is the cell's.
      await input.fill("");
      await expect(names).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(names).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(input).toHaveCount(0);
      await expect(page.getByTestId("model-page")).toBeVisible();
    }
    // Enter on a name of the list with nothing typed adds it, and the cell stays open for the next one.
    const input = await edit(page, "technology", "single-page-application");
    await page.keyboard.press("ArrowDown");
    const first = (await page.locator('.suggestions [aria-selected="true"]').textContent())!;
    await page.keyboard.press("Enter");
    await expect(input).toBeFocused();
    await expect.poll(() => technologies(server, "single-page-application")).toEqual(["JavaScript", "Angular", first]);
  });
});

// ---------------------------------------------------------------- downloaded pictures

test.describe("a downloaded picture", () => {
  test("holds the logos that it shows, with no address in it, as SVG and drawn in the PNG", async ({ page }) => {
    await openDiagram(page, PAY);
    await page.getByTestId("dock-tech").click();
    await page.getByTestId("overlay-@tech").click();
    await logosIn(page.getByTestId("badge-session-cache"));
    const file = await take(page, "svg");
    const svg = await readSvg(page, file);
    const text = fs.readFileSync(file, "utf-8");
    const inFile = logoAddressesIn(text);
    const onScreen = await page.locator(".react-flow__viewport img.tech-logo").evaluateAll((all) => all.map((i) => i.getAttribute("src")!));
    // One for each on the screen, and one for each row of the key that names a technology with a logo.
    const rows = svg.key!.rows.filter((r) => r.sample.includes("<image"));
    expect(rows.map((r) => r.label)).toEqual(expect.arrayContaining(["Technology: Redis", "Technology: Express"]));
    expect(inFile).toHaveLength(onScreen.length + rows.length);
    expect(
      new Set(
        inFile.map((a) =>
          decodeURIComponent(a)
            .match(/\bhttps?:[^"]*/g)!
            .join(),
        ),
      ),
    ).toEqual(new Set(["http://www.w3.org/2000/svg"]));

    // The PNG has them: without them it is another picture, and nothing else is the reason.
    const png = await take(page, "png");
    await page.route(FILE, (route) => route.abort());
    await page.reload();
    await openDiagram(page, PAY);
    await page.getByTestId("dock-tech").click();
    await page.getByTestId("overlay-@tech").click();
    await expect(page.getByTestId("badge-session-cache")).toBeVisible();
    const without = await take(page, "png");
    expect(await differentPixels(page, png, without)).toBeGreaterThan(1000);
    const bare = await readSvg(page, await take(page, "svg"));
    expect([bare.w, bare.h, bare.texts]).toEqual([svg.w, svg.h, svg.texts]);
  });

  test("says nothing of a technology whose name has no room", async ({ page, server }) => {
    await send(server, "PATCH", "/elements/session-cache", { technology: ["Redis", "PostgreSQL", "Kubernetes", "Terraform", "Snowflake", "Databricks", "Elasticsearch"] });
    await page.reload();
    await openDiagram(page, PAY);
    await page.getByTestId("dock-tech").click();
    await page.getByTestId("overlay-@tech").click();
    const chip = page.getByTestId("badge-session-cache");
    expect(await logosIn(chip)).toContain("Databricks");
    const addressOf = (name: string) => chip.locator(".tech-first", { hasText: name }).locator("img").getAttribute("src");
    const [first, last] = [await addressOf("Redis"), await addressOf("Databricks")];
    const text = fs.readFileSync(await take(page, "svg"), "utf-8");
    const diagram = text.slice(text.indexOf("<foreignObject"), text.lastIndexOf("</foreignObject>"));
    expect(diagram).toContain(first!);
    expect(diagram).not.toContain(last!);
    expect(diagram).not.toContain("Databricks");
  });
});
