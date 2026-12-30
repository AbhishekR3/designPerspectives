/**
 * A text as one part of an address. An ID or a key from a file that somebody wrote by hand can hold half of a character pair, for which
 * `encodeURIComponent` throws, and one that throws while a page is drawn takes the whole page down: such a half is written as the replacement
 * character, the way the browser itself does it. Pure.
 */
export const encodePart = (text: string): string => encodeURIComponent(text.replace(/\p{Cs}/gu, "\ufffd"));
