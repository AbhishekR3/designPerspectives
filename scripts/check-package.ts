/**
 * Checks what `npm pack` would publish: only the folders and files package.json lists, nothing private (local notes, .dp settings, keys,
 * credentials, PDFs, test output), and the files the app needs to start. Run it with `npx tsx scripts/check-package.ts`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Folders that may ship (the folders in package.json `files`), and the files npm always adds. */
export const ALLOWED_FOLDERS = ["dist", "static", "static-export", "demo"];
export const ALLOWED_FILES = ["package.json", "README.md", "LICENSE"];
/**
 * Files the package cannot work without. No file imports the export's process: dp starts it by its path. The licences of what is in the page
 * have to be with each copy of it.
 */
export const REQUIRED_FILES = [
  "static/index.html",
  "static/assets/licences.txt",
  "static/assets/logos.json",
  "static-export/assets/app.js",
  "static-export/assets/licences.txt",
  "dist/cli.js",
  "dist/export/exportProcess.js",
  "dist/help/corpus.json",
];

const FORBIDDEN_FOLDERS = ["local", ".dp", "test-results", "playwright-report", "node_modules"];
const FORBIDDEN_NAMES = ["credentials.key", "credentials.json", "bmo.json", "users.json"];

/** Why a path may not ship, or undefined. `.env` files are forbidden unless the name has `.example.` (the demo ships config.example.env). */
function forbidden(p: string): string | undefined {
  const parts = p.split("/");
  const name = parts[parts.length - 1] ?? "";
  const folder = parts.slice(0, -1).find((s) => FORBIDDEN_FOLDERS.includes(s));
  if (folder) return `${p}: private or generated folder "${folder}/" must not ship`;
  if (name.toLowerCase().endsWith(".pdf")) return `${p}: PDF files must not ship`;
  if (name.toLowerCase().endsWith(".map")) return `${p}: sourcemaps must not ship (they point at src/, which is not in the package)`;
  if (FORBIDDEN_NAMES.includes(name)) return `${p}: "${name}" must not ship`;
  if ((name === ".env" || name.endsWith(".env") || name.startsWith(".env.")) && !name.includes(".example.")) return `${p}: env file must not ship`;
  return undefined;
}

/** Returns the problems with a list of package paths (empty = fine). */
export function checkPackageFiles(paths: string[], folders: string[] = ALLOWED_FOLDERS, files: string[] = ALLOWED_FILES): string[] {
  const problems: string[] = [];
  for (const p of paths) {
    const why = forbidden(p);
    if (why) problems.push(why);
    else if (!files.includes(p) && !folders.some((f) => p.startsWith(`${f}/`))) problems.push(`${p}: outside what package.json lists (${folders.map((f) => `${f}/`).join(", ")}, ${files.join(", ")})`);
  }
  for (const r of REQUIRED_FILES) if (!paths.includes(r)) problems.push(`${r}: required file is missing`);
  if (!paths.some((p) => p.startsWith("demo/"))) problems.push("demo/: no demo file in the package");
  return problems;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { files?: string[] };
  const listed = (pkg.files ?? []).map((f) => f.replace(/\/$/, ""));
  const folders = listed.filter((f) => !f.includes("."));
  const out = execFileSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--json"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  const info = (JSON.parse(out) as { files: { path: string }[]; unpackedSize: number }[])[0];
  if (!info) throw new Error("npm pack --json gave no result");
  const problems = checkPackageFiles(
    info.files.map((f) => f.path),
    folders.length > 0 ? folders : ALLOWED_FOLDERS,
  );
  if (problems.length > 0) {
    console.error(`Package contents check failed:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`Package contents ok: ${info.files.length} files, ${(info.unpackedSize / 1024 / 1024).toFixed(1)} MB unpacked.`);
}
