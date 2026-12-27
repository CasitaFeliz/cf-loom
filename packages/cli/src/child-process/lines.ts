/** Where a URL's user or host starts; a file URL has neither. */
const authorityStart = /(?<!file):\/\//;

/** The first line of a text, without the white space around it. */
export function firstLineOf(text: string): string {
  return text.trim().split('\n', 1)[0] ?? '';
}

/**
 * A text on one line, without control characters, and of a URL in it only what names a place:
 * never its user, password or query.
 */
export function lineOf(text: string): string {
  return text
    .replace(/\S+/g, shownOf)
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim();
}

/** A word without the credentials of its URL: what stands before its host, and its query. */
function shownOf(word: string): string {
  const start = word.search(authorityStart);
  if (start === -1) {
    return word;
  }
  const host = start + 3;
  const [place = ''] = word.slice(hostOf(word, host)).split('?', 1);
  return `${word.slice(0, host)}${place}`;
}

/**
 * Where the host of a URL starts: after its last `@`, since a password may hold a `/`, `?` or `#`
 * no one escaped, but for one that opens a scope (`/@org`).
 */
function hostOf(word: string, start: number): number {
  let at = word.lastIndexOf('@');
  while (at > start && word[at - 1] === '/') {
    at = word.lastIndexOf('@', at - 1);
  }
  return Math.max(start, at + 1);
}
