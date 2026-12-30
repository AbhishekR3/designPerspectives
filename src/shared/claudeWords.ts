/** What the page, the server and the commands say about Claude Code as BMO's way to an LLM (COD-20). Pure. */

/** The plans `claude auth status` names, as Anthropic writes them. */
export const CLAUDE_PLAN_LABEL: Readonly<Record<string, string>> = { free: "Claude Free", pro: "Claude Pro", max: "Claude Max", team: "Claude Team", enterprise: "Claude Enterprise" };

export const CLAUDE_SIGNED_OUT = "Claude Code is not signed in on this computer. Open a terminal, run claude and sign in, then try again.";

/** Where a prompt goes with this provider, after "to". */
export const CLAUDE_GOES =
  "Claude Code on this computer, which sends it to Anthropic with your sign-in. It counts toward the limits of your Claude plan, or toward your bill when you signed in without one.";

/** What Claude Code puts beside a prompt, which dP cannot switch off. */
export const CLAUDE_ADDS = "Claude Code adds a few fixed lines of its own and the e-mail address of your Claude account.";

/** Why it is closed where other people use the same dP. */
export const CLAUDE_ONE_PERSON =
  "Claude Code answers with the sign-in of one person, so BMO uses it only on a dP that this person has to themselves: it answers this computer alone, and no other person has an account in it.";

/** The models the page offers (the commands take any that the account has). What is said of them comes from dP's comparison of the three on BMO's own tasks (COD-10). */
export const CLAUDE_MODELS = [
  { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", hint: "good at nearly every task" },
  { id: "claude-opus-5-6", label: "Claude Opus 5.6", hint: "best at reviews, uses more of your plan" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", hint: "quick, uses the least, misses more" },
] as const;
