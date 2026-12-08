declare const token: unique symbol;

/**
 * A text as it stands on a line: one item no reader of the line splits, since every text from
 * outside cf-loom in it was written by a writer that returns a Token, or is a literal of cf-loom's
 * own. See Runtime in the root ARCHITECTURE.md.
 */
export type Token = string & { readonly [token]: true };

/** A text a line takes as one item: a Token, or a literal of cf-loom's own; a wide `string` is a Token it lacks. */
export type OneItem<Name> = Name extends Token
  ? Name
  : Name extends string
    ? Record<never, never> extends Record<Name, true>
      ? Token
      : Name
    : Token;

/** The names of a list or a record, each one item: a Token or a literal of cf-loom's own. */
export type OneItemEach<Names extends readonly string[]> = Names & {
  readonly [Position in keyof Names]: OneItem<Names[Position]>;
};

/** What an item of a list or a record may be made of on a line without quotes: no separator and no line break. */
const itemCharacters = 'A-Za-z0-9_@/$.:+~-';

const itemText = new RegExp(`^[${itemCharacters}]+$`);

/** What an Endpoint's identity may be on a line without quotes: a method of the item class, a space, a `/` and the item class and `{}`. */
const endpointIdentityText = new RegExp(`^[${itemCharacters}]+ /[{}${itemCharacters}]*$`);

/** What a key of a path may be on a line without quotes: an item's characters but the dot that separates keys. */
const keyText = /^[A-Za-z0-9_@/$-]+$/;

/**
 * A text from outside cf-loom as an item of a list or a record: itself when made of the item
 * class and not a bare closing word, else as JSON.
 */
export function wordOf(text: string): Token {
  const isPlain = itemText.test(text) && text !== 'and' && text !== 'or';
  return (isPlain ? text : JSON.stringify(text)) as Token;
}

/**
 * An Endpoint's identity as a line writes it: itself when its method is of the item class and its
 * path is a `/` and the item class and `{}`, `GET /orders/{}`, else as JSON. It is no item of its
 * own, since a site writes it among other words.
 */
export function endpointIdentityTextOf(identity: string): string {
  return endpointIdentityText.test(identity) ? identity : JSON.stringify(identity);
}

/**
 * A text as a key of a path stands on a line: itself when made of the path class, else as JSON.
 * A bare `and` or `or` stands as itself, so it is no item of a list; `wordOf` writes a path as one.
 */
export function tokenOf(text: string): string {
  return keyText.test(text) ? text : JSON.stringify(text);
}

/**
 * One item of several words, separated by spaces, `orderPlaced svc.event.OrderCreated.v1 o-1`:
 * each part is a Token or a literal, and a part that is itself a record reads as its words.
 */
export function recordWordsOf<const Words extends readonly string[]>(
  words: OneItemEach<Words>,
): Token {
  return words.join(' ') as Token;
}

/** A path of keys and positions on a line, joined by dots, each key as `tokenOf` writes it: `body.items.0."a.b"`. */
export function dottedPathOf(path: readonly (string | number)[]): string {
  return path.map((step) => tokenOf(String(step))).join('.');
}
