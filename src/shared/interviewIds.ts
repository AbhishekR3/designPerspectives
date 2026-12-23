/**
 * The IDs of the guided import's cards that come from BMO (COD-17, Wave 15b), written and read in one place: what BMO found and dp did
 * not (`bmo:<section>:object:<slug>`, `bmo:<section>:line:<from>><to>`) and a question of BMO's, which is an item of the checklist
 * (`check:<item ID>`). Pure, no Node and no DOM: the page reads them too. The server writes them through `bmoIds`
 * (src/import/interviewFamilies.ts), which makes the slug of a name. The IDs are part of the format of interview.json.
 */

export type BmoCardId =
  /** `section`: `c1`, `c2` or `c3:<container ID>`. */
  { kind: "object"; section: string; slug: string } | { kind: "line"; section: string; from: string; to: string } | { kind: "check"; item: string };

/** The marks that separate the parts of a card ID do not stay in a part: a name in another alphabet, or an ID of main, can hold them. */
const part = (text: string): string => text.replace(/[#/>~:]/g, "-");

export const bmoObjectId = (section: string, slug: string): string => `bmo:${section}:object:${part(slug)}`;
export const bmoLineId = (section: string, from: string, to: string): string => `bmo:${section}:line:${part(from)}>${part(to)}`;
export const checkCardId = (item: string): string => `check:${item}`;

/** What the ID of such a card says, or null for any other ID and for one with an empty part. */
export function readBmoId(id: string): BmoCardId | null {
  if (id.startsWith("check:")) return id.length > 6 ? { kind: "check", item: id.slice(6) } : null;
  // The last two parts hold no ":", so a container whose ID has one is read whole.
  const [, section, kind, rest] = /^bmo:(c1|c2|c3:.+):(object|line):([^#/~:]+)$/s.exec(id) ?? [];
  if (section === undefined || rest === undefined) return null;
  const ends = rest.split(">");
  if (ends.length !== (kind === "line" ? 2 : 1) || ends.includes("")) return null;
  return kind === "line" ? { kind, section, from: ends[0]!, to: ends[1]! } : { kind: "object", section, slug: rest };
}
