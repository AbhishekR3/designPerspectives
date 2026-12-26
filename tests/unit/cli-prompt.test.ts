/** A question on a terminal (src/cliPrompt.ts): "yes" is a yes, and anything else, or no answer, is a no. */

import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmYes } from "../../src/cliPrompt.js";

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

  it("takes the end of the input for a no", async () => {
    const asked = confirmYes("Replace these? Type yes: ");
    keys.end();
    expect(await asked).toBe(false);
  });
});
