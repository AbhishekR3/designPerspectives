/** The IDs of the guided import's cards that come from BMO (Wave 15b, COD-17): what BMO found and dp did not, and BMO's questions. Each is read back as it was written, whatever a name or a container's ID holds. */

import { describe, expect, it } from "vitest";
import { bmoIds, cardIds, readBmoId } from "../../src/import/interviewFamilies.js";
import { INTERVIEW_LIMITS } from "../../src/import/interviewState.js";

describe("the ID of a card that comes from BMO", () => {
  it("is what interview.json and the page know it by", () => {
    expect([bmoIds.object("c2", "Audit log"), bmoIds.object("c3:api", "Rate limiter"), bmoIds.line("c1", "own", "Acme Bank"), bmoIds.line("c2", "api", "Audit log"), bmoIds.check("q-1")]).toEqual([
      "bmo:c2:object:audit-log",
      "bmo:c3:api:object:rate-limiter",
      "bmo:c1:line:own>acme-bank",
      "bmo:c2:line:api>audit-log",
      "check:q-1",
    ]);
  });

  it("is read back, whatever stands in a name or in a container's ID", () => {
    const names = ["Audit log", "a>b", "a~about", "c2:api#row", "Заказы: склад/резерв", "__proto__", "line", "object", "x\ny", "?!"];
    for (const section of ["c1", "c2", "c3:api", "c3:1:object", "c3:a:line:b", "c3:x\ny"]) {
      for (const name of names) {
        const of = readBmoId(bmoIds.object(section, name));
        expect(of, `${section} ${name}`).toMatchObject({ kind: "object", section });
        const slug = of?.kind === "object" ? of.slug : "";
        expect(slug).toMatch(/^[^#/>~:]+$/);
        // A line calls the thing what its own card does.
        expect(readBmoId(bmoIds.line(section, name, "own")), `${section} ${name}`).toEqual({ kind: "line", section, from: slug, to: "own" });
      }
    }
    expect(readBmoId(bmoIds.check("a:b~about"))).toEqual({ kind: "check", item: "a:b~about" });
  });

  it("is the same for one name in other letter case and spacing, and never another thing's", () => {
    expect(bmoIds.object("c2", " audit   LOG ")).toBe(bmoIds.object("c2", "Audit log"));
    const ids = ["c1", "c2", "c3:a", "c3:b"].flatMap((s) => [bmoIds.object(s, "x"), bmoIds.line(s, "x", "y"), bmoIds.line(s, "y", "x")]);
    expect(new Set([...ids, bmoIds.check("x")]).size).toBe(ids.length + 1);
    expect(bmoIds.line("c3:api", "x".repeat(200), "y".repeat(200)).length).toBeLessThan(INTERVIEW_LIMITS.cardId);
  });

  it("is null for a name that leaves nothing, for a part too many or too few, and for the ID of any other card", () => {
    const none = [bmoIds.object("c2", " "), bmoIds.line("c2", "", "api"), bmoIds.line("c2", "api", " "), bmoIds.check("")];
    const wrong = [
      "",
      "bmo:",
      "bmo:x",
      "bmo:c2",
      "bmo:c2:object",
      "bmo:c4:object:x",
      "bmo:c3:object:x",
      "bmo:c3::object:x",
      "bmo:c2:object:a>b",
      "bmo:c2:line:a",
      "bmo:c2:line:a>b>c",
      "bmo:c2:thing:x",
      "checks:x",
    ];
    const others = [cardIds.part("api"), cardIds.partLine("api", "db"), cardIds.about(cardIds.element("api")), cardIds.component("bmo:c2:object:x"), "about:name", "constructor"];
    for (const id of [...none, ...wrong, ...others]) expect(readBmoId(id), JSON.stringify(id)).toBeNull();
  });
});
