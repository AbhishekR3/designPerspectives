import { useUnsavedGuard } from "./useUnsavedGuard";

/** `useUnsavedGuard` for a screen that calls hooks after an early return: render this where the form is shown. */
export function UnsavedGuard({ dirty, message, onDiscard }: { dirty: boolean; message?: string; onDiscard?(): void }) {
  useUnsavedGuard(dirty, { message, onDiscard });
  return null;
}
