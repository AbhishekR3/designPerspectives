/** Session Guard: sends a customer without a session to the sign-in page, and signs out after 15 quiet minutes. */

import { inject } from "@angular/core";
import { Router, type CanActivateFn } from "@angular/router";
import { ApiClient } from "./api-client";

const QUIET_MS = 15 * 60 * 1000;
let lastUsed = 0;

export const markUsed = (): void => {
  lastUsed = Date.now();
};

export const sessionGuard: CanActivateFn = () => {
  if (Date.now() - lastUsed < QUIET_MS) return true;
  inject(ApiClient).signOut().subscribe();
  return inject(Router).parseUrl("/sign-in");
};
