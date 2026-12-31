/** The demo as people get it, walked through: every diagram of the main model opens in the page with boxes in it, and a double click leads from the landscape down to the code of a system that used to be empty. */

import { expect, node, openDiagram, test } from "./fixtures.js";

test.use({ shippedDemo: true });

/** The walk is cut into parts, so that the parts run side by side. */
const PARTS = 4;
const levels = ["landscape", "context-", "containers-", "components-", "code-", "connector-", "flow-"];

for (let part = 0; part < PARTS; part++)
  test(`every diagram of the demo opens and is not empty (part ${part + 1} of ${PARTS})`, async ({ page, server }) => {
    test.setTimeout(180_000);
    const state = (await (await page.request.get(`${server.url}api/state`)).json()) as { diagrams: { key: string }[]; flows: { key: string }[] };
    const keys = [...state.diagrams, ...state.flows].map((d) => d.key);
    // Each kind of diagram is there, so the walk is not about less than it says.
    for (const l of levels)
      expect(
        keys.some((k) => k.startsWith(l)),
        l,
      ).toBe(true);
    const mine = keys.filter((_, i) => i % PARTS === part);
    const empty: string[] = [];
    for (const key of mine) {
      await openDiagram(page, key);
      const boxes = page.locator(".react-flow__node:not([data-id^='boundary:'])");
      await boxes
        .first()
        .waitFor({ timeout: 10_000 })
        .catch(() => empty.push(key));
    }
    // The four systems that others run have no inside in the model, so their containers diagram has only what is around them, or nothing.
    const outside = ["payment-network", "sms-gateway", "push-notification-service", "monitoring-platform"].map((s) => `containers-${s}`);
    expect(empty.filter((k) => !outside.includes(k))).toEqual([]);
  });

test("a double click leads from the landscape down to the code of a system that used to be empty", async ({ page, server }) => {
  expect(server.url).toBeTruthy();
  await openDiagram(page, "landscape");
  const walk: [box: string, diagram: string][] = [
    ["mainframe-banking-system", "containers-mainframe-banking-system"],
    ["payment-posting", "components-payment-posting"],
    ["posting-program", "code-posting-program"],
  ];
  for (const [box, diagram] of walk) {
    await node(page, box).dblclick();
    await page.waitForFunction((k) => window.location.hash.startsWith(`#/d/${k}`), diagram);
    await expect(page.locator(".react-flow__node:not([data-id^='boundary:'])").first()).toBeVisible();
    await page.waitForTimeout(1200); // layout and fit-to-view settle, so that the next click meets its box
  }
  await expect(page.locator(".react-flow__node", { hasText: "PAYPOST.cbl" }).first()).toBeVisible();
});
