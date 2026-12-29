/**
 * The static export (`dp export`): the page carries a snapshot of the API answers in `window.__DP_EXPORT__`
 * (`data/index.js`). What `lazy` names (each diagram's answer, each attached file) is read when it is first asked for:
 * from the block with that name as its `id` in an export of one file, else from the data file, loaded by a script tag.
 * Export mode is decided only by that global: the normal build never has it. In export mode nothing is sent anywhere.
 */

import type { ExportData, ExportMeta } from "./types";

declare global {
  interface Window {
    __DP_EXPORT__?: ExportData;
    /** Paths the page asked for that the snapshot does not hold (tests read it). */
    __DP_EXPORT_MISSES__?: string[];
  }
}

export const exportData = (): ExportData | null => (typeof window === "undefined" ? null : (window.__DP_EXPORT__ ?? null));
export const isExport = (): boolean => exportData() !== null;
export const exportMeta = (): ExportMeta | null => exportData()?.meta ?? null;

const loading = new Map<string, Promise<unknown>>();

function miss(path: string): Error {
  (window.__DP_EXPORT_MISSES__ ??= []).push(path);
  return new Error(`Not in this snapshot: ${path}`);
}

/**
 * The block of an export of one file that stands for the file `name`, or null: an export in a folder has none. Looked for among the scripts
 * only: a line is drawn with its own ID on it, and an ID in a model can be any text, the name of a block too.
 */
export const exportBlock = (name: string): HTMLScriptElement | null => document.scripts.namedItem(name);

/** The snapshot's answer for an API path (the part after `/api`). Rejects when the snapshot does not hold it. */
export function snapshotAnswer(path: string): Promise<unknown> {
  const data = exportData();
  if (!data) return Promise.reject(new Error("Not an export"));
  if (Object.prototype.hasOwnProperty.call(data.answers, path)) return Promise.resolve(data.answers[path]);
  const file = Object.prototype.hasOwnProperty.call(data.lazy, path) ? data.lazy[path] : undefined;
  if (!file) return Promise.reject(miss(path));
  // Read at each call and not kept: the text stays in the page, and an attached file is large.
  const block = exportBlock(file);
  if (block) {
    try {
      return Promise.resolve(JSON.parse(block.textContent ?? "") as unknown);
    } catch {
      return Promise.reject(miss(path));
    }
  }
  let p = loading.get(path);
  if (!p) {
    p = new Promise<unknown>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = file;
      s.onload = () => {
        s.remove();
        if (Object.prototype.hasOwnProperty.call(data.answers, path)) resolve(data.answers[path]);
        else reject(miss(path));
      };
      s.onerror = () => {
        s.remove();
        loading.delete(path);
        reject(miss(path));
      };
      document.head.appendChild(s);
    });
    loading.set(path, p);
  }
  return p;
}

/** Drop an answer that a data file brought, so that it does not stay in memory: the next call loads the file again. */
export function forgetAnswer(path: string): void {
  const data = exportData();
  if (!data || !Object.prototype.hasOwnProperty.call(data.lazy, path)) return;
  delete data.answers[path];
  loading.delete(path);
}

/** Whether the snapshot holds an answer for an API path (outside an export: false). */
export function inSnapshot(path: string): boolean {
  const data = exportData();
  return !!data && (Object.prototype.hasOwnProperty.call(data.answers, path) || Object.prototype.hasOwnProperty.call(data.lazy, path));
}
