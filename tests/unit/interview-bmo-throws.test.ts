/** An answer of BMO's that dp cannot put on the cards of the import interview (COD-17, Wave 15b): dp's own questions go on as they are without BMO, and one note says what to do. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { writeRun } from "../../src/assistant/interviewBmo.js";
import { suggest } from "../../src/assistant/interviewSuggest.js";
import { interviewResponse, loadInterview, scanMark } from "../../src/import/importStatus.js";
import { tmpDir } from "./helpers.js";
import { REPOS, Walk } from "./interviewWalkFixture.js";

vi.mock("../../src/assistant/interviewSuggest.js", async (actual) => {
  const real = await actual<typeof import("../../src/assistant/interviewSuggest.js")>();
  return { ...real, suggest: vi.fn(real.suggest) };
});

afterEach(() => void vi.unstubAllEnvs());

describe("an answer of BMO's that cannot be read onto the cards", () => {
  it("blocks no question of dp's: the same bytes as without it, no problem, and one note", () => {
    vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
    const w = new Walk(tmpDir(), REPOS["a monorepo"]!).begin();
    const description = "Has the prices.";
    writeRun(w.dir, "c1", {
      at: w.now(),
      by: "Ann",
      task: "import-level",
      template: "import-level@2.0.0",
      backend: "api",
      model: "a model",
      scan: scanMark(w.dir),
      file: { schemaVersion: 1, level: "c1", objects: [{ id: "depot", type: "system", name: "Depot", external: true, description }], relationships: [] },
    });
    const look = (o = {}) => interviewResponse(loadInterview(w.main, w.drafts, o));
    expect(JSON.stringify(look())).toContain(description);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(suggest).mockImplementation(() => {
      throw new Error("no such thing");
    });
    const { bmo, ...rest } = look();
    const own = look({ bmo: false });
    expect(JSON.stringify(rest)).toBe(JSON.stringify(own));
    expect(own.sections!.length).toBeGreaterThan(2);
    expect(rest.problem).toBeNull();
    expect(bmo!.notes).toEqual([{ section: "", text: "What BMO said cannot be shown on these questions now. Ask BMO again to replace it." }]);
    expect(bmo!.suggestions).toEqual([]);
    // An answer is saved as ever.
    w.say("c1:ask:outside", "none");
    expect(w.card("c1:ask:outside").state).toBe("answered");
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
