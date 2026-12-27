/** A question on a terminal (src/cliPrompt.ts): "yes" is a yes, and anything else, or no answer, is a no; without an answer the question's line is ended. */

import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agrees, askLine, confirmYes } from "../../src/cliPrompt.js";

describe("confirmYes on a terminal", () => {
  const real = Object.getOwnPropertyDescriptor(process, "stdin")!;
  let keys: PassThrough & { isTTY?: boolean };

  beforeEach(() => {
    keys = Object.assign(new PassThrough(), { isTTY: true });
    Object.defineProperty(process, "stdin", { configurable: true, get: () => keys });
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
  });
  afterEach(() => {
    Object.defineProperty(process, "stdin", real);
    vi.restoreAllMocks();
  });

  it.each([
    ["yes", true],
    [" YES ", true],
    ["y", false],
    ["no", false],
    ["", false],
  ])("reads %j as %s", async (typed, answer) => {
    const asked = confirmYes("Replace these? Type yes: ");
    keys.write(`${typed}\n`);
    expect(await asked).toBe(answer);
  });

  it.each([
    ["y", true],
    [" Yes ", true],
    ["yep", false],
    ["n", false],
    ["", false],
  ])("a short question reads %j as %s", async (typed, answer) => {
    const asked = agrees("Push all of them?");
    keys.write(`${typed}\n`);
    expect(await asked).toBe(answer);
    expect(vi.mocked(process.stderr.write).mock.calls.join("")).toContain("Push all of them? [y/N] ");
  });

  it("takes the end of the input for a no", async () => {
    const asked = confirmYes("Replace these? Type yes: ");
    keys.end();
    expect(await asked).toBe(false);
  });

  it("without an answer what comes next starts on a line of its own; after one the typed line has ended already", async () => {
    const written = (): string =>
      vi
        .mocked(process.stderr.write)
        .mock.calls.map(([text]) => String(text))
        .join("");
    const none = askLine("Push all of them? [y/N] ");
    keys.end();
    expect(await none).toBeNull();
    expect(written()).toMatch(/\[y\/N\] \n$/);

    vi.mocked(process.stderr.write).mockClear();
    keys = Object.assign(new PassThrough(), { isTTY: true });
    const one = askLine("Push all of them? [y/N] ");
    keys.write("y\n");
    expect(await one).toBe("y");
    expect(written()).toMatch(/\[y\/N\] $/);
  });
});
