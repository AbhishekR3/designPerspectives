/** The demo's own notes stand clear: at the usual window sizes no sticky note and no comment note of a fresh demo covers a box, another note or a control, on the containers diagram, the same diagram in the sample draft, and the landscape (REC-02, REC-03). */

import { expect, openDiagram, test } from "./fixtures.js";

test.use({ sampleNotes: true });

const SIZES = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1500, height: 950 },
  { width: 1920, height: 1080 },
];
const CONTAINERS = "containers-internet-banking-system";
const DRAFT = "?m=draft%3Atell-customers-when-a-payment-is-held&c=base";
// The sample draft adds a box, so the automatic layout differs from the main model's.
const NOTES: [string, string, string[]][] = [
  ["the containers diagram", CONTAINERS, ["sticky-st-demo-rate-limits", "note-c-0de0000001"]],
  ["the landscape", "landscape", ["sticky-st-demo-landscape"]],
  ["the containers diagram of the sample draft", CONTAINERS + DRAFT, ["sticky-st-demo-rate-limits", "note-c-0de0000001"]],
];

for (const [name, diagram, notes] of NOTES)
  test(`the notes of the demo cover no box and are not covered: ${name}`, async ({ page }) => {
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.reload(); // fitted to this window, as a person opens it
      await openDiagram(page, diagram);
      for (const id of notes) await expect(page.getByTestId(id)).toBeVisible();
      const found = await page.evaluate((ids) => {
        const all = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].filter((n) => !n.dataset.id?.startsWith("boundary:")).map((n) => ({ id: n.dataset.id ?? "", el: n }));
        const own = ids.map((id) => ({ id, el: document.querySelector<HTMLElement>(`[data-testid="${id}"]`)! }));
        const over = (a: DOMRect, b: DOMRect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        const problems: string[] = [];
        for (const note of own) {
          const r = note.el.getBoundingClientRect();
          for (const other of [...all, ...own]) {
            if (other === note) continue;
            const b = other.el.getBoundingClientRect();
            const share = Math.round((100 * over(r, b)) / (b.width * b.height));
            if (over(r, b) > 0) problems.push(`${note.id} covers ${share}% of ${other.id}`);
          }
          // Nothing lies over it either (the Add palette, the bars, the side panel): each corner and the middle belong to the note.
          for (const [x, y] of [
            [r.left + 4, r.top + 6],
            [r.right - 4, r.top + 6],
            [r.left + 4, r.bottom - 6],
            [r.right - 4, r.bottom - 6],
            [r.left + r.width / 2, r.top + r.height / 2],
          ] as const)
            if (!note.el.contains(document.elementFromPoint(x, y))) problems.push(`${note.id} is covered at ${Math.round(x)},${Math.round(y)}`);
        }
        return { boxes: all.length, problems };
      }, notes);
      expect(found.boxes).toBeGreaterThan(10);
      expect(found.problems, `${size.width}x${size.height}`).toEqual([]);
    }
  });
