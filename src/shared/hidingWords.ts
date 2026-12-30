/**
 * What dp says when a role's "Cannot see" list hides something (Wave 19, SEC-04), once for the server, the page and the CLI. None of these
 * sentences names, counts or places what is hidden: where a sentence depended on it, the difference would tell.
 */

/** A change that would reach something the person cannot see, whatever it is about. */
export const PARTS_HIDDEN = "This contains parts you cannot see; ask someone who can.";

/** An area that shows or needs the whole project (code import, the figures of the code scan, System Testing, traces, commit and push). */
export const NEEDS_WHOLE = "This needs someone who can see the whole project.";

/** The one line in the user menu of a person whose role has a rule. */
export const ROLE_HIDES = "Your role does not show you everything in this project.";
/** What `open` lets a person do whose role has a "Cannot see" list ("What can I do here?"), in place of the permission's own sentence. */
export const OPEN_PARTLY = "Open the project and read what is in it, except what the role cannot see.";

/** Beside a total or a count. */
export const VISIBLE_ONLY = "visible parts only";

/** The mark on a box, and on a flow. */
export const HIDDEN_LINKS = "connects to parts you cannot see";
export const HIDDEN_STEPS = "has steps you cannot see";

/** What a comment is about when the version the person sees does not hold it: hidden, deleted, or only in a draft. The three read alike. */
export const HIDDEN_TARGET = "something that is not in what you can see";

/** In place of the words of a commit or a draft that touches hidden parts. */
export const HIDDEN_COMMIT = "A change with parts you cannot see";
export const HIDDEN_DRAFT = "A draft with parts you cannot see";

/** Under the history of a decision, for every role with a list, also where nothing was left out: it must not tell that something was. */
export const HISTORY_ENDS = "The list ends at the first change that your role does not show you, if there is one.";

/** In place of the reason a rule was not checked, when it names something hidden. */
export const HIDDEN_NOT_CHECKED = "Some of this could not be checked in the parts you can see.";

/** A version that dp cannot take apart (two objects share an ID) is not shown at all to a person with a rule: nothing says what would be hidden. */
export const CANNOT_FILTER = "This version of the model has problems that must be fixed before your role can see it. Ask someone who can see the whole project.";

/** For a person who manages roles: what a role's "Cannot see" list leaves out ("What can Sam do here?"). */
export const roleCannotSee = (tags: readonly string[]): string => `This role cannot see what has one of these tags: ${tags.join(", ")}.`;

/** The line of the BMO preview, of `dp context` and of the export's report. */
export const builtFor = (role: string): string => `Built for ${role}: parts you cannot see are left out.`;
