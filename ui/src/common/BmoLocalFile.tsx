/**
 * BMO and a file on this computer (Wave 16b): a reference to a file on this computer can be used for one run. The
 * preview lists the files that can be picked (one at most); picking builds the preview again, so its hash covers the
 * file. Nothing remembers the pick: the owner of the choice starts without one for the next run.
 */

import type { BmoLocalFileRead, BmoPickableLocalFile } from "../types";
import { plural } from "./plural";

function size(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
}

export function BmoLocalFilePick({ files, picked, read, onPick }: { files: readonly BmoPickableLocalFile[]; picked: string | null; read?: BmoLocalFileRead; onPick(path: string | null): void }) {
  if (!files.length && !read) return null;
  return (
    <div className="bmo-local-files" data-testid="bmo-local-files">
      <h4>Files on this computer</h4>
      <p className="muted small">
        Use one referenced text file for this run only. dp reads it now, hides values that look secret, and shows it in the preview. The preview is then built again, and you confirm the new one.
      </p>
      <ul>
        {files.map((f) => (
          <li key={f.path}>
            <label className="check">
              <input
                type="checkbox"
                checked={picked === f.path}
                onChange={() => onPick(picked === f.path ? null : f.path)}
                aria-label={`Use ${f.name} for one run`}
                data-testid={`bmo-local-pick-${f.path}`}
              />
              <span>
                <strong>{f.name}</strong>
                {/* As in the strip of files: a label that differs from the path shows the path, so a reference cannot name another file. */}
                {f.name !== f.path && (
                  <>
                    {" "}
                    <span className="muted small att-path" data-testid="bmo-local-path">
                      {f.path}
                    </span>
                  </>
                )}{" "}
                <span className="muted small">Use this file for one run</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {read && read.sent && (
        <p className="small" data-testid="bmo-local-file">
          Goes with the prompt: <strong>{read.name}</strong>, {size(read.bytes)}, {plural(read.redactions, "value")} hidden.
        </p>
      )}
      {read && !read.sent && (
        <p className="warn-note small" data-testid="bmo-local-file">
          <strong>{read.name}</strong> was read but does not go with the prompt: {read.notSent ?? "it was left out"}.
        </p>
      )}
    </div>
  );
}
