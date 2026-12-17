/** The hidden passphrase prompt: escape sequences (arrow keys, Delete, Home) are skipped, Backspace deletes, bytes after Enter are kept, Ctrl-C quits. */
import { describe, expect, it } from "vitest";
import { feedHidden, type HiddenState } from "../../src/cliPrompt.js";

const fresh = (): HiddenState => ({ value: "", esc: "" });

describe("feedHidden", () => {
  it("skips arrow keys, Delete and Home whole", () => {
    const s = fresh();
    const r = feedHidden(s, "ab\x1b[Dc\x1b[3~d\x1b[He\x1bOAf\x1b[1;5C");
    expect(r).toEqual({ done: false, quit: false, value: "abcdef" });
  });

  it("an escape sequence split across chunks is still skipped", () => {
    const s = fresh();
    feedHidden(s, "a\x1b");
    feedHidden(s, "[3");
    expect(feedHidden(s, "~b")).toMatchObject({ value: "ab", done: false });
  });

  it("Backspace deletes the last character", () => {
    expect(feedHidden(fresh(), "abc\x7f\bd")).toMatchObject({ value: "ad" });
  });

  it("Enter ends and keeps what follows for the next prompt", () => {
    expect(feedHidden(fresh(), "secret\nagain\n")).toEqual({ done: true, quit: false, value: "secret", rest: "again\n" });
  });

  it("Ctrl-C asks to quit", () => {
    expect(feedHidden(fresh(), "ab\x03")).toMatchObject({ done: true, quit: true });
  });
});
