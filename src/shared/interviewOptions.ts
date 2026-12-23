/**
 * The options of the guided interview's fields (COD-17). A list that several cards share stands once in the section, and a field
 * only names it (`InterviewOptions`). This is the one reading of such a name: the plan, the check of a save and the page all ask
 * here, so an option can never be offered on the page and refused by the server. Pure, no Node and no DOM.
 */

import type { FilledCard, FilledField, InterviewCard, InterviewField, InterviewOption, InterviewOptions } from "./types.js";

export type InterviewLists = Readonly<Record<string, InterviewOption[]>>;

const NONE: InterviewOption[] = [];

/** The options in the order they are shown. */
export function optionsOf(options: InterviewOptions, lists: InterviewLists): InterviewOption[] {
  if (Array.isArray(options)) return options;
  const { list, but } = options;
  const all = Object.hasOwn(lists, list) ? lists[list]! : NONE;
  return but === undefined ? all : all.filter((o) => o.id !== but);
}

export function filledField(f: InterviewField, lists: InterviewLists): FilledField {
  if (f.kind === "pick" || f.kind === "ticks") return { ...f, options: optionsOf(f.options, lists) };
  if (f.kind !== "rows") return f;
  return { ...f, columns: f.columns.map(({ options, ...c }) => (options ? { ...c, options: optionsOf(options, lists) } : c)) };
}

export const filledCard = (card: InterviewCard, lists: InterviewLists): FilledCard => ({
  ...card,
  fields: card.fields.map((f) => filledField(f, lists)),
  choices: card.choices.map(({ fields, ...c }) => (fields ? { ...c, fields: fields.map((f) => filledField(f, lists)) } : c)),
});

/** The lists the fields of these cards name, sorted. */
export function listsNamed(cards: readonly Pick<InterviewCard, "fields" | "choices">[]): string[] {
  const out = new Set<string>();
  const add = (o: InterviewOptions | undefined): void => {
    if (o && !Array.isArray(o)) out.add(o.list);
  };
  for (const c of cards)
    for (const f of [...c.fields, ...c.choices.flatMap((x) => x.fields ?? [])]) {
      if (f.kind === "pick" || f.kind === "ticks") add(f.options);
      else if (f.kind === "rows") f.columns.forEach((k) => add(k.options));
    }
  return [...out].sort();
}
