import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { orderOf, orders, type Sizes } from '../../test/growth.ts';
import { anUnidentifiedPackage, aRootPackage } from '../../test/root-package.ts';
import { defineEndpoint, defineGroup, defineService, type Endpoint, openEnum } from '../index.ts';
import { failureLineOf, type Root, type RootPackage, validateRoot } from '../internal/index.ts';

/** The lines `generate` prints for a Root. */
function linesOf(root: Root, given: Partial<RootPackage> = {}): readonly string[] {
  const validated = validateRoot(root, aRootPackage(root, given));
  return validated.kind === 'invalid' ? validated.failures.map(failureLineOf) : [];
}

/** A number written at one width, so a name costs the same at either size of a shape. */
const numbered = (index: number) => String(index).padStart(6, '0');

/** One Endpoint for each body, its success body an object of the fields given. */
function serviceOf(bodies: readonly Readonly<Record<string, z.ZodType>>[]): Root {
  const endpoints: Endpoint[] = bodies.map((fields, index) =>
    defineEndpoint({
      name: `e${numbered(index)}`,
      method: 'GET',
      path: `/e${numbered(index)}`,
      visibility: 'public',
      description: 'd',
      success: { status: 200, body: z.object(fields) },
    } as never),
  );
  const group = defineGroup({ name: 'shapes', description: 'Shapes', endpoints } as never);
  return defineService({ name: 'orders-service', groups: [group] });
}

/** `count` bodies, each with the fields `fieldsOf` gives its index. */
function bodiesOf(count: number, fieldsOf: (index: number) => Record<string, z.ZodType>) {
  return Array.from({ length: count }, (_, index) => fieldsOf(index));
}

/** A def with the id given, holding the fields given and itself. */
function aDef(id: string, fields: Readonly<Record<string, z.ZodType>>): z.ZodType {
  const def: z.ZodType = z
    .object({
      ...fields,
      get self() {
        return z.array(def);
      },
    })
    .meta({ id });
  return def;
}

/** `count` defs, each holding the one before and what `fieldsOf` gives it, the first holding `leaf`. */
function chainOf(
  count: number,
  leaf: Readonly<Record<string, z.ZodType>>,
  fieldsOf: (held: z.ZodType) => Record<string, z.ZodType> = (held) => ({ p: held }),
): readonly z.ZodType[] {
  const defs: z.ZodType[] = [aDef(`c${numbered(0)}`, leaf)];
  for (let index = 1; index < count; index++) {
    defs.push(aDef(`c${numbered(index)}`, fieldsOf(defs[index - 1] as z.ZodType)));
  }
  return defs;
}

const last = (defs: readonly z.ZodType[]) => defs.at(-1) as z.ZodType;

/** A recursive schema no id names. */
function anUnnamedCycle(): z.ZodType {
  const cycle: z.ZodType = z.object({
    get next() {
      return z.array(cycle);
    },
  });
  return cycle;
}

/** `count` cycles no id names, as the fields of one schema with no id. */
function cyclesIn(count: number): z.ZodType {
  const fields: Record<string, z.ZodType> = {};
  for (let index = 0; index < count; index++) {
    fields[`w${numbered(index)}`] = anUnnamedCycle();
  }
  return z.object(fields);
}

const longest = (lines: readonly string[]) => Math.max(...lines.map((line) => line.length));

const chainSizes: Sizes = { small: 2000, large: 16000 };
const smallSizes: Sizes = { small: 250, large: 2000 };

/**
 * The order a Root's lines grow by with its size, and what they are at both sizes, each Root built
 * once.
 */
function grownOf(rootOf: (size: number) => Root, sizes: Sizes) {
  const roots = new Map<number, Root>();
  const built = (size: number) => {
    const root = roots.get(size) ?? rootOf(size);
    roots.set(size, root);
    return root;
  };
  const order = orderOf(
    (size) => {
      const root = built(size);
      return () => linesOf(root);
    },
    sizes,
    orders.linear,
  );
  return { order, small: linesOf(built(sizes.small)), large: linesOf(built(sizes.large)) };
}

