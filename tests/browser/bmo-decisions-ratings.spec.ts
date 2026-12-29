/** Whether decisions are followed and BMO's proposed stars in the browser (Wave 11, COD-18): dp's own check on the Decisions page, asking BMO about one decision, adding a rule, accepting a star, and the ways into a review from the diagram. */

import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { ratingsAnswer, reviewAnswer } from "../../src/assistant/fakeBackend.js";
import type { FindingsResponse } from "../../src/shared/types.js";
import { send, storedRow } from "./characteristicsHelpers.js";
import { api, expect, node, openDiagram, ROLE_USERS, signIn, test } from "./fixtures.js";

const APP = "api-application";
const KEY = "containers-internet-banking-system";
const cite = [{ kind: "model" as const, ref: APP }];

const DECISIONS = reviewAnswer([{ entry: "0005", verdict: "possibly-violated", statements: [{ text: "The API Application sends events that others read.", cites: cite }] }]);
const RATINGS = ratingsAnswer([
  { name: "Performance", current: 3.5, needed: 4.25, statements: [{ text: "The API Application waits for the mainframe.", cites: cite }] },
  { name: "Testability", current: 4, needed: null, statements: [{ text: "The API Application has its own tests.", cites: cite }] },
  { name: "Security", current: 2, needed: 5, statements: [{ text: "Nothing shows this." }] },
]);

async function go(page: Page, p: string, key = "landscape"): Promise<void> {
  await openDiagram(page, key);
  await page.evaluate(([k, to]) => (window.location.hash = `#/d/${k}?p=${to}`), [key, p]);
}

async function sendRequest(page: Page): Promise<void> {
  await expect(page.getByTestId("bmo-preview")).toBeVisible();
  await page.getByTestId("bmo-send").click();
  await expect(page.getByTestId("bmo-review")).toBeVisible();
}

const rating = (page: Page, name: string) => page.locator(`[data-testid="bmo-rating-row"][data-name="${name}"]`);

async function askRatings(page: Page): Promise<void> {
  await page.getByTestId("characteristics-ask-bmo").click();
  await sendRequest(page);
}

