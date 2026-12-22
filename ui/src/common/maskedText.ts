/** Which masked values can never be sent as they are (Wave 5b, SEC-02). Pure. */

/** A file whose name, or a folder it is in, starts with a dot: its values stay hidden whatever is chosen. */
export const alwaysHidden = (file: string): boolean => file.split(/[\\/]/).some((part) => part.startsWith(".") && part !== "." && part !== "..");

export const ALWAYS_HIDDEN_TEXT = "always hidden: a file whose name or folder starts with a dot";
