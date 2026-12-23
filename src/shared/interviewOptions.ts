/**
 * The options of the guided interview's fields (COD-17). A list that several cards share stands once in the section, and a field
 * only names it (`InterviewOptions`). This is the one reading of such a name: the plan, the check of a save and the page all ask
 * here, so an option can never be offered on the page and refused by the server. Pure, no Node and no DOM.
 */

import type { FilledCard, FilledField, InterviewCard, InterviewField, InterviewOption, InterviewOptions, InterviewTicks, InterviewValue } from "./types.js";

export type InterviewLists = Readonly<Record<string, InterviewOption[]>>;

const NONE: InterviewOption[] = [];

/** The options in the order they are shown. */
export function optionsOf(options: InterviewOptions, lists: InterviewLists): InterviewOption[] {
  if (Array.isArray(options)) return options;
  const { list, but, rowsOf } = options;
  const all = Object.hasOwn(lists, list) ? lists[list]! : NONE;
  return but === undefined && rowsOf === undefined ? all : all.filter((o) => o.id !== but && !(rowsOf !== undefined && o.id.startsWith(`${rowsOf}#`)));
}

const isTicks = (v: InterviewValue | undefined): v is InterviewTicks => typeof v === "object" && !Array.isArray(v) && Array.isArray(v.yes) && Array.isArray(v.no);

/**
 * The values of an answer with each picked thing under the name the lists have for it today. A part can go into another one, or
 * get a card of its own, after it was picked. `now` says where a thing went, or gives back what it was given. A pick that is in
 * the list under neither name stays as it is, and so does everything a person typed. The values of a save come here before their
 * check, so one of another kind than its field is left alone.
 */
export function picksNow(
  fields: readonly InterviewField[],
  values: Readonly<Record<string, InterviewValue>>,
  lists: InterviewLists,
  now: (id: string) => string,
): Readonly<Record<string, InterviewValue>> {
  const out: Record<string, InterviewValue> = {};
  for (const f of fields) {
    const v = Object.hasOwn(values, f.key) ? values[f.key] : undefined;
    const named = (o: InterviewOptions | undefined) => {
      if (!o || Array.isArray(o)) return null;
      const ids = new Set(optionsOf(o, lists).map((x) => x.id));
      return { ids, of: (id: string): string => (typeof id !== "string" || ids.has(id) || !ids.has(now(id)) ? id : now(id)) };
    };
    if (f.kind === "pick" && typeof v === "string") {
      const to = named(f.options)?.of(v) ?? v;
      if (to !== v) out[f.key] = to;
    } else if (f.kind === "ticks" && isTicks(v)) {
      const list = named(f.options);
      if (!list) continue;
      const yes = new Set(v.yes.map(list.of));
      const no = v.no.filter((id) => list.ids.has(id) && !yes.has(id));
      if (no.length < v.no.length || v.yes.some((id) => !yes.has(id))) out[f.key] = { yes: [...yes], no };
    } else if (f.kind === "rows" && Array.isArray(v)) {
      const picks = f.columns.flatMap((c) => ((list) => (list ? [{ key: c.key, list }] : []))(named(c.options)));
      const rows = (v as Record<string, string>[]).map((row) => {
        if (typeof row !== "object" || row === null) return row;
        const moved = picks.flatMap(({ key, list }) => (row[key] && list.of(row[key]) !== row[key] ? [[key, list.of(row[key])] as const] : []));
        return moved.length ? { ...row, ...Object.fromEntries(moved) } : row;
      });
      if (rows.some((r, n) => r !== v[n])) out[f.key] = rows;
    }
  }
  return Object.keys(out).length ? { ...values, ...out } : values;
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
