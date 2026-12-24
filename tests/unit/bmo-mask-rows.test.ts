/** The rows of the hidden values in a BMO preview (COD-03): one value on one line is one row before and after it is ticked and one untick takes it back, also when several rules find it or the choice names it twice, nothing goes that was not ticked, the hash covers the choice, and an attached or picked file is shown by its own name. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { buildWithRedaction, redactItem, RedactionScope } from "../../src/assistant/redact.js";
import type { BmoPreview, BmoSendAsIs } from "../../src/shared/types.js";
import { choiceAfter, itemText } from "../../ui/src/common/maskedText.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";
import { put, stubOpener } from "./openerFixture.js";

const EXPLAIN = { task: "explain", element: "payments-service", lens: "architect" };
const TOKEN = "sk-demo-not-a-real-key-0000000000";
const NOTE = "note:x";

/** One text as a pack item (its key: NOTE), masked with a choice: the text as sent and the report. */
function built(text: string, choice?: BmoSendAsIs) {
  const scope = new RedactionScope({ sendAsIs: choice ?? null });
  const sent = buildWithRedaction(scope, () => redactItem({ key: NOTE, kind: "note" }, text).text);
  return { sent, ...scope.report(new Set([NOTE]), []) };
}
const rows = (r: Pick<BmoPreview, "masked" | "sentAsIs">) => [...r.masked, ...r.sentAsIs].map(itemText).sort();

