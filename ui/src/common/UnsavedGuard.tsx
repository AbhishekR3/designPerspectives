import { useUnsavedGuard } from "./useUnsavedGuard";

/** `useUnsavedGuard` for a screen that calls hooks after an early return: render this where the form is shown. */
export function UnsavedGuard({ dirty, message }: { dirty: boolean; message?: string }) {
  useUnsavedGuard(dirty, message);
  return null;
}