describe('failure lines: a chain of defs, at size', () => {
  test('ids each holding the one before and a date are one line each, none longer for the chain', () => {
    const rootOf = (size: number) =>
      serviceOf([{ top: last(chainOf(size, { at: z.date() }, (p) => ({ p, at: z.date() }))) }]);

    const { order, small, large } = grownOf(rootOf, chainSizes);

    expect([small.length, large.length]).toEqual([chainSizes.small, chainSizes.large]);
    expect(longest(large)).toBe(longest(small));
    expect(order).toBeLessThan(orders.linear);
  });

  test('links each a union over the one before, which reaches an Open Enum, are one line for each union and date', () => {
    const rootOf = (size: number) => {
      const leaf = { o: openEnum(['a']), at: z.date() };
      const defs = chainOf(size, leaf, (held) => ({
        u: z.union([held, z.string()]),
        at: z.date(),
      }));
      return serviceOf([{ top: last(defs) }]);
    };

    const { order, small, large } = grownOf(rootOf, chainSizes);

    expect([small.length, large.length]).toEqual([
      2 * chainSizes.small - 1,
      2 * chainSizes.large - 1,
    ]);
    expect(longest(large)).toBe(longest(small));
    expect(order).toBeLessThan(orders.linear);
  });

  const dated = (size: number) => last(chainOf(size, { at: z.date() }));

  test.for([
    [
      'a chain of n defs that n Endpoints hold',
      (size: number) => {
        const top = dated(size);
        return serviceOf(bodiesOf(size, () => ({ top })));
      },
    ],
    [
      'a chain of n defs that 50 Endpoints hold',
      (size: number) => {
        const top = dated(size);
        return serviceOf(bodiesOf(50, () => ({ top })));
      },
    ],
    [
      'a chain of 50 defs that n Endpoints hold',
      (size: number) => {
        const top = dated(50);
        return serviceOf(bodiesOf(size, () => ({ top })));
      },
    ],
  ] as const)('a date in the last of %s is one line', ([, rootOf]) => {
    const { order, small, large } = grownOf(rootOf, chainSizes);

    expect(large).toEqual([`defs.c${numbered(0)} at not allowed: z.date() (use z.iso.datetime())`]);
    expect(small).toEqual(large);
    expect(order).toBeLessThan(orders.linear);
  });

  test('ids on no cycle, each holding the one before and a date, are two lines each, none longer for the chain', () => {
    const rootOf = (size: number) => {
      let before: z.ZodType = z.object({ at: z.date() }).meta({ id: `n${numbered(0)}` });
      for (let index = 1; index < size; index++) {
        before = z.object({ p: before, at: z.date() }).meta({ id: `n${numbered(index)}` });
      }
      return serviceOf([{ top: before }]);
    };

    const { order, small, large } = grownOf(rootOf, chainSizes);

    expect([small.length, large.length]).toEqual([2 * chainSizes.small, 2 * chainSizes.large]);
    expect(longest(large)).toBe(longest(small));
    expect(order).toBeLessThan(orders.linear);
  });

  test('refused ids on no cycle, each holding the one before and a date and each a field of the body, are two lines each', () => {
    const rootOf = (size: number) => {
      const links: z.ZodType[] = [z.object({ at: z.date() }).meta({ id: `n-${numbered(0)}` })];
      for (let index = 1; index < size; index++) {
        const held = { p: last(links), at: z.date() };
        links.push(z.object(held).meta({ id: `n-${numbered(index)}` }));
      }
      return serviceOf([Object.fromEntries(links.map((link, at) => [`f${numbered(at)}`, link]))]);
    };

    const { order, small, large } = grownOf(rootOf, smallSizes);

    expect([small.length, large.length]).toEqual([2 * smallSizes.small, 2 * smallSizes.large]);
    expect(longest(large)).toBe(longest(small));
    expect(order).toBeLessThan(orders.linear);
  });

  test('schemas with one taken id, each holding the one before, are one line', () => {
    const rootOf = (size: number) => {
      let before: z.ZodType = aDef('same', {});
      for (let index = 1; index < size; index++) {
        before = aDef('same', { p: before });
      }
      return serviceOf([{ top: before }]);
    };

    const { order, small, large } = grownOf(rootOf, chainSizes);

    expect(large).toEqual(['defs.same not allowed: two schemas with .meta({ id: "same" })']);
    expect(small).toEqual(large);
    expect(order).toBeLessThan(orders.linear);
  });

  test('a schema with no id that n defs and n Endpoints hold is one line naming each', () => {
    const rootOf = (size: number) => {
      const shared = z.object({ at: z.date() });
      return serviceOf(
        bodiesOf(size, (index) => ({ d: aDef(`d${numbered(index)}`, { l: shared }), s: shared })),
      );
    };

    const { order, small, large } = grownOf(rootOf, chainSizes);

    expect([small.length, large.length]).toEqual([1, 1]);
    expect(large[0]?.split(/defs\.|endpoints\./)).toHaveLength(2 * chainSizes.large + 1);
    expect(order).toBeLessThan(orders.linear);
  });

  test('defs exported by a package with no version are one line each, none longer for their number', () => {
    const told = (size: number) => {
      const exported: Record<string, z.ZodType> = {};
      for (let index = 0; index < size; index++) {
        exported[`x${numbered(index)}`] = aDef(`x${numbered(index)}`, {});
      }
      const identity = { kind: 'unversioned', packageName: '@org/definitions' } as const;
      const packages = [anUnidentifiedPackage(identity, exported)];
      return linesOf(serviceOf([exported]), { packages });
    };

    const small = told(smallSizes.small);
    const large = told(smallSizes.large);

    expect([small.length, large.length]).toEqual([smallSizes.small, smallSizes.large]);
    expect(longest(large)).toBe(longest(small));
  });

  test('a date and a cycle no id names under n defs that n Endpoints hold are two lines', () => {
    const rootOf = (size: number) => {
      const top = last(chainOf(size, { at: z.date(), c: anUnnamedCycle() }));
      return serviceOf(bodiesOf(size, () => ({ top })));
    };

    const { order, small, large } = grownOf(rootOf, chainSizes);

    expect([small.length, large.length]).toEqual([2, 2]);
    expect(longest(large)).toBe(longest(small));
    expect(order).toBeLessThan(orders.linear);
  });

  test('a cycle of 200 schemas no id names that n defs hold is one line', () => {
    const rootOf = (size: number) => {
      const ring: z.ZodType[] = [];
      for (let index = 0; index < 200; index++) {
        ring.push(
          z.object({
            get next() {
              return z.array(ring[(index + 1) % 200] as z.ZodType);
            },
          }),
        );
      }
      const held = ring[0] as z.ZodType;
      const fields: Record<string, z.ZodType> = {};
      for (let index = 0; index < size; index++) {
        fields[`f${numbered(index)}`] = aDef(`d${numbered(index)}`, { l: held });
      }
      return serviceOf([fields]);
    };

    const { order, small, large } = grownOf(rootOf, smallSizes);

    expect([small.length, large.length]).toEqual([1, 1]);
    expect(order).toBeLessThan(orders.linear);
  });

  test('40 defs that each of n Endpoints holds are one line each, none longer for the Endpoints', () => {
    const rootOf = (size: number) => {
      const fields: Record<string, z.ZodType> = {};
      for (let index = 0; index < 40; index++) {
        fields[`f${numbered(index)}`] = aDef(`d${numbered(index)}`, { at: z.date() });
      }
      return serviceOf(bodiesOf(size, () => fields));
    };

    const { order, small, large } = grownOf(rootOf, chainSizes);

    expect([small.length, large.length]).toEqual([40, 40]);
    expect(longest(large)).toBe(longest(small));
    expect(order).toBeLessThan(orders.linear);
  });
});

