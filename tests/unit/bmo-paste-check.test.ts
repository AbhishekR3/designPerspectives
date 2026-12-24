/** Wave 25b: the paste box's check of a pasted reply (cut off, prose, invalid JSON, several blocks, too large, empty) and how POST /api/bmo/handoff/result answers each. */

import { describe, expect, it } from "vitest";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { checkPaste, pasteProblemBack, PASTE_WRAPPED_NOTE, replyProblemText } from "../../src/assistant/pasteCheck.js";
import { pasteExpected } from "../../src/assistant/importTasks.js";
import { MAX_ANSWER_BYTES } from "../../src/assistant/tasks.js";
import { client, demoDir, ok } from "./helpers.js";

const T = { output: "text" } as const;
const GOOD = citedAnswer([
  {
    text: "The API Application serves the banking data.",
    cites: [{ kind: "model", ref: "api-application" }],
  },
]);
const fail = (text: string) => {
  const r = checkPaste(text, T);
  if (r.ok) throw new Error("expected a failure");
  return r;
};

describe("checkPaste", () => {
  it("accepts the bare JSON, and a fenced block, without a note", () => {
    expect(checkPaste(GOOD, T)).toEqual({
      ok: true,
      json: GOOD.trim(),
      notes: [],
    });
    const r = checkPaste("```json\n" + GOOD.trim() + "\n```", T);
    expect(r).toMatchObject({ ok: true, notes: [] });
    expect(JSON.parse((r as { json: string }).json)).toEqual(JSON.parse(GOOD));
  });

  it("accepts prose around a valid block with a note", () => {
    const r = checkPaste("Sure! Here you go:\n\n```json\n" + GOOD.trim() + "\n```\n\nHope this helps.", T);
    expect(r).toMatchObject({ ok: true, notes: [PASTE_WRAPPED_NOTE] });
    const bare = checkPaste("Here is the answer: " + GOOD.trim() + " Done.", T);
    expect(bare).toMatchObject({ ok: true, notes: [PASTE_WRAPPED_NOTE] });
  });

  it("empty", () => {
    expect(fail("  \n ")).toMatchObject({ problem: "empty" });
  });

  it("cut off: an opening fence with no closing fence, open braces, an unterminated string", () => {
    const half = GOOD.trim().slice(0, 60);
    const a = fail("```json\n" + half);
    expect(a.problem).toBe("cut-off");
    expect(a.message).toContain("cut off");
    expect(a.message).toContain("Your reply was cut off. Send the whole answer again as one fenced ```json block, nothing else.");
    expect(fail('{"statements": [{"text": "a", "cites": []}').problem).toBe("cut-off");
    const s = fail('{\n  "statements": [\n    {"text": "The API Appl');
    expect(s.problem).toBe("cut-off");
    expect(s.message).toContain("it ends inside a string at line 3");
  });

  it("cut off, where the answer can be asked for in parts: that comes first (Wave 15b); what fits in one prompt has no parts", () => {
    const message = (req: Parameters<typeof pasteExpected>[0]): string => {
      const r = checkPaste('{"schemaVersion": 1, "objects": [', pasteExpected(req));
      if (r.ok) throw new Error("expected a problem");
      expect(r.problem).toBe("cut-off");
      return r.message;
    };
    const again = 'to the chat app: "Your reply was cut off. Send the whole answer again as one fenced ```json block, nothing else."';
    const cut = "Your reply looks cut off: it ends at line 1 with brackets still open.";
    expect(message({ task: "import-level", split: true })).toBe(`${cut} Ask for this level in parts instead. Or say ${again}`);
    expect(message({ task: "suggest-labels", split: true })).toBe(`${cut} Ask for the labels in parts instead. Or say ${again}`);
    for (const req of [{ task: "import-level" }, { task: "suggest-labels" }, { task: "describe-to-model" }, null] as const) expect(message(req)).toBe(`${cut} Say ${again}`);
  });

  it("a reply over several lines, with no fence: the objects inside it are never taken for the answer, whether it is cut off or has an error", () => {
    const level = { output: "import-file", parts: "level" } as const;
    const file = JSON.stringify(
      {
        schemaVersion: 1,
        level: "c2",
        objects: [
          { id: "api", type: "container", name: "API" },
          { id: "web", type: "container", name: "Web" },
        ],
        relationships: [],
      },
      null,
      2,
    );
    expect(checkPaste(file, level)).toEqual({ ok: true, json: file, notes: [] });
    for (const [text, line] of [
      [file.slice(0, file.indexOf('"web"')), 11],
      [`Here you go:\n${file.slice(0, file.indexOf('"web"'))}`, 12],
    ] as const) {
      const cut = checkPaste(text, level);
      expect(cut).toMatchObject({ ok: false, problem: "cut-off", message: expect.stringContaining(`it ends at line ${line} with brackets still open. Ask for this level in parts instead.`) });
    }
    const wrong = checkPaste(file.replace('"relationships": []', '"relationships": [],'), level);
    expect(wrong).toMatchObject({ ok: false, problem: "not-json", message: expect.stringContaining("line 17") });
    // Something that is no answer can stand before it.
    expect(checkPaste(`{"id": <the slug>}\n${file}`, level)).toMatchObject({ ok: true, json: file });
  });

  it("no JSON in prose", () => {
    const r = fail("Sure! Here is my answer: the API is great.");
    expect(r.problem).toBe("prose-wrapped");
    expect(r.message).toContain("There is no JSON answer in this reply");
  });

  it("invalid JSON: names the line and column and shows the line, at most 120 characters", () => {
    const r = fail('{\n  "a": 1,\n  "b": ,\n  "c": 2\n}');
    expect(r.problem).toBe("not-json");
    expect(r.message).toMatch(/line 3, column \d+/);
    expect(r.message).toContain('"b": ,');
    expect(r.message).not.toContain('"c": 2');
    const long = fail('{"a": ' + "x".repeat(300) + "}");
    expect(long.problem).toBe("not-json");
    expect(long.message.length).toBeLessThan(600);
  });

  it("an unfenced list is refused, never cut to its first object", () => {
    const r = fail(`[${GOOD.trim()}, ${GOOD.trim()}]`);
    expect(r.problem).toBe("not-json");
    expect(r.message).toContain("not a list");
  });

  it("a valid object after a prose line that starts with a brace is found", () => {
    const r = checkPaste("{not json, just words}\n" + GOOD.trim(), T);
    expect(r).toMatchObject({ ok: true, json: GOOD.trim() });
  });

  it("line and column count from the pasted reply, with prose and a fence before the error", () => {
    const r = fail('Here you go:\nand more\n```json\n{\n  "a": 1,\n  "b": ,\n  "c": 2\n}\n```');
    expect(r.message).toMatch(/line 6, column \d+/);
    expect(r.message).toContain('"b": ,');
  });

  it("the empty box's copy-back is only the sentence for the chat app", () => {
    const r = fail("   ");
    const back = pasteProblemBack("explain", "1", r.message);
    expect(back).toMatch(/^Send the answer as one fenced/);
    expect(back).not.toContain("nothing to check");
  });

  it("several blocks that each parse", () => {
    const r = fail("```json\n" + GOOD.trim() + "\n```\nor maybe\n```json\n" + GOOD.trim() + "\n```");
    expect(r.problem).toBe("several-blocks");
  });

  it("too large", () => {
    expect(fail("{" + " ".repeat(MAX_ANSWER_BYTES) + "}").problem).toBe("too-large");
  });

  it("the same for a reply nobody pasted: no chat app to say something to, and the person did not write it", () => {
    const of = (text: string): string => {
      const r = checkPaste(text, { output: "import-file" });
      return r.ok ? "" : replyProblemText(r);
    };
    expect(of('{"schemaVersion": 1, "objects": [')).toBe("The reply looks cut off: it ends at line 1 with brackets still open.");
    expect(of("```json\n{}\n```\nor\n```json\n{}\n```")).toBe("The reply has 2 separate JSON blocks, and dp cannot tell which one is the answer.");
    expect(of(" ")).toBe("The reply is empty.");
    expect(of("x".repeat(3 * 1024 * 1024))).toMatch(/^The reply is over \d+ KB, more than dp reads\.$/);
    // A line of the reply is quoted as it is.
    expect(of('{"a": Your reply, Say to the chat app: "no"}')).toBe('The JSON in the reply is not valid: line 1, column 7 ({"a": Your reply, Say to the chat app: "no"}).');
  });

  it("every failure message ends with a sentence to paste back to the chat app", () => {
    for (const t of ["", "```json\n{", "prose only", '{"a": ,}']) expect(fail(t).message).toMatch(/(Say to the chat app: ".+"\.?|Paste the chat app.+)$/s);
  });
});

