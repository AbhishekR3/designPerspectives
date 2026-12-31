/** `propose_draft` through a real `dp mcp` process (Wave 36, PRO-12): in both versions of the protocol, also into a draft that an import made, with nothing but the protocol on standard output; a call that is taken back at once writes nothing, and the end of the process never leaves half a change. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { importToDraft } from "../../src/import/importer.js";
import { reasonText } from "../../src/mcp/answers.js";
import { MCP_EXIT } from "../../src/cli.js";
import * as texts from "../../src/mcp/texts.js";
import { change, element, filesOf, mainOf } from "./agentDraftFixture.js";
import { demoDir, tmpDir } from "./helpers.js";
import { sampleImport } from "./importFixture.js";
import { allow, CLIENT, deskOf, endChildren, modern, start } from "./mcpFixture.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});
afterEach(endChildren);

const ERAS = ["2025-06-18", "2026-07-28"];

/** `dp mcp` for the demo, greeted in the protocol of `era`, with a way to call a tool. */
async function served(dir: string, era: string) {
  allow(deskOf(dir));
  const s = start([dir, "--as", "architect"]);
  const params = era === "2026-07-28" ? modern : (p: object): object => p;
  s.send(era === "2026-07-28" ? { id: 1, method: "server/discover", params: params({}) } : { id: 1, method: "initialize", params: { protocolVersion: era, capabilities: {}, clientInfo: CLIENT } });
  await s.answer(1);
  if (era !== "2026-07-28") s.send({ method: "notifications/initialized" });
  let last = 1;
  const message = (name: string, args: object): { id: number; method: string; params: object } => ({ id: ++last, method: "tools/call", params: params({ name, arguments: args }) });
  return {
    ...s,
    params,
    message,
    call: async (name: string, args: object = {}): Promise<{ text: string; isError: boolean }> => {
      const m = message(name, args);
      s.send(m);
      const { result } = await s.answer(m.id);
      return { text: result.content[0].text, isError: result.isError === true };
    },
  };
}
const versionIn = (text: string): string => /The version of the draft is `([^`]+)`/.exec(text)?.[1] ?? "none";
const NEW = { title: "Payments", operations: [element("softwareSystem", "Ledger")] };

describe("a proposal through a process of its own", () => {
  it.each(ERAS)("makes a draft and goes on in it and in one of an import, in the protocol of %s", async (era) => {
    const dir = demoDir();
    importToDraft(new Drafts(new Project(dir)), sampleImport(), { title: "Import C2", author: "Importer", date: "2026-11-16" });
    const main = mainOf(dir);
    const { call, child, ended, messages } = await served(dir, era);
    const made = await call("propose_draft", NEW);
    expect(made.isError, made.text).toBe(false);
    const more = await call("propose_draft", { draft: "Payments", version: versionIn(made.text), operations: [change("ledger", { owner: "Team A" })] });
    expect(more.isError, more.text).toBe(false);
    expect(await call("propose_draft", { draft: "Payments", version: versionIn(made.text), operations: [change("ledger", { owner: "Team B" })] })).toEqual({
      isError: true,
      text: reasonText(texts.MOVED_ON, "The draft changed since you read it, so nothing was changed. Read the draft again, then send what still fits."),
    });
    expect(await call("propose_draft", { title: "Other", operations: [change("ledger", { owner: "Team B" })] })).toMatchObject({
      isError: true,
      text: expect.stringContaining('Operation 1 (change "ledger")'),
    });
    const plan = await call("get_plan", { draft: "Import C2" });
    const taken = await call("propose_draft", { draft: "Import C2", version: versionIn(plan.text), operations: [change("ledger-service", { description: "Keeps every entry" })] });
    expect(taken.isError, taken.text).toBe(false);

    child.stdin.end();
    expect(await ended).toEqual({ code: MCP_EXIT.done, signal: null });
    expect(messages().map((m) => m.id)).toEqual([1, 2, 3, 4, 5, 6, 7]); // every line there is one of the protocol
    expect(mainOf(dir)).toEqual(main);
    const drafts = new Drafts(new Project(dir));
    expect(drafts.get("payments").workspace.model.softwareSystems.find((x) => x.id === "ledger")?.properties?.["dp.owner"]).toBe("Team A");
    expect(JSON.stringify(drafts.get("import-c2").workspace)).toContain("Keeps every entry");
    expect(fs.existsSync(path.join(dir, "architecture", "drafts", "other"))).toBe(false);
  });

  it.each(ERAS)("that is taken back before dP began it writes nothing, in the protocol of %s", async (era) => {
    const dir = demoDir();
    const s = await served(dir, era);
    const before = filesOf(dir);
    const m = s.message("propose_draft", NEW);
    // In one piece, so that dp reads both before it does anything.
    s.child.stdin.write(
      [m, { method: "notifications/cancelled", params: s.params({ requestId: m.id, reason: "The person said no" }) }].map((x) => `${JSON.stringify({ jsonrpc: "2.0", ...x })}\n`).join(""),
    );
    expect((await s.call("get_plan")).text).toBe(texts.NO_DRAFTS);
    expect(filesOf(dir)).toEqual(before);
    expect((await s.call("propose_draft", NEW)).isError).toBe(false);
  });

  it.each(["the end of its input", "SIGTERM"])("is there whole or not at all after %s", async (how) => {
    const dir = demoDir();
    const main = mainOf(dir);
    const s = await served(dir, "2025-06-18");
    const before = filesOf(dir);
    s.send(s.message("propose_draft", { ...NEW, operations: Array.from({ length: 200 }, (_, i) => element("softwareSystem", `System ${i}`)) }));
    if (how === "SIGTERM") s.child.kill("SIGTERM");
    else s.child.stdin.end();
    expect(await s.ended).toEqual({ code: MCP_EXIT.done, signal: null });
    expect(mainOf(dir)).toEqual(main);
    const drafts = new Drafts(new Project(dir));
    if (drafts.list().length) expect(drafts.get("payments").workspace.model.softwareSystems.filter((x) => x.name.startsWith("System "))).toHaveLength(200);
    else expect(filesOf(dir)).toEqual(before);
    // Nothing is in the way of the next one.
    const again = await served(dir, "2025-06-18");
    const r = await again.call("propose_draft", { ...NEW, title: "Next" });
    expect(r.isError, r.text).toBe(false);
  });
});
