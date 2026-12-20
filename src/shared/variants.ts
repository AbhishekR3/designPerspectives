/**
 * Variant flows (Wave 4), the pure part the UI uses: grouping the flows by the name of their variant group, and comparing
 * the steps of two variants. Pure: no Node or DOM imports.
 *
 * - `variantGroups`: groups by the exact `variantOf` name (in the order the first of each appears), each group's variants
 *   sorted by label (case ignored); then the flows that are in no group.
 * - `compareSteps`: the steps of two flows by longest common subsequence over (relationshipId, response). Returns the
 *   step indexes (0-based) only in A, only in B, and the matched pairs `[indexInA, indexInB]`.
 */

import type { Flow } from "./types.js";

export interface VariantGroup {
  name: string;
  /** Flows of the group with their label, sorted by label (case ignored, then as written). */
  variants: (Flow & { variant: string })[];
}

export function variantGroups(flows: readonly Flow[]): { groups: VariantGroup[]; ungrouped: Flow[] } {
  const groups: VariantGroup[] = [];
  const byName = new Map<string, VariantGroup>();
  const ungrouped: Flow[] = [];
  for (const f of flows) {
    if (!f.variant || !f.variantOf) {
      ungrouped.push(f);
      continue;
    }
    let g = byName.get(f.variantOf);
    if (!g) {
      g = { name: f.variantOf, variants: [] };
      byName.set(f.variantOf, g);
      groups.push(g);
    }
    g.variants.push(f as Flow & { variant: string });
  }
  const order = (a: string, b: string) => a.toLowerCase().localeCompare(b.toLowerCase()) || (a < b ? -1 : a > b ? 1 : 0);
  for (const g of groups) g.variants.sort((a, b) => order(a.variant, b.variant));
  return { groups, ungrouped };
}

/** The other variants of a flow's group, sorted by label (the flow itself is not in the list). */
export function otherVariants(flows: readonly Flow[], flow: Flow): (Flow & { variant: string })[] {
  if (!flow.variant || !flow.variantOf) return [];
  const g = variantGroups(flows).groups.find((x) => x.name === flow.variantOf);
  return g ? g.variants.filter((v) => v.key !== flow.key) : [];
}

export interface StepComparison {
  onlyA: number[];
  onlyB: number[];
  matched: [number, number][];
}

type Stepish = { relationshipId: string; response: boolean };

export function compareSteps(a: readonly Stepish[], b: readonly Stepish[]): StepComparison {
  const same = (i: number, j: number) => a[i]?.relationshipId === b[j]?.relationshipId && !!a[i]?.response === !!b[j]?.response;
  // lcs[i][j]: the length of the longest common subsequence of a[i..] and b[j..] (a row has b.length + 1 cells, one more than the steps).
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  const at = (i: number, j: number) => lcs[i]?.[j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) (lcs[i] as number[])[j] = same(i, j) ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const matched: [number, number][] = [];
  const onlyA: number[] = [];
  const onlyB: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (same(i, j)) matched.push([i++, j++]);
    else if (at(i + 1, j) >= at(i, j + 1)) onlyA.push(i++);
    else onlyB.push(j++);
  }
  while (i < a.length) onlyA.push(i++);
  while (j < b.length) onlyB.push(j++);
  return { onlyA, onlyB, matched };
}

/** A flow compared with the variant of its group that has `label`: that variant and the steps only in each; null when there is none. */
export function compareWithLabel(flows: readonly Flow[], flow: Flow, label: string): (StepComparison & { other: Flow & { variant: string } }) | null {
  const other = otherVariants(flows, flow).find((v) => v.variant === label);
  return other ? { other, ...compareSteps(flow.steps, other.steps) } : null;
}
