/**
 * Writes ui/src/licences.txt: the licences of what is in dp's page (scripts/licences.ts says how it is known). Run it after a package or a font of
 * the page changed, from the top of the repository, with the packages of ui/ installed:  npm run licences
 * Then build the page, which has the text in it. Building it fails when the text does not fit, so there is no check of its own.
 */

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LICENCES_FILE } from "./licences.js";

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../ui");
process.env.DP_LICENCES = "write";
const vite = (await import(pathToFileURL(path.join(UI, "node_modules/vite/dist/node/index.js")).href)) as { build(options: object): Promise<unknown> };
await vite.build({ root: UI, configFile: path.join(UI, "vite.config.ts"), logLevel: "warn", build: { write: false } });
console.log(`Wrote ${LICENCES_FILE}`);
