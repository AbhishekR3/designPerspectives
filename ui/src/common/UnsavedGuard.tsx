import { useUnsavedGuard } from "./useUnsavedGuard";
import type { GuardScope } from "./unsavedRegistry";

/** `useUnsavedGuard` for a screen that calls hooks after an early return: render this where the form is shown. */
export function UnsavedGuard({ dirty, scope, message, onDiscard }: { dirty: boolean; scope: GuardScope; message?: string; onDiscard?(): void }) {
  useUnsavedGuard(dirty, { scope, message, onDiscard });
  return null;
}