describe("one value is one row", () => {
  const entropy = "q7Zp2LxV9cT4mW8rB3nK6sD1fG5hJ0yA";
  it.each([
    ["a key and a known token", `token: ${TOKEN}`, TOKEN],
    ["an authorization header", `Authorization: Bearer ${entropy}`, entropy],
    ["a quoted value", `password = "correct-horse-42-battery"`, "correct-horse-42-battery"],
    ["a random value under a key", `API_TOKEN=${entropy}`, entropy],
    ["a private key", `-----BEGIN RSA PRIVATE KEY-----\nMIIabcdefghijk\n-----END RSA PRIVATE KEY-----`, "MIIabcdefghijk"],
  ])("%s: ticked, it goes and is still one row; one untick takes it back", (_name, line, value) => {
    const text = `First line.\n${line}\nLast line.`;
    const before = built(text);
    expect(before.masked).toHaveLength(1);
    expect(before.sent).not.toContain(value);
    const choice = choiceAfter(undefined, before.masked[0]!, true)!;
    const ticked = built(text, choice);
    expect(ticked.sent).toBe(text);
    expect(rows(ticked)).toEqual(rows(before));
    expect(ticked).toMatchObject({ masked: [], unknown: [] });
    expect(choiceAfter(choice, ticked.sentAsIs[0]!, false)).toBeUndefined();
  });

  it("a value ticked at one place goes at every place; each place is a row, and unticking any of them takes it back", () => {
    const text = `token: ${TOKEN}\nplain\napi_key: ${TOKEN}\npassword: another-value-77`;
    const before = built(text);
    expect(rows(before)).toHaveLength(3);
    const choice = choiceAfter(undefined, before.masked[0]!, true)!;
    const one = built(text, choice);
    expect(rows(one)).toEqual(rows(before));
    expect(one.sentAsIs.map((i) => i.line)).toEqual([1, 3]);
    expect(one.sent).toContain("password: •••");
    for (const i of one.sentAsIs) expect(choiceAfter(choice, i, false)).toBeUndefined();
    // Both places in the choice: either row takes both back, because the value goes while one of them is there.
    const both: BmoSendAsIs = [...(choice as Exclude<BmoSendAsIs, "all">), { file: NOTE, line: 3, key: "api_key" }];
    const two = built(text, both);
    expect(rows(two)).toEqual(rows(before));
    for (const i of two.sentAsIs) expect(choiceAfter(both, i, false)).toBeUndefined();
  });

  it("a choice that names every finding of one value, as the page made before, is still taken", () => {
    const text = `token: ${TOKEN}`;
    const r = built(text, [
      { file: NOTE, line: 1 },
      { file: NOTE, line: 1, key: "token" },
    ]);
    expect(r.unknown).toEqual([]);
    expect(rows(r)).toHaveLength(1);
    expect(
      choiceAfter(
        [
          { file: NOTE, line: 1 },
          { file: NOTE, line: 1, key: "token" },
        ],
        r.sentAsIs[0]!,
        false,
      ),
    ).toBeUndefined();
  });

  it("two values on one line are two rows, and only the ticked one goes", () => {
    const text = `x --password first-value-11 --token second-value-22`;
    const before = built(text);
    expect(rows(before)).toHaveLength(2);
    const item = before.masked.find((i) => i.key === "--token")!;
    const r = built(text, choiceAfter(undefined, item, true));
    expect(r.sent).toBe(`x --password ••• --token second-value-22`);
    expect(rows(r)).toEqual(rows(before));
  });

  it.each([
    ["a value that lies inside the ticked one", `x --password second-value-22 --token second-value-2`, "--password", "--token"],
    ["the same value under another key", `x --password second-value-22 --token second-value-22`, "--password", "--token"],
    ["the same value, one of them in quotes", `x --password second-value-22 --token "second-value-22"`, "--password", "--token"],
    ["two members of an object", `{"password": "second-value-22", "confirm_password": "second-value-22"}`, "password", "confirm_password"],
    ["a known token under two keys", `x --password ${TOKEN} --token ${TOKEN}`, "--password", "--token"],
  ])("a second place of a value on the line keeps its row when it goes with the ticked one: %s", (_name, text, ticked, other) => {
    const before = built(text);
    expect(before.masked.map((i) => i.key).sort()).toEqual([ticked, other].sort());
    const choice = choiceAfter(
      undefined,
      before.masked.find((i) => i.key === ticked)!,
      true,
    )!;
    const r = built(text, choice);
    // The second value goes too, as its text is out already, and the preview says so.
    expect(r.sent).toBe(text);
    expect(r.masked).toEqual([]);
    expect(r.sentAsIs.map((i) => i.key)).toEqual(expect.arrayContaining([ticked, other]));
    // Unticking either row takes both back.
    for (const i of r.sentAsIs) expect(choiceAfter(choice, i, false)).toBeUndefined();
  });

  it("each value is listed at its own line, also behind one that was masked on the line above", () => {
    const text = `see a password=correct-horse-42-battery\nclient_secret: second-value-22\nand (api_key: third-value-333)`;
    const before = built(text);
    expect(before.masked.map((i) => [i.line, i.key])).toEqual([
      [1, "password"],
      [2, "client_secret"],
      [3, "api_key"],
    ]);
    const r = built(text, choiceAfter(undefined, before.masked[1]!, true));
    expect(rows(r)).toEqual(rows(before));
  });

  it("a value ticked at a later place stays hidden at the ones before it", () => {
    const text = `token: ${TOKEN}\nplain\napi_key: ${TOKEN}`;
    const r = built(text, [{ file: NOTE, line: 3, key: "api_key" }]);
    expect(r.sent).toBe(`token: •••\nplain\napi_key: ${TOKEN}`);
    expect([r.masked.map((i) => i.line), r.sentAsIs.map((i) => i.line)]).toEqual([[1], [3]]);
  });
});

describe("choiceAfter", () => {
  const a = { file: "a.env.txt", line: 3, key: "TOKEN", kind: "key value" };
  const b = { file: "b.md", line: 1, kind: "token" };
  it("adds and removes one item without its words, and is undefined when nothing is chosen", () => {
    expect(choiceAfter(undefined, a, true)).toEqual([{ file: "a.env.txt", line: 3, key: "TOKEN" }]);
    expect(choiceAfter([{ file: "a.env.txt", line: 3, key: "TOKEN" }], { ...b, name: "B" }, true)).toEqual([
      { file: "a.env.txt", line: 3, key: "TOKEN" },
      { file: "b.md", line: 1 },
    ]);
    expect(choiceAfter([{ file: "b.md", line: 1 }], b, false)).toBeUndefined();
    // From "send all", a tick starts a choice of its own.
    expect(choiceAfter("all", b, true)).toEqual([{ file: "b.md", line: 1 }]);
  });
});

