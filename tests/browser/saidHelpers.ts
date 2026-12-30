/** What a screen reader gets to say, and a computed colour as the contrast functions take it: what the specs of accessibility share. */

import type { Page } from "@playwright/test";

/** From here on, everything that a live region of the page comes to say, in its order. One that is switched off (`aria-live="off"`) says nothing. */
export async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const said: string[] = [];
    (window as unknown as { said: string[] }).said = said;
    const regions = '[role="status"], [role="alert"], [aria-live]';
    const last = new Map<Element, string>();
    const look = (first: boolean) => {
      for (const e of document.querySelectorAll(regions)) {
        const text = e.textContent!.trim();
        if (e.getAttribute("aria-live") === "off" || last.get(e) === text) continue;
        last.set(e, text);
        if (text && !first) said.push(text);
      }
    };
    look(true);
    new MutationObserver(() => look(false)).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { said: string[] }).said.splice(0));
}

/** `rgb(94, 225, 245)` as `#5ee1f5`. */
export const hexOf = (rgb: string): string =>
  `#${rgb
    .match(/\d+/g)!
    .slice(0, 3)
    .map((n) => Number(n).toString(16).padStart(2, "0"))
    .join("")}`;