test.describe("with a fake BMO", () => {
  test.use({ bmoFake: { answers: { "check-decisions": DECISIONS, "propose-ratings": RATINGS } } });

  test("the Decisions page says what dp's rules find for each accepted decision", async ({ page, server }) => {
    await send(server, "PUT", "/decisions/0005", { compliance: "Checked by `structure/cycle`.", affects: [] });
    await send(server, "PUT", "/decisions/0007", { compliance: "Checked by structure/bottleneck.", affects: [] });
    await send(server, "PUT", "/decisions/0003", { compliance: "Checked by structure/frontend-database." });
    await send(server, "PUT", "/decisions/0002", { compliance: "Checked by runtime/event-loop." });
    await send(server, "PATCH", "/rules-settings", { overrides: { "runtime/event-loop": { off: true } } });
    // The demo's loop is acknowledged; without that it is an open finding.
    const { findings } = (await api(server, "/findings")) as FindingsResponse;
    await send(server, "POST", "/findings/clear", { finding: findings.find((f) => f.rule === "structure/cycle")!.id });
    await go(page, "decisions/0005");
    const followed = page.getByTestId("decision-followed");
    const said = followed.getByTestId("decision-followed-dp");
    await expect(said).toHaveText(/dp's own check:\s+Possibly violated: dp found 1 finding\./);
    await expect(followed.getByTestId("decision-followed-findings").locator("li")).toHaveCount(1);
    await expect(page.getByTestId("decision-record").getByTestId("decision-violated")).toBeVisible();
    await expect(page.getByTestId("decision-0005").getByTestId("decision-violated")).toBeVisible();

    await page.getByTestId("decision-0007").click();
    await expect(said).toContainText("What dp found here is acknowledged.");
    await expect(page.getByTestId("decision-0007").getByTestId("decision-violated")).toHaveCount(0);

    await page.getByTestId("decision-0003").click();
    await expect(said).toContainText("dp's checks found nothing, which does not prove that the decision is followed.");

    await page.getByTestId("decision-0002").click();
    await expect(said).toContainText("Not checked");
    await expect(followed).toContainText("is switched off in this project, so it did not run.");

    await page.getByTestId("decision-0006").click();
    await expect(followed).toContainText("It names no rule, so dp cannot check it. Add one under Compliance.");
  });

  test("a rule is added in the editor, a typed ID is confirmed, and dp is asked again after the save", async ({ page }) => {
    await go(page, "decisions/0005");
    await page.getByTestId("decision-edit").click();
    await page.getByTestId("decision-add-rule").selectOption("structure/cycle");
    await expect(page.getByTestId("decision-compliance")).toHaveValue(/`structure\/cycle` \(No loops of dependencies\)$/);
    await expect(page.getByTestId("decision-rules-named")).toHaveText("dp checks: One container writes each piece of data, No loops of dependencies");
    await page.getByTestId("decision-compliance").fill("See src/structure/cycle.");
    await expect(page.getByTestId("decision-rules-named")).toHaveText("dp finds no rule in this text.");
    await page.getByTestId("decision-compliance").fill("Checked by structure/cycle.");
    await expect(page.getByTestId("decision-rules-named")).toHaveText("dp checks: No loops of dependencies");
    await page.getByTestId("decision-save").click();
    await expect(page.getByTestId("decision-followed-dp")).toBeVisible();
  });

  test("BMO is asked about a decision: about one part, about several, and from the form when it names nothing", async ({ page, server }) => {
    await send(server, "PUT", "/decisions/0003", { affects: [APP] });
    await send(server, "PUT", "/decisions/0007", { affects: [] });
    await go(page, "decisions/0003");
    await page.getByTestId("decision-ask-bmo").click();
    await expect(page.getByTestId("bmo-preview-review")).toHaveText("Asks about 1 decision in API Application.");
    await page.getByTestId("bmo-cancel").click();
    await expect(page.getByTestId("decision-ask-bmo")).toBeFocused();

    await page.getByTestId("decision-0005").click();
    await page.getByTestId("decision-ask-bmo").click();
    await sendRequest(page);
    await expect(page.getByTestId("bmo-review-verdict")).toHaveText("BMO says: Possibly violated");
    await page.keyboard.press("Escape");

    await page.getByTestId("decision-0007").click();
    await page.getByTestId("decision-ask-bmo").click();
    await expect(page.getByTestId("review-form")).toBeVisible();
    await expect(page.getByTestId("review-pick-decisions-0007")).toBeChecked();
    await expect(page.getByTestId("review-pick-decisions-0005")).not.toBeChecked();
    await expect(page.getByTestId("review-ask-bmo-decisions")).toHaveAttribute("aria-disabled", "true");
  });

  test("a decision whose parts are gone can be asked about for any part, and dp says why it could not check it", async ({ page, server }) => {
    const folder = path.join(server.root, "architecture", "decisions");
    const file = path.join(
      folder,
      fs.readdirSync(folder).find((f) => f.startsWith("0005"))!,
    );
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/^affects: .*$/m, "affects: [taken-away]"));
    await go(page, "decisions/0005");
    await page.getByTestId("decision-ask-bmo").click();
    await expect(page.getByTestId("review-pick-decisions-0005")).toBeChecked();
    await page.getByTestId("review-scope").selectOption(APP);
    const row = page.getByTestId("review-part-decisions").locator("li", { has: page.getByTestId("review-pick-decisions-0005") });
    await expect(row).toContainText("For BMO only: it names nothing in this part.");
    await page.getByTestId("review-ask-bmo-decisions").click();
    await sendRequest(page);
    await expect(page.getByTestId("bmo-review-dp-reasons")).toBeVisible();
  });

  test("Check decisions opens the form with the accepted decisions ticked", async ({ page }) => {
    await go(page, "decisions");
    await page.getByTestId("decisions-check").click();
    await expect(page.getByTestId("review-count-decisions")).toHaveText("5 of 5 chosen");
    await expect(page.getByTestId("review-count-notes")).toContainText("0 of");
  });

  test("accepting on main saves only the ticked star; a row without a citation has no Accept", async ({ page, server }) => {
    // The page shows one system or container; the fake cites the API Application.
    await go(page, `characteristics/${APP}`);
    await askRatings(page);
    const performance = rating(page, "Performance");
    await expect(performance.getByTestId("bmo-rating-current")).toHaveText("Current: 3.25 → BMO proposes 3.5");
    await expect(performance.getByTestId("bmo-rating-needed")).toHaveText("Needed: 4 → BMO proposes 4.25");
    await expect(rating(page, "Testability").getByTestId("bmo-rating-take-needed")).toHaveCount(0);
    await expect(rating(page, "Testability").getByTestId("bmo-rating-accept")).toHaveAttribute("aria-disabled", "true");
    await expect(rating(page, "Testability")).toContainText("The stars are already these.");
    await expect(rating(page, "Security").getByTestId("bmo-rating-accept")).toHaveCount(0);
    await expect(rating(page, "Security").getByTestId("bmo-review-problem")).not.toBeEmpty();

    await performance.getByTestId("bmo-rating-take-needed").uncheck();
    await performance.getByTestId("bmo-rating-accept").focus();
    await page.keyboard.press("Enter");
    await expect(performance.getByTestId("bmo-rating-accepted")).toBeFocused();
    await expect(performance.getByTestId("bmo-rating-current")).toHaveText("Current: 3.5");
    expect(storedRow(server, APP, "Performance")).toMatchObject({ rating: 3.5, target: 4 });
  });

  test("a chip of proposed stars asks before it closes the answer", async ({ page }) => {
    await go(page, `characteristics/${APP}`);
    await askRatings(page);
    const chip = rating(page, "Performance").getByTestId("bmo-cite").first();
    await chip.click();
    const dialog = page.getByTestId("dialog");
    await expect(dialog).toContainText("BMO's answer is not saved anywhere");
    await dialog.getByRole("button", { name: "Stay" }).click();
    await expect(chip).toBeFocused();
    await expect(rating(page, "Performance").getByTestId("bmo-rating-accept")).toBeVisible();
    await chip.click();
    await dialog.getByRole("button", { name: "Go" }).click();
    await expect(page.getByTestId("bmo-sheet")).toHaveCount(0);
  });

  test("in a draft the star is saved to the draft", async ({ page, server }) => {
    const draft = await send(server, "POST", "/drafts", { title: "Stars" });
    await openDiagram(page, "landscape");
    await page.evaluate((id) => (window.location.hash = `#/d/landscape?m=draft:${id}&p=characteristics/api-application`), draft.id);
    await askRatings(page);
    await expect(page.getByTestId("bmo-review-about")).not.toContainText("main model");
    await rating(page, "Performance").getByTestId("bmo-rating-accept").click();
    await expect(rating(page, "Performance").getByTestId("bmo-rating-accepted")).toBeVisible();
    expect(storedRow(server, APP, "Performance", draft.id)).toMatchObject({ rating: 3.5, target: 4.25 });
    expect(storedRow(server, APP, "Performance")).toMatchObject({ rating: 3.25, target: 4 });
  });

  test("the diagram, a box, a component, a selection and a draft lead to the form with that part", async ({ page, server }) => {
    await openDiagram(page, KEY);
    const box = (await page.getByTestId("canvas").boundingBox())!;
    await page.getByTestId("canvas").click({ button: "right", position: { x: box.width - 40, y: box.height / 2 } });
    await page.getByTestId("ctx-review-bmo").click();
    await expect(page.getByTestId("review-scope")).toHaveValue("bmo:diagram");

    await openDiagram(page, KEY);
    await node(page, APP).click({ button: "right" });
    await page.getByTestId("ctx-review-bmo").click();
    await expect(page.getByTestId("review-scope")).toHaveValue(APP);

    await openDiagram(page, `components-${APP}`);
    const component = (await api(server, "/state")).elements.find((e: { kind: string; parentId?: string }) => e.kind === "component" && e.parentId === APP);
    await node(page, component.id).click({ button: "right" });
    await page.getByTestId("ctx-review-bmo").click();
    await expect(page.getByTestId("review-scope")).toHaveValue("bmo:element");
    await expect(page.getByTestId("review-start")).toHaveAttribute("aria-disabled", "true");
    await page.getByTestId("review-ask-bmo").click();
    await expect(page.getByTestId("bmo-preview-review")).toContainText(component.name);
    await page.getByTestId("bmo-cancel").click();

    await openDiagram(page, KEY);
    await node(page, APP).click();
    await node(page, "web-application").click({ modifiers: ["Shift"] });
    await node(page, APP).click({ button: "right" });
    await page.getByTestId("ctx-review-bmo").click();
    await expect(page.getByTestId("review-scope")).toHaveValue("bmo:refs");
    await page.getByTestId("review-ask-bmo").click();
    await expect(page.getByTestId("bmo-preview-review")).toBeVisible();
    await page.getByTestId("bmo-cancel").click();

    const draft = await send(server, "POST", "/drafts", { title: "Change" });
    await send(server, "PATCH", `/elements/${APP}`, { description: "Changed in the draft." }, draft.id);
    await openDiagram(page, KEY);
    await page.evaluate((id) => (window.location.hash = `#/d/containers-internet-banking-system?m=draft:${id}&c=base`), draft.id);
    await page.getByTestId("draft-review-bmo").click();
    await expect(page.getByTestId("review-scope")).toHaveValue("bmo:changes");
    await page.getByTestId("review-ask-bmo").click();
    await expect(page.getByTestId("bmo-preview-review")).toBeVisible();
  });
});

