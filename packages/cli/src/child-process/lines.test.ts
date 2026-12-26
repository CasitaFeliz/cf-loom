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
    ['a URL', '', 'a.'],
    ['an escape sequence', '\u001b', ';#'],
  ])(
    'is made in time that grows with the length of the text, after the start of %s',
    (_, start, part) => {
      const run = (size: number) => {
        const text = `${start}${part.repeat(size / part.length)}`;
        return () => lineOf(text);
      };

      const order = orderOf(run, { small: 4 * kibibyte, large: 32 * kibibyte }, orders.linear);

      expect(order).toBeLessThan(orders.linear);
    },
  );
});
