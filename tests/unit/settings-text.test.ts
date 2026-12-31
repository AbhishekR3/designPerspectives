/** Settings as the one way in (Wave 38b, MOD-14): which settings pages it links to, for whom and at which address (ui/src/common/settingsText.ts), and what a person who does not see the credentials is told of the key that BMO uses (`keptKey` in credentialText.ts). */

import { describe, expect, it } from "vitest";
import type { BmoProvider, HubInfo } from "../../src/shared/types.js";
import { keptKey } from "../../ui/src/common/credentialText.js";
import { asksForBmo, settingsLinks } from "../../ui/src/common/settingsText.js";

type May = Pick<HubInfo, "canManagePeople" | "canSetBmo" | "credentials">;
const RULES = "#/d/landscape?pr=shop&p=rules";
const EVERY: May[] = [true, false].flatMap((canManagePeople) =>
  [true, false].flatMap((canSetBmo) => (["manage", "check", null] as const).map((credentials) => ({ canManagePeople, canSetBmo, credentials }))),
);
const idsOf = (may: May, rules: string | null) => settingsLinks(may, rules).map((l) => l.id);
const hrefs = (may: May, rules: string | null): Record<string, string> => Object.fromEntries(settingsLinks(may, rules).map((l) => [l.id, l.href]));

describe("the links of Settings", () => {
  it("are there exactly for whom they are for, in every mix of permissions, always in the same order", () => {
    expect(EVERY).toHaveLength(12);
    for (const may of EVERY)
      for (const rules of [RULES, null]) {
        const wanted = [rules !== null && "rules", may.canManagePeople && "people", may.canSetBmo && "bmo", may.credentials !== null && "credentials"].filter(Boolean);
        expect(idsOf(may, rules), JSON.stringify({ ...may, rules })).toEqual(wanted);
      }
  });

  it("everything in a project of a person who may do everything, and nothing on a hub's page of one who may do nothing", () => {
    expect(hrefs({ canManagePeople: true, canSetBmo: true, credentials: "manage" }, RULES)).toEqual({
      rules: RULES,
      people: "#/people",
      bmo: "#/settings/credentials?part=bmo",
      credentials: "#/settings/credentials",
    });
    expect(settingsLinks({ canManagePeople: false, canSetBmo: false, credentials: null }, null)).toEqual([]);
  });

  it("BMO is a part of the Credentials page, and the whole page for a person who does not see the credentials", () => {
    for (const may of EVERY.filter((m) => m.canSetBmo)) {
      const { bmo } = hrefs(may, null);
      expect(asksForBmo(bmo!), JSON.stringify(may)).toBe(may.credentials !== null);
      expect(bmo!.split("?")[0]).toBe("#/settings/credentials");
    }
    // The other link to that page does not ask for the part.
    expect(asksForBmo(hrefs({ canManagePeople: true, canSetBmo: true, credentials: "check" }, null).credentials!)).toBe(false);
  });

  it("each has a name and says in a sentence what is there, and no two are the same", () => {
    const links = settingsLinks({ canManagePeople: true, canSetBmo: true, credentials: "manage" }, RULES);
    expect(links.map((l) => l.label)).toEqual(["Rules", "People and permissions", "BMO", "Credentials"]);
    for (const l of links) expect(l.about, l.id).toMatch(/^[A-Z].{10,}\.$/);
    for (const of of ["label", "about", "href", "icon"] as const) expect(new Set(links.map((l) => l[of])).size, of).toBe(4);
  });

  it("only that part of that address asks for BMO's settings", () => {
    for (const hash of ["#/settings/credentials?part=bmo", "#/settings/credentials?x=1&part=bmo"]) expect(asksForBmo(hash), hash).toBe(true);
    for (const hash of [
      "",
      "#",
      "#/settings/credentials",
      "#/settings/credentials?",
      "#/settings/credentials?part=",
      "#/settings/credentials?part=bmo2",
      "#/settings/credentials?bmo",
      "#/people?tab=bmo",
    ])
      expect(asksForBmo(hash), hash).toBe(false);
  });
});

describe("the key of BMO, for a person who does not see the credentials", () => {
  const PERMISSION = "“Add, change, test, back up and remove saved credentials”";
  const ANOTHER = `Only a person with the permission ${PERMISSION} can choose another one.`;
  const ONE = `Only a person with the permission ${PERMISSION} can choose one.`;
  const FIRST = "No key is named, so dP uses the first one that is stored for this provider.";
  const NONE = "No key is set, which is enough for a server on this computer only.";
  const without: Record<Exclude<BmoProvider, "ollama" | "claude-code">, string> = { anthropic: FIRST, openai: FIRST, "openai-compatible": NONE };
  const providers = Object.keys(without) as (keyof typeof without)[];

  it("one that is named is said by its name, and stays", () => {
    for (const provider of providers) {
      const now = { provider, credential: "team-key" };
      expect(keptKey(now, now)).toBe(`The credential “team-key” is set, and it stays when you save. ${ANOTHER}`);
      expect(keptKey(now, null)).toBe(keptKey(now, now));
    }
  });

  it("with none, what dP does then: it takes the first of the provider, and none for a server at a typed address", () => {
    for (const provider of providers) for (const saved of [{ provider }, null]) expect(keptKey({ provider }, saved), provider).toBe(`${without[provider]} ${ONE}`);
  });

  it("after another provider was chosen, that the key of the saved one is not used, and back at the saved one that it is", () => {
    for (const provider of providers)
      for (const other of [...providers, "ollama" as const].filter((p) => p !== provider)) {
        const saved = { provider: other, credential: "team-key" };
        expect(keptKey({ provider }, saved), `${other} to ${provider}`).toBe(
          `The credential “team-key” is for the provider that is saved now, so it is not used for this one. ${without[provider]} ${ONE}`,
        );
        // Nothing was dropped when none was named.
        expect(keptKey({ provider }, { provider: other })).toBe(`${without[provider]} ${ONE}`);
      }
  });

  it("never says that the key stays when it is not in what would be saved", () => {
    const saved = { provider: "anthropic" as const, credential: "team-key" };
    for (const form of [{ provider: "anthropic" as const }, { provider: "anthropic" as const, credential: "" }]) expect(keptKey(form, saved)).toBe(`${FIRST} ${ONE}`);
  });
});
