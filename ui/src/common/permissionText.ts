/** The server's refusals write the name of a permission as code (`edit`). A page shows text, so there the name stands without the marks. Pure. */

import { isHubPermission, isProjectPermission } from "../../../src/shared/permissions.js";

/** "You need `edit` here" as a page says it: "You need the permission edit here". Any other text in such marks stays as it is. */
export const plainPermissions = (text: string): string =>
  text.replace(/(\bneeds? )?`([a-z.]+)`/gi, (all, need: string | undefined, name: string) =>
    isProjectPermission(name) || isHubPermission(name) ? `${need ? `${need}the permission ` : ""}${name}` : all,
  );
