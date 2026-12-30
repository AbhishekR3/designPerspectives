/** A decision in a static export (REC-04, PRO-18): a document to read, with no history and nothing to press but links. */

import { expect, openSite, test } from "./exportSite.js";
import { KEY, onlyToRead } from "./decisionHelpers.js";

test("nothing in it can be changed, it says nothing of a history, and a link leads to another decision", async ({ page, site }) => {
  await openSite(page, site, `#/d/${KEY}?p=decisions/0007`);
  await onlyToRead(page);
  await expect(page.getByTestId("decision-history")).toHaveCount(0);
  await expect(page.getByTestId("decision-new")).toHaveCount(0);
  await expect(page.getByTestId("decision-delete")).toHaveCount(0);
  await page
    .getByTestId("decision-record")
    .getByRole("button", { name: /^0001 / })
    .first()
    .click();
  await expect(page.getByTestId("decision-record").locator(".dec-num").first()).toHaveText("0001");
  await onlyToRead(page);
});
