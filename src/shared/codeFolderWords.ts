/** What is said about the code folder of a hub project (HUB-04), the same by the server and on the page. */

/** Why a folder outside the hub is refused from where the person is, and where it is not: `dp serve` with another `--host` or an `--allow-host` cannot tell this computer from another one. */
export const ONLY_INSIDE_HUB =
  "Only a folder inside the hub can be chosen here. A folder outside it is chosen, or confirmed, in a browser on the computer that runs dP, while dp serve answers that computer alone, or named in hub.json and confirmed there with `dp serve HUB --hub --accept-code-folders`.";