describe("POST /api/bmo/handoff/result with a pasted reply", () => {
  const EXPLAIN = {
    task: "explain",
    diagram: "containers-internet-banking-system",
    lens: "architect",
  };
  async function setup() {
    const dir = demoDir();
    const c = client(dir);
    const pv = await ok(c.post("/api/bmo/preview", { ...EXPLAIN, route: "handoff" }));
    await ok(c.post("/api/bmo/handoff", { ...EXPLAIN, hash: pv.hash }));
    return c;
  }
  it.each([
    ["cut-off", "```json\n" + GOOD.trim().slice(0, 50)],
    ["prose-wrapped", "Sure! The API is great."],
    ["not-json", '{"statements": ,}'],
    ["several-blocks", "```json\n" + GOOD.trim() + "\n```\n```json\n" + GOOD.trim() + "\n```"],
    ["empty", "   "],
  ])("%s answers 422 with the problem and the paste-back text", async (problem, reply) => {
    const c = await setup();
    const r = await c.post("/api/bmo/handoff/result", { ...EXPLAIN, reply });
    expect(r.status).toBe(422);
    const j = r.json();
    expect(j.problem).toBe(problem);
    expect(j.errors).toHaveLength(1);
    expect(j.errors[0].message).toBe(j.detail);
    expect(j.pasteBack).toMatch(problem === "empty" ? /^Send the answer as one fenced/ : /^dp could not use your answer/);
  });

  it("prose around a valid block is accepted", async () => {
    const c = await setup();
    const res = await ok(
      c.post("/api/bmo/handoff/result", {
        ...EXPLAIN,
        reply: "Here it is:\n```json\n" + GOOD.trim() + "\n```\nThanks!",
      }),
    );
    expect(res.answer.shown).toHaveLength(1);
    expect(res.pasteNotes).toEqual([PASTE_WRAPPED_NOTE]);
  });

  it("a wrong hash is 409 stale, before the reply is looked at", async () => {
    const c = await setup();
    const r = await c.post("/api/bmo/handoff/result", {
      ...EXPLAIN,
      lens: "engineer",
      reply: "```json\n{",
    });
    expect(r.status).toBe(409);
    expect(r.json().stale).toBe(true);
  });

  it("an answer for another task is refused with a plain message", async () => {
    const c = await setup();
    const decision = JSON.stringify({
      title: "x",
      context: "y",
      decision: "z",
      alternatives: [],
      affects: [],
    });
    const r = await c.post("/api/bmo/handoff/result", {
      ...EXPLAIN,
      reply: decision,
    });
    expect(r.status).toBe(422);
    expect(r.json().errors[0].message).toMatch(/Allowed here: statements, unknowns/);
  });
});