describe("in the preview", () => {
  const demo = () => demoDir({ withSampleAttachments: true });
  const preview = (c: Client, sendAsIs?: BmoSendAsIs, more: Record<string, unknown> = {}): Promise<BmoPreview> =>
    ok(c.post("/api/bmo/preview", { ...EXPLAIN, ...more, ...(sendAsIs ? { sendAsIs } : {}) }));

  it("an attached file's value is one row with the file's name; tick and untick lead back to the first prompt and hash", async () => {
    const c = client(demo(), { bmoBackend: fakeBackend({}) });
    const first = await preview(c);
    expect(rows(first)).toEqual(["payments-runbook.md:20 · token · key value"]);
    // The server's own key stays what it was: the choice names it.
    expect(first.masked[0]!.file).toMatch(/^attachment:[0-9a-f]{64}$/);
    const choice = choiceAfter(first.sendAsIs, first.masked[0]!, true);
    const ticked = await preview(c, choice);
    expect(rows(ticked)).toEqual(rows(first));
    expect(ticked.masked).toEqual([]);
    expect(ticked.user).toContain(`20: token: ${TOKEN}`);
    expect(ticked.hash).not.toBe(first.hash);
    const back = await preview(c, choiceAfter(ticked.sendAsIs, ticked.sentAsIs[0]!, false));
    expect(back.user).toBe(first.user);
    expect(back.hash).toBe(first.hash);
  });

  it("a file picked on this computer is shown by its name, and one with the name of a stored file is told apart", async () => {
    const dir = demo();
    const files = tmpDir();
    const c = client(dir, { bmoBackend: fakeBackend({}), opener: stubOpener() });
    const here = c.from("127.0.0.1");
    const text = `# Notes\npassword: picked-value-31\n`;
    for (const name of ["on-call.md", "payments-runbook.md"]) await ok(c.post("/api/elements/payments-service/attachments", { add: [{ local: put(files, name, text) }] }));
    expect(rows(await preview(here, undefined, { localFile: path.join(files, "on-call.md") }))).toEqual(["on-call.md:2 · password · key value", "payments-runbook.md:20 · token · key value"]);
    const same = await preview(here, undefined, { localFile: path.join(files, "payments-runbook.md") });
    expect(rows(same).reverse()).toEqual([
      "payments-runbook.md (on this computer):2 · password · key value",
      `payments-runbook.md (${same.masked
        .find((i) => i.line === 20)!
        .file.slice("attachment:".length)
        .slice(0, 8)}):20 · token · key value`,
    ]);
    const item = same.masked.find((i) => i.line === 2)!;
    expect(item.file).toBe("attachment:local:payments-runbook.md");
    expect((await preview(here, choiceAfter(undefined, item, true), { localFile: path.join(files, "payments-runbook.md") })).user).toContain("password: picked-value-31");
  });

  it("the run log keeps dp's own key, not the file's name", async () => {
    const dir = demo();
    const c = client(dir, { bmoBackend: fakeBackend({ explain: "not JSON" }) });
    const first = await preview(c);
    const choice = choiceAfter(undefined, first.masked[0]!, true);
    const pv = await preview(c, choice);
    await c.post("/api/bmo/run", { ...EXPLAIN, sendAsIs: choice, hash: pv.hash });
    const runs = path.join(dir, ".dp", "bmo", "runs");
    const log = fs
      .readdirSync(runs)
      .map((f) => fs.readFileSync(path.join(runs, f), "utf-8"))
      .join("\n");
    expect(log).toContain(first.masked[0]!.file);
    expect(log).not.toContain("payments-runbook.md:");
    expect(log).not.toContain(TOKEN);
  });
});
