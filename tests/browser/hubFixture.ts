/** A hub on a free port for the tests of the help menu, the typeface and the main button (Wave 38c): the demo hub (two projects and the shared catalog) or one with no project, with sign-in when `hubUsers` names people. */

import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import type { Page } from "@playwright/test";
import { keySource } from "../../src/core/credentials.js";
import { staticDir } from "../../src/core/project.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { expect, plain, testPassword, writeTestUsers, type UsersOption } from "./fixtures.js";

export interface HubServer {
  url: string;
  root: string;
}

export const test = plain.extend<{ hubKind: "demo" | "empty"; hubUsers: UsersOption | null; hub: HubServer }>({
  hubKind: ["demo", { option: true }],
  hubUsers: [null, { option: true }],
  hub: async ({ hubKind, hubUsers }, use, testInfo) => {
    testInfo.skip(staticDir() === null, "UI not built");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-e2e-hub-"));
    const root = path.join(dir, "hub");
    if (hubKind === "demo") copyDemoHub(root);
    else {
      // As it is after the last project was removed: a new hub starts with the demo.
      fs.mkdirSync(root);
      fs.writeFileSync(path.join(root, "hub.json"), JSON.stringify({ version: 1, name: "Empty hub", projects: [] }));
    }
    if (hubUsers) writeTestUsers(root, hubUsers.list);
    const { app } = createHubApp(root, { keys: keySource({ env: null, dir: path.join(dir, "keys") }) });
    const srv = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
    });
    await use({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, root });
    (srv as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise((r) => srv.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  },
});

/** Opens a page of the hub (`home`, `catalog`, `settings/credentials` ...), signed in as `name` when there is a sign-in. */
export async function openHubPage(page: Page, hub: HubServer, at: string, name?: string): Promise<void> {
  await page.goto(`${hub.url}#/${at}`);
  if (name) {
    await page.getByTestId("sign-in-name").fill(name);
    await page.getByTestId("sign-in-password").fill(testPassword(name));
    await page.getByTestId("sign-in-submit").click();
  }
  await expect(page.getByTestId("rail-home")).toBeVisible();
}