describe('failure lines: cycles no id names in one schema that many places hold, at size', () => {
  /** A schema of `cycles` cycles that `places` defs and `places` Endpoints hold. */
  function heldRoot(cycles: number, places: number): Root {
    const held = cyclesIn(cycles);
    return serviceOf(
      bodiesOf(places, (index) => ({ d: aDef(`d${numbered(index)}`, { l: held }), s: held })),
    );
  }

  test('50 cycles held by n places are one line each', () => {
    const { order, small, large } = grownOf((size) => heldRoot(50, size), smallSizes);

    expect([small.length, large.length]).toEqual([50, 50]);
    expect(order).toBeLessThan(orders.linear);
  });

  test('n cycles held by 50 places are one line each', () => {
    const { order, small, large } = grownOf((size) => heldRoot(size, 50), smallSizes);

    expect([small.length, large.length]).toEqual([smallSizes.small, smallSizes.large]);
    expect(order).toBeLessThan(orders.linear);
  });

  test('400 cycles held by 400 places are 400 lines', () => {
    const root = heldRoot(400, 400);

    const lines = linesOf(root);

    expect(lines).toHaveLength(400);
  });

  test('a schema with no id holding n dated schemas that lead back to it, each also a field of the body, is told at the first place of each', () => {
    const rootOf = (size: number) => {
      const children: Record<string, z.ZodType> = {};
      let holder: z.ZodType | undefined;
      for (let index = 0; index < size; index++) {
        children[`f${numbered(index)}`] = z.object({
          at: z.date(),
          get back() {
            return holder as z.ZodType;
          },
        });
      }
      holder = z.object(children);
      return serviceOf([{ b: holder, ...children }]);
    };

    const { order, small, large } = grownOf(rootOf, chainSizes);

    expect([small.length, large.length]).toEqual([chainSizes.small + 1, chainSizes.large + 1]);
    expect(longest(large)).toBe(longest(small));
    expect(order).toBeLessThan(orders.linear);
  });
});