test.describe("who may not edit", () => {
  test.use({ users: { list: ROLE_USERS }, bmoFake: { answers: { "propose-ratings": RATINGS } } });

  test("sees what BMO proposes and cannot accept it", async ({ page }) => {
    await signIn(page, "viewer");
    await go(page, `characteristics/${APP}`);
    await askRatings(page);
    await expect(page.getByTestId("bmo-rating-locked")).toHaveText("Your role cannot change the main model, so ratings can only be read. That needs the permission “Change the main model”.");
    await expect(page.getByTestId("bmo-rating-accept")).toHaveCount(0);
  });
});

test.describe("with no LLM connected", () => {
  test("the new buttons show the Connect an LLM card", async ({ page }) => {
    await go(page, `characteristics/${APP}`);
    await page.getByTestId("characteristics-ask-bmo").click();
    await expect(page.getByTestId("bmo-connect")).toBeVisible();
    await page.getByTestId("bmo-close").click();
    await expect(page.getByTestId("characteristics-ask-bmo")).toBeFocused();
  });

  test("with LLM use off they say so", async ({ page, server }) => {
    fs.mkdirSync(path.join(server.root, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(server.root, ".dp", "bmo.json"), JSON.stringify({ enabled: false }));
    await go(page, "decisions/0005");
    await page.getByTestId("decision-ask-bmo").click();
    await expect(page.getByTestId("bmo-explainer-reason")).toContainText("LLM use is off");
  });
});

test.describe("on a read-only server", () => {
  test.use({ readOnly: true, bmoFake: { answers: { "propose-ratings": RATINGS, "check-decisions": DECISIONS } } });

  test("BMO can be asked, and nothing can be accepted", async ({ page }) => {
    await go(page, `characteristics/${APP}`);
    await askRatings(page);
    await expect(page.getByTestId("bmo-rating-locked")).toBeVisible();
    await expect(page.getByTestId("bmo-rating-accept")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await go(page, "decisions/0005");
    await page.getByTestId("decision-ask-bmo").click();
    await sendRequest(page);
    await expect(page.getByTestId("bmo-review-add")).toHaveCount(0);
  });
});
