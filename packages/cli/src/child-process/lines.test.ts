import { describe, expect, test } from 'vitest';
import { orderOf, orders } from '../../../contract/test/growth.ts';
import { lineOf } from './index.ts';

const kibibyte = 1_024;

describe('the line a text is printed as', () => {
  test.each([
    ['https', 'at https://user:password@host/path', 'at https://host/path'],
    ['a scheme of several parts', 'git+ssh://git@host/repo.git', 'git+ssh://host/repo.git'],
    ['a scheme that starts with a digit', '1x://token@host', '1x://host'],
    ['a scheme after an underscore', 'npm_https://user:password@host', 'npm_https://host'],
  ])('leaves out the credentials of a URL, with %s', (_, text, line) => {
    const printed = lineOf(text);

    expect(printed).toBe(line);
  });

  test.each([
    'user:pass/word',
    'user:pass?word',
    'user:pass#word',
    'user:pass@word',
    'user:1/word',
    'to/ken',
  ])(
    'leaves out the credentials %s of a URL, whose reserved characters no one escaped',
    (credentials) => {
      const printed = lineOf(`GET http://${credentials}@host:80/api/@org%2fx - not found`);

      expect(printed).toBe('GET http://host:80/api/@org%2fx - not found');
    },
  );

  test('leaves out every short credential of a URL, unless it ends in /', () => {
    const passwords = textsUpTo(4, ['s', '1', '/', '?', '#', '@', ':', '%', '\\', "'"]);
    const paths = ['', '/', '/x', '/@org%2fx', '/api/npm/@org%2fx', '/@org/x/-/x-1.0.0.tgz'];
    const cases = ['user:', ''].flatMap((user) =>
      passwords.flatMap((password) =>
        paths.map((path) => ({ url: `http://${user}${password}@host:80${path}`, password, path })),
      ),
    );

    const wrong = cases.filter(({ url, password, path }) => {
      const isPlaceAlone = lineOf(`GET ${url} - no`) === `GET http://host:80${path} - no`;
      return isPlaceAlone === password.endsWith('/');
    });

    expect(wrong.slice(0, 5)).toEqual([]);
  });

  test('leaves out the query of a URL', () => {
    const printed = lineOf('GET https://host/x.tgz?signature=secret - no');

    expect(printed).toBe('GET https://host/x.tgz - no');
  });

  test('keeps the version of a package in the path of a file', () => {
    const text = "Cannot find module 'file:///p/node_modules/.pnpm/@org+x@1.0.0/x.ts'";

    const printed = lineOf(text);

    expect(printed).toBe(text);
  });

  test.each([
    ['a URL', 'a.'],
    ['an escape sequence', ';#'],
    ['scopes', '/@'],
    ['hosts', '://a'],
  ])('is made in time that grows with the length of the text, after the start of %s', (_, part) => {
    const run = (size: number) => {
      const repeated = part.repeat(size / part.length);
      const text = `\u001b a://b${repeated}\u001b${repeated}`;
      return () => lineOf(text);
    };

    const order = orderOf(run, { small: 4 * kibibyte, large: 32 * kibibyte }, orders.linear);

    expect(order).toBeLessThan(orders.linear);
  });
});

/** Every text of one to `length` of the characters. */
function textsUpTo(length: number, characters: readonly string[]): readonly string[] {
  const texts: string[] = [];
  let longest = [''];
  for (let size = 1; size <= length; size++) {
    longest = longest.flatMap((text) => characters.map((character) => text + character));
    for (const text of longest) {
      texts.push(text);
    }
  }
  return texts;
}
