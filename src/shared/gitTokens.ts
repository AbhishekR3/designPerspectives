/**
 * The saved credentials that can be git tokens (SEC-06, DRF-07): which providers they have, and the host and the user name that go with
 * each. Read by the server, the CLI and the page. Pure.
 */

import type { CredentialProvider } from "./types.js";

/** `host`: the one a token gets when none is typed (null: none, since "other" can be anything). `user`: what git signs in as; the token is the password. */
export const GIT_TOKENS = {
  github: { host: "github.com", user: "x-access-token" },
  gitlab: { host: "gitlab.com", user: "oauth2" },
  other: { host: null, user: "git" },
} as const satisfies Partial<Record<CredentialProvider, { host: string | null; user: string }>>;

export type GitTokenProvider = keyof typeof GIT_TOKENS;

export const isGitTokenProvider = (provider: string): provider is GitTokenProvider => Object.hasOwn(GIT_TOKENS, provider);

/** Whether a saved credential is a token for a git host and does not say which. One of the provider "other" can be for anything, so it is not asked. */
export const lacksHost = (c: { provider: string; host?: string }): boolean => c.host === undefined && isGitTokenProvider(c.provider) && GIT_TOKENS[c.provider].host !== null;

/** Said of a git token that was saved without a host, by a dp that did not ask for one: which host it is for is never guessed. */
export const NO_TOKEN_HOST = "Type the token again to say which host it is for.";
