import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { orderOf, orders } from '../../test/growth.ts';
import { cycleMeetingsOf, reentryGraph } from '../../test/random-reentries.ts';
import { seededNext } from '../../test/random-schemas.ts';
import { anInstalledPackage, aRootPackage } from '../../test/root-package.ts';
import {
  defineDefinitions,
  defineEndpoint,
  defineEvent,
  defineGroup,
  defineService,
  type Endpoint,
  type Event,
  openEnum,
} from '../index.ts';
import {
  failureLineOf,
  joinedOf,
  type Root,
  type RootPackage,
  siteTextOf,
  type Token,
  validateRoot,
} from '../internal/index.ts';

/** The lines `generate` prints for a Root. */
function linesOf(root: Root, given: Partial<RootPackage> = {}): readonly string[] {
  const validated = validateRoot(root, aRootPackage(root, given));
  return validated.kind === 'invalid' ? validated.failures.map(failureLineOf) : [];
}

/** An Endpoint named `name` at a route such as `GET /things`, answering a body of the fields given. */
function anEndpoint(name: string, route: string, fields: Readonly<Record<string, z.ZodType>>) {
  const [method, path] = route.split(' ');
  return defineEndpoint({
    name,
    method,
    path,
    visibility: 'public',
    description: 'd',
    success: { status: 200, body: z.object(fields) },
  } as never);
}

/** An Event named `name`, carrying a body of the fields given. */
function anEvent(name: string, fields: Readonly<Record<string, z.ZodType>>): Event {
  return defineEvent({
    name,
    version: 1,
    visibility: 'internal',
    description: 'd',
    body: z.object(fields),
  });
}

function serviceWith(endpoints: readonly Endpoint[], events: readonly Event[] = []): Root {
  const group = defineGroup({
    name: 'shapes',
    description: 'Shapes',
    ...(endpoints.length > 0 && { endpoints }),
    ...(events.length > 0 && { events }),
  } as never);
  return defineService({ name: 'orders-service', groups: [group] });
}

const date = 'not allowed: z.date() (use z.iso.datetime())';
const unionIsRefused =
  'not allowed: a z.union() reaching an openEnum() (use z.discriminatedUnion(), or one openEnum() of all the values)';

/** A recursive def holding a date, as a function so each test has a schema of its own. */
function dateTree() {
  const tree: z.ZodType = z
    .object({
      at: z.date(),
      get children() {
        return z.array(tree);
      },
    })
    .meta({ id: 'tree' });
  return tree;
}

describe('failure lines: a schema in a recursive def, reached from several sites', () => {
  test.for([
    ['in code point order', ['a', 'z']],
    ['against it', ['z', 'a']],
  ] as const)('a date in a def is one line at the def, its Endpoints declared %s', ([, order]) => {
    const tree = dateTree();
    const routes = { a: ['alpha', 'GET /a'], z: ['zed', 'GET /z'] } as const;
    const endpoints = order.map((key) => anEndpoint(routes[key][0], routes[key][1], { t: tree }));

    expect(linesOf(serviceWith(endpoints))).toEqual([`defs.tree at ${date}`]);
  });

  test('a cycle no id names is one line at its first site, naming the others', () => {
    const category: z.ZodType = z.object({
      get children() {
        return z.array(category);
      },
    });
    const endpoints = [
      anEndpoint('zed', 'GET /z', { c: category }),
      anEndpoint('alpha', 'GET /a', { l: z.object({ c: category }) }),
    ];

    expect(linesOf(serviceWith(endpoints))).toEqual([
      `endpoints.GET /a (alpha) success.body.l.c.children[] ${unnamedCycle} (also in endpoints.GET /z (zed))`,
    ]);
  });

  test('a def shared by an Event and an Endpoint is one line at the def', () => {
    const tree = dateTree();

    const lines = linesOf(
      serviceWith([anEndpoint('alpha', 'GET /a', { t: tree })], [anEvent('Grew', { t: tree })]),
    );

    expect(lines).toEqual([`defs.tree at ${date}`]);
  });

  test.for(['a', 'z'] as const)(
    'nested defs are told from the inner one, with %s first',
    (first) => {
      const inner: z.ZodType = z
        .object({
          at: z.date(),
          get children() {
            return z.array(inner);
          },
        })
        .meta({ id: 'inner' });
      const outer: z.ZodType = z
        .object({
          i: inner,
          get more() {
            return z.array(outer);
          },
        })
        .meta({ id: 'outer' });
      const endpoints = {
        a: anEndpoint('alpha', 'GET /a', { x: inner }),
        z: anEndpoint('zed', 'GET /z', { y: outer }),
      };
      const ordered = first === 'a' ? [endpoints.a, endpoints.z] : [endpoints.z, endpoints.a];

      expect(linesOf(serviceWith(ordered))).toEqual([`defs.inner at ${date}`]);
    },
  );

  test('a def of a Definitions Package says where it is declared', () => {
    const tree = dateTree();
    const installed = anInstalledPackage(defineDefinitions({}), { tree });
    const endpoints = [anEndpoint('alpha', 'GET /a', { t: tree })];

    expect(linesOf(serviceWith(endpoints), { packages: [installed] })).toEqual([
      `defs.tree at ${date} (declared in @org/definitions@4.2.0#tree)`,
    ]);
  });
});

describe('failure lines: an open union or intersection, reached from several sites', () => {
  test('a union shared by three Endpoints is one line naming the other two', () => {
    const choice = z.union([openEnum(['a', 'b']), z.number()]);
    const endpoints = ['c', 'a', 'b'].map((key) => anEndpoint(key, `GET /${key}`, { u: choice }));

    expect(linesOf(serviceWith(endpoints))).toEqual([
      `endpoints.GET /a (a) success.body.u ${unionIsRefused} (also in endpoints.GET /b (b) and endpoints.GET /c (c))`,
    ]);
  });

  test.for(['before', 'after'] as const)(
    'a union in a def used by two Endpoints, written %s the list, is one line at the def',
    (written) => {
      const choice = z.union([openEnum(['a']), z.number()]);
      const tree: z.ZodType = z
        .object({
          ...(written === 'before' && { k: choice }),
          get children() {
            return z.array(tree);
          },
          ...(written === 'after' && { k: choice }),
        })
        .meta({ id: 'tree' });
      const endpoints = [
        anEndpoint('zed', 'GET /z', { t: tree }),
        anEndpoint('alpha', 'GET /a', { t: tree }),
      ];

      expect(linesOf(serviceWith(endpoints))).toEqual([`defs.tree k ${unionIsRefused}`]);
    },
  );

  test('an intersection shared by two Endpoints is one line naming the other', () => {
    const both = z.intersection(
      z.object({ status: openEnum(['a']) }),
      z.record(z.string(), z.json()),
    );
    const endpoints = [
      anEndpoint('alpha', 'GET /a', { b: both }),
      anEndpoint('zed', 'GET /z', { b: both }),
    ];

    expect(linesOf(serviceWith(endpoints))).toEqual([
      'endpoints.GET /a (alpha) success.body.b not allowed: an intersection that is not of open objects reaching an openEnum() (use .extend()) (also in endpoints.GET /z (zed))',
    ]);
  });
});

describe('failure lines: the variants of a discriminated union', () => {
  test('two variants whose discriminator is no literal give a line each', () => {
    const shape = z.discriminatedUnion('type', [
      z.object({ type: z.string() }),
      z.object({ type: z.string(), x: z.number() }),
    ]);

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { s: shape })]));

    expect(lines).toEqual([
      'endpoints.GET /a (alpha) success.body.s<|0> not allowed: a discriminated union variant whose discriminator is not a literal',
      'endpoints.GET /a (alpha) success.body.s<|1> not allowed: a discriminated union variant whose discriminator is not a literal',
    ]);
  });

  test('two variants with one discriminator value, each refused, are one line beside the duplicate value', () => {
    const shape = z.discriminatedUnion('t', [
      z.object({ t: z.literal('a'), v: z.date() }),
      z.object({ t: z.literal('a'), v: z.date() }),
    ]);

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { x: shape })]));

    expect(lines).toEqual([
      'endpoints.GET /a (alpha) success.body.x not allowed: two discriminated union variants with the same discriminator value',
      `endpoints.GET /a (alpha) success.body.x<t="a">.v ${date}`,
    ]);
  });
});

describe('failure lines: a construct stacked on itself', () => {
  test.for([
    ['z.set() of a z.set()', () => z.set(z.set(z.string())), 'z.set()'],
    ['a .pipe() into a .pipe()', () => z.string().pipe(z.string().pipe(z.string())), '.pipe()'],
    ['.transform() twice', () => z.string().transform(String).transform(String), '.transform()'],
    ['.default() twice', () => z.string().default('a').default('b'), '.default()'],
  ] as const)('%s is one line', ([, stacked, construct]) => {
    const endpoint = anEndpoint('alpha', 'GET /a', { v: stacked() });

    expect(linesOf(serviceWith([endpoint]))).toEqual([
      `endpoints.GET /a (alpha) success.body.v not allowed: ${construct}`,
    ]);
  });
});

describe('failure lines: defs that hold defs', () => {
  /** Two defs that hold each other, the date in one of them, and an Endpoint entering each. */
  function mutualPair() {
    const either: z.ZodType = z
      .object({
        x: z.date(),
        get d() {
          return other;
        },
      })
      .meta({ id: 'eDef' });
    const other: z.ZodType = z
      .object({
        get e() {
          return either;
        },
      })
      .meta({ id: 'dDef' });
    return {
      a: anEndpoint('a', 'GET /a', { d: other }),
      b: anEndpoint('b', 'GET /b', { e: either }),
    };
  }

  test.for([
    ['a', 'b'],
    ['b', 'a'],
  ] as const)('a date in one of two defs is told from that def, declared %s', (order) => {
    const endpoints = mutualPair();

    const lines = linesOf(serviceWith(order.map((key) => endpoints[key])));

    expect(lines).toEqual([`defs.eDef x ${date}`]);
  });

  /** A chain of defs, each holding the next at two fields, so a body reaches the last by 2^depth paths. */
  function chainOf(depth: number, leaf: z.ZodType): z.ZodType {
    let next = aDef(`d${depth}`, { leaf });
    for (let level = depth - 1; level >= 0; level -= 1) {
      next = aDef(`d${level}`, { a: next, b: next });
    }
    return next;
  }

  const levels = 24;
  const deepest = `defs.d${levels} leaf`;

  test.for([
    ['a valid union', () => z.union([z.string(), z.number()]), []],
    ['a date', () => z.date(), [`${deepest} ${date}`]],
    [
      'an open union',
      () => z.union([openEnum(['x', 'y']), z.number()]),
      [`${deepest} ${unionIsRefused}`],
    ],
  ] as const)(
    '%s in the last of 24 defs, each holding the next twice, is told once',
    ([, leaf, told]) => {
      const toldAt = (depth: number) => {
        const endpoint = anEndpoint('alpha', 'GET /a', { t: chainOf(depth, leaf()) });
        return () => linesOf(serviceWith([endpoint]));
      };

      const lines = toldAt(levels)();
      const order = orderOf(toldAt, { small: 8, large: 16 }, orders.polynomial);

      expect(lines).toEqual(told);
      expect(order).toBeLessThan(orders.polynomial);
    },
  );
});

/** An Endpoint named `name` at a route such as `GET /things`, answering the body given. */
function answering(name: string, route: string, body: z.ZodType) {
  const [method, path] = route.split(' ');
  return defineEndpoint({
    name,
    method,
    path,
    visibility: 'public',
    description: 'd',
    success: { status: 200, body },
  } as never);
}

const unnamedCycle = 'not allowed: a cycle without .meta({ id }) (use .meta({ id }))';

describe('failure lines: a cycle of two schemas no id names', () => {
  /** `a` holding `b`, and `b` holding `a`, itself again and a date, its fields in the order given. */
  function cycleOf(order: 'a first' | 'date first', depth: 'shallow' | 'deep') {
    const first: z.ZodType = z.object({
      get b() {
        return second;
      },
    });
    const second: z.ZodType = secondOf(first, () => second, { order, depth });
    return { first, second };
  }

  /** The second schema, its getters written out, since a spread would call them. */
  function secondOf(
    first: z.ZodType,
    itself: () => z.ZodType,
    shape: { readonly order: 'a first' | 'date first'; readonly depth: 'shallow' | 'deep' },
  ): z.ZodType {
    if (shape.depth === 'deep') {
      return z.object({
        get a() {
          return first;
        },
        w: z.object({
          x: z.object({
            get b2() {
              return itself();
            },
          }),
        }),
        d: z.object({ e: z.date() }),
      });
    }
    if (shape.order === 'date first') {
      return z.object({
        d: z.date(),
        get a() {
          return first;
        },
        get b2() {
          return itself();
        },
      });
    }
    return z.object({
      get a() {
        return first;
      },
      get b2() {
        return itself();
      },
      d: z.date(),
    });
  }

  test.for([
    ['a first', 'shallow', ['b.a', 'b.d']],
    ['a first', 'deep', ['b.a', 'b.d.e']],
    ['date first', 'shallow', ['b.d', 'b.a']],
  ] as const)(
    'entered again inside its own walk, its fields %s and %s, tells each where it is',
    ([order, depth, [earlier, later]]) => {
      const { first } = cycleOf(order, depth);

      const lines = linesOf(serviceWith([answering('alpha', 'GET /a', first)]));

      const at = (path: string) => `endpoints.GET /a (alpha) success.body.${path}`;
      const told = { 'b.a': unnamedCycle, 'b.d': date, 'b.d.e': date };
      expect(lines).toEqual([`${at(earlier)} ${told[earlier]}`, `${at(later)} ${told[later]}`]);
    },
  );

  test.for([
    ['a', 'b'],
    ['b', 'a'],
  ] as const)(
    'with its other schema at an Endpoint, declared %s first, tells the cycle where each meets it',
    (order) => {
      const { first, second } = cycleOf('a first', 'deep');
      const endpoints = {
        a: answering('alpha', 'GET /a', first),
        b: anEndpoint('beta', 'GET /b', { q: second }),
      };

      const lines = linesOf(serviceWith(order.map((key) => endpoints[key])));

      expect([...lines].sort()).toEqual([
        `endpoints.GET /a (alpha) success.body.b.a ${unnamedCycle}`,
        `endpoints.GET /a (alpha) success.body.b.d.e ${date} (also in endpoints.GET /b (beta))`,
        `endpoints.GET /b (beta) success.body.q.a.b ${unnamedCycle}`,
      ]);
    },
  );

  test.for(['a first', 'the def first'] as const)(
    'holding a def that reaches back, its fields %s, is one line naming the def and the Endpoint',
    (order) => {
      const first: z.ZodType = z.object({
        get b() {
          return second;
        },
      });
      const second: z.ZodType =
        order === 'a first'
          ? z.object({
              get a() {
                return first;
              },
              get c() {
                return held;
              },
            })
          : z.object({
              get c() {
                return held;
              },
              get a() {
                return first;
              },
            });
      const held: z.ZodType = z
        .object({
          get back() {
            return first;
          },
          get kids() {
            return z.array(held);
          },
        })
        .meta({ id: 'c' });

      const lines = linesOf(serviceWith([answering('alpha', 'GET /a', first)]));

      expect(lines).toEqual([`defs.c back.b.a ${unnamedCycle} (also in endpoints.GET /a (alpha))`]);
    },
  );

  test.for([
    ['the cycle', 'the def'],
    ['the def', 'the cycle'],
  ] as const)(
    'reached through a def another declaration holds, declared %s first, is one line at the def',
    (order) => {
      const { cycle, def } = cycleThroughDef();
      const declarations = {
        'the cycle': answering('alpha', 'GET /a', cycle),
        'the def': answering('gamma', 'GET /c', def),
      };

      const lines = linesOf(serviceWith(order.map((key) => declarations[key])));

      expect([...lines].sort()).toEqual([
        `defs.c back.b.a ${unnamedCycle} (also in endpoints.GET /a (alpha))`,
        `defs.c when ${date}`,
      ]);
    },
  );
});

/** `cycle` holding `second`, which holds the def `def` before `cycle` again; `def` holds a date and reaches back to `cycle`. */
function cycleThroughDef() {
  const cycle: z.ZodType = z.object({
    get b() {
      return second;
    },
  });
  const second: z.ZodType = z.object({
    get c() {
      return def;
    },
    get a() {
      return cycle;
    },
  });
  const def: z.ZodType = named(
    z.object({
      when: z.date(),
      get back() {
        return cycle;
      },
      get kids() {
        return z.array(def);
      },
    }),
    'c',
  );
  return { cycle, def };
}

/** A schema with the id given that holds the fields given and a list of itself. */
function looped(id: string, fields: Readonly<Record<string, z.ZodType>>): z.ZodType {
  const def: z.ZodType = z
    .object({
      ...fields,
      get kids() {
        return z.array(def);
      },
    })
    .meta({ id });
  return def;
}

/** A cycle no id names, holding the fields given before the list of itself. */
function unnamed(fields: Readonly<Record<string, z.ZodType>>): z.ZodType {
  const cycle: z.ZodType = z.object({
    ...fields,
    get next() {
      return z.array(cycle);
    },
  });
  return cycle;
}

const onNoCycle = (id: string) =>
  `not allowed: .meta({ id: "${id}" }) on a schema that lies on no cycle (use .meta({ id }) only on a recursive schema)`;

const nodeless =
  'not allowed: a cycle through z.lazy(), unions and intersections alone, which zod cannot parse';

describe('failure lines: what a schema with an id refuses of itself', () => {
  test('a def that admits null is told at the def', () => {
    const node: z.ZodType = z
      .object({
        get next() {
          return node;
        },
      })
      .nullable()
      .meta({ id: 'node' });

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { n: node })]));

    expect(lines).toEqual([
      'defs.node not allowed: .meta({ id: "node" }) on a schema that admits null (use .meta({ id }) on the schema inside, and .nullable() on each use)',
    ]);
  });

  test('a refused id is told at the def it names', () => {
    const tree = looped('2-tree', {});

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { t: tree })]));

    expect(lines).toEqual([
      'defs.2-tree not allowed: .meta({ id: "2-tree" }) (use a camelCase name)',
    ]);
  });

  test.for(['cc', 'bb'] as const)(
    'a nodeless cycle is told at its id first in code point order, entered at %s',
    (entry) => {
      const first: z.ZodType = z.lazy(() => second).meta({ id: 'cc' });
      const second: z.ZodType = z.lazy(() => first).meta({ id: 'bb' });
      const schema = entry === 'cc' ? first : second;

      const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { n: schema })]));

      expect(lines).toEqual([`defs.bb ${nodeless}`]);
    },
  );

  test('an id on a schema on no cycle is told at the def, with what it holds below it', () => {
    const money = z.object({ at: z.date() }).meta({ id: 'money' });

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { m: money })]));

    expect(lines).toEqual([`defs.money ${onNoCycle('money')}`, `defs.money at ${date}`]);
  });

  test.for([
    ['the first Endpoint', ['a', 'z']],
    ['the second Endpoint', ['z', 'a']],
  ] as const)(
    'two schemas with one id put what each holds at one def, the shared lines from the first declaration, with %s listed first',
    ([, order]) => {
      const declared = {
        a: anEndpoint('alpha', 'GET /a', { x: looped('money', { at: z.date(), own: z.any() }) }),
        z: anEndpoint('zed', 'GET /z', {
          y: looped('money', { at: z.date(), its: z.set(z.string()) }),
        }),
      };

      const refusals = refusalsOf(serviceWith(order.map((key) => declared[key])));

      const told = refusals.map(({ line, declaration }) => [
        line,
        declaration === declared.a ? 'a' : 'z',
      ]);
      expect([...told].sort()).toEqual([
        ['defs.money at not allowed: z.date() (use z.iso.datetime())', 'a'],
        ['defs.money its not allowed: z.set()', 'z'],
        ['defs.money not allowed: two schemas with .meta({ id: "money" })', 'a'],
        ['defs.money own not allowed: z.any() (use z.record() or z.json())', 'a'],
      ]);
    },
  );

  test('a refused id below a cycle no id names keeps what its schema holds at its def', () => {
    const note = z.object({ at: z.date() }).meta({ id: 'a-note' });
    const cycle = unnamed({ note });

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { f: cycle })]));

    expect([...lines].sort()).toEqual([
      'defs.a-note at not allowed: z.date() (use z.iso.datetime())',
      'defs.a-note not allowed: .meta({ id: "a-note" }) (use a camelCase name)',
      `endpoints.GET /a (alpha) success.body.f.next[] ${unnamedCycle}`,
    ]);
  });

  const dated = () => ({ at: z.date() });

  test.for([
    ['a refused id on a cycle', '2-tree', () => looped('2-tree', dated())],
    ['a refused id on no cycle', '2-x', () => z.object(dated()).meta({ id: '2-x' })],
    [
      'an id beside a title on a cycle',
      'tree',
      () => looped('tree', dated()).meta({ id: 'tree', title: 'Tree' }),
    ],
    [
      'an id beside a title on no cycle',
      'tree',
      () => z.object(dated()).meta({ id: 'tree', title: 'Tree' }),
    ],
  ] as const)(
    '%s starts a count of its own, so reached deep it has the lines it has reached directly, in either order',
    ([, id, make]) => {
      const held = make();
      let below = held;
      for (let depth = 0; depth < 254; depth++) {
        below = z.array(below);
      }
      const direct = anEndpoint('alpha', 'GET /a', { t: held });
      const deep = anEndpoint('zed', 'GET /z', { t: below });

      const alone = linesOf(serviceWith([direct]));
      const directFirst = linesOf(serviceWith([direct, deep]));
      const deepFirst = linesOf(serviceWith([deep, direct]));

      expect(alone).toContain(`defs.${id} at ${date}`);
      expect([...directFirst].sort()).toEqual([...alone].sort());
      expect([...deepFirst].sort()).toEqual([...alone].sort());
    },
  );

  test('a nodeless cycle held by a cycle no id names is told at its def', () => {
    const loop: z.ZodType = z.lazy(() => z.union([loop, z.string()])).meta({ id: 'loop' });
    const cycle = unnamed({ n: loop });

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { f: cycle })]));

    expect([...lines].sort()).toEqual([
      `defs.loop ${nodeless}`,
      `endpoints.GET /a (alpha) success.body.f.next[] ${unnamedCycle}`,
    ]);
  });

  test('an id on a field’s .optional() is told at its field’s place', () => {
    const field = z.string().optional().meta({ id: 'note' });

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { f: field })]));

    expect(lines).toEqual([
      'endpoints.GET /a (alpha) success.body.f not allowed: .meta({ id }) on .optional() (use .meta({ id }) on the schema inside)',
    ]);
  });
});

describe('failure lines: a schema with no id, held by several places', () => {
  test('one held by two defs and an Endpoint is one line at the first def, naming the other places', () => {
    const shared = z.object({ at: z.date() });

    const lines = linesOf(
      serviceWith([
        anEndpoint('alpha', 'GET /a', {
          s: shared,
          x: looped('xx', { l: shared }),
          y: looped('yy', { l: shared }),
        }),
      ]),
    );

    expect(lines).toEqual([`defs.xx l.at ${date} (also in defs.yy and endpoints.GET /a (alpha))`]);
  });

  test('a cycle no id names that two defs hold is one line at the first', () => {
    const cycle = unnamed({});
    const held: z.ZodType = z.object({ back: cycle });

    const lines = linesOf(
      serviceWith([
        anEndpoint('alpha', 'GET /a', {
          y: looped('yy', { l: held }),
          x: looped('xx', { l: held }),
        }),
      ]),
    );

    expect(lines).toEqual([`defs.xx l.back.next[] ${unnamedCycle} (also in defs.yy)`]);
  });

  test.for([
    ['side by side', {}],
    ['with another export between them', { ab: z.string() }],
  ] as const)(
    'one exported under two names, %s, is one line for each refusal, naming the other',
    ([, between]) => {
      const cycle = unnamed({ at: z.date() });
      const rootExports = { a: cycle, ...between, b: cycle };

      const lines = linesOf(defineDefinitions({}), { rootExports });

      expect(lines).toEqual([
        `exports.a at ${date} (also in exports.b)`,
        `exports.a next[] ${unnamedCycle} (also in exports.b)`,
      ]);
    },
  );

  test.for([
    ['the cycle with the dropped id first', ['GET /a', 'GET /z']],
    ['the other cycle first', ['GET /z', 'GET /a']],
  ] as const)(
    'met again on two cycles, one through a dropped id, is one line with the hint of its first place, %s',
    ([, [throughA, throughB]]) => {
      const hub: z.ZodType = z.object({
        get b() {
          return dropped;
        },
        get c() {
          return plain;
        },
      });
      const dropped: z.ZodType = z
        .object({
          get self() {
            return z.array(dropped);
          },
          get a() {
            return hub;
          },
        })
        .meta({ id: 'lost' })
        .describe('d');
      const plain: z.ZodType = z.object({
        get a() {
          return hub;
        },
      });

      const lines = linesOf(
        serviceWith([
          anEndpoint('alpha', throughA, { q: hub }),
          anEndpoint('zed', throughB, { q: dropped }),
        ]),
      );

      const first = throughA === 'GET /a' ? 'b.a' : 'a.c.a';
      const hint =
        throughA === 'GET /a'
          ? '(use .meta({ id: "lost" }) last: zod drops it at any later call)'
          : '(use .meta({ id }))';
      expect(lines.filter((line) => line.includes(`.q.${first} `))).toEqual([
        expect.stringContaining(
          `success.body.q.${first} not allowed: a cycle without .meta({ id }) ${hint} (also in `,
        ),
      ]);
    },
  );

  test.for(['d', 'next'] as const)(
    'one on a cycle, entered again inside a def it holds, gives the same lines with %s written first',
    (first) => {
      const dFirst: z.ZodType = z.object({
        at: z.date(),
        get d() {
          return def;
        },
        get next() {
          return z.array(outer);
        },
      });
      const nextFirst: z.ZodType = z.object({
        at: z.date(),
        get next() {
          return z.array(outer);
        },
        get d() {
          return def;
        },
      });
      const outer = first === 'd' ? dFirst : nextFirst;
      const def = looped('dd', {
        get back() {
          return outer;
        },
      });

      const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { s: outer })]));

      expect([...lines].sort()).toEqual([
        `defs.dd back.at ${date} (also in endpoints.GET /a (alpha))`,
        `defs.dd back.next[] ${unnamedCycle} (also in endpoints.GET /a (alpha))`,
      ]);
    },
  );

  test('a cycle no id names that holds a date, at two fields of a body, is told at the first', () => {
    const cycle = unnamed({ at: z.date() });

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { z: cycle, a: cycle })]));

    expect(lines).toEqual([
      `endpoints.GET /a (alpha) success.body.a.at ${date}`,
      `endpoints.GET /a (alpha) success.body.a.next[] ${unnamedCycle}`,
    ]);
  });
});

describe('failure lines: the file and the package of what sits at a def', () => {
  test.for([
    ['a def holding a cycle no id names', () => looped('dd', { l: unnamed({}) })],
    ['a refused id on no cycle', () => z.object({ a: z.string() }).meta({ id: '2-x' })],
    [
      'a def held only inside another',
      () => looped('outer', { i: looped('inner', { at: z.date() }) }),
    ],
  ] as const)(
    'the file of %s is that of the first declaration in code point order that reaches it',
    ([, make]) => {
      const held = make();
      const later = anEndpoint('zed', 'GET /z', { t: held });
      const earlier = anEndpoint('alpha', 'GET /a', { t: held });

      const refusals = refusalsOf(serviceWith([later, earlier]));

      expect(refusals.length).toBeGreaterThan(0);
      expect(refusals.map(({ declaration }) => declaration === earlier)).not.toContain(false);
    },
  );

  test.for([
    ['the export', 'the field'],
    ['the field', 'the export'],
  ] as const)(
    'a def a package declares only inside an export, reached through it and directly, names that export, with %s first',
    (order) => {
      const inner = looped('inner', { at: z.date() });
      const wrapper = z.object({ i: inner });
      const installed = anInstalledPackage(defineDefinitions({}), { wrapper });
      const fields = { 'the export': wrapper, 'the field': inner };
      const body = Object.fromEntries(order.map((key, index) => [`f${index}`, fields[key]]));

      const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', body)]), {
        packages: [installed],
      });

      expect(lines).toEqual([`defs.inner at ${date} (declared in @org/definitions@4.2.0#wrapper)`]);
    },
  );

  test.for([
    ['aa', 'zz'],
    ['zz', 'aa'],
  ] as const)(
    'a def two exports hold names the first in code point order, with %s listed first',
    (order) => {
      const inner = looped('inner', { at: z.date() });
      const exported = { aa: z.object({ i: inner }), zz: z.object({ i: inner }) };
      const installed = anInstalledPackage(defineDefinitions({}), exported);
      const body = Object.fromEntries(order.map((name) => [name, exported[name]]));

      const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', body)]), {
        packages: [installed],
      });

      expect(lines).toEqual([`defs.inner at ${date} (declared in @org/definitions@4.2.0#aa)`]);
    },
  );

  test('a def held under an export inside a def that holds another names the nearer export', () => {
    const inner = looped('inner', { at: z.date() });
    const near = z.object({ i: inner });
    const far = z.object({ d: looped('outer', { n: near }) });
    const installed = anInstalledPackage(defineDefinitions({}), { aFar: far, near });

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { f: far })]), {
      packages: [installed],
    });

    expect(lines).toEqual([`defs.inner at ${date} (declared in @org/definitions@4.2.0#near)`]);
  });

  test('a def a package exports names its own export', () => {
    const inner = looped('inner', { at: z.date() });
    const wrapper = z.object({ i: inner });
    const installed = anInstalledPackage(defineDefinitions({}), { wrapper, inner });

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { w: wrapper })]), {
      packages: [installed],
    });

    expect(lines).toEqual([`defs.inner at ${date} (declared in @org/definitions@4.2.0#inner)`]);
  });

  test('the line of a def two packages export is filed in the first declaration that reaches it', () => {
    const def = looped('dd', {});
    const one = anInstalledPackage(defineDefinitions({}), { def });
    const two = anInstalledPackage(defineDefinitions({}), { def }, { packageName: '@org/two' });
    const later = anEndpoint('zed', 'GET /z', { t: def });
    const earlier = anEndpoint('alpha', 'GET /a', { t: def });
    const root = serviceWith([later, earlier]);

    const validated = validateRoot(root, aRootPackage(root, { packages: [one, two] }));

    const failures = validated.kind === 'invalid' ? validated.failures : [];
    expect(failures.map(failureLineOf)).toEqual([
      expect.stringMatching(/^defs\.dd definitions-ambiguous: /),
    ]);
    expect(failures.map((failure) => 'declaration' in failure && failure.declaration)).toEqual([
      earlier,
    ]);
  });

  test('a def two packages export is told at the def, with what a schema inside it holds', () => {
    const held = z.object({ a: z.string() });
    const def = looped('dd', { h: held });
    const one = anInstalledPackage(defineDefinitions({}), { def, held });
    const two = anInstalledPackage(
      defineDefinitions({}),
      { def, held },
      { packageName: '@org/two' },
    );

    const lines = linesOf(serviceWith([anEndpoint('alpha', 'GET /a', { t: def })]), {
      packages: [one, two],
    });

    const ambiguous =
      'definitions-ambiguous: A declaration belongs to one Definitions Package: exported by both @org/definitions and @org/two, and their imports do not tell which one declares it';
    expect(lines).toEqual([`defs.dd ${ambiguous}`, `defs.dd h ${ambiguous}`]);
  });
});

type Next = () => number;

/** Every schema with an id the draws build, by that id, so a def can be walked alone. */
const defsById = new Map<string, z.ZodType>();

/** The schema given the id, and kept to be walked alone. */
function named(schema: z.ZodType, id: string): z.ZodType {
  const def = schema.meta({ id });
  defsById.set(id, def);
  return def;
}

function pickOf<Value>(next: Next, values: readonly Value[]): Value {
  return values[Math.floor(next() * values.length)] as Value;
}

/** A leaf of the pool's schemas: refused, refused twice over, or allowed. */
function aLeaf(next: Next): z.ZodType {
  const leaves: readonly (() => z.ZodType)[] = [
    () => z.date(),
    () => z.string().default('x'),
    () => z.any(),
    () => z.string(),
    () => z.number(),
    () => z.set(z.set(z.string())),
    () => z.string().default('a').default('b'),
  ];
  return pickOf(next, leaves)();
}

function anOpenUnion(): z.ZodType {
  return z.union([openEnum(['a', 'b']), z.number()]);
}

/** A def with an id of its own, holding the fields given and a list of itself. */
function aDef(id: string, fields: Readonly<Record<string, z.ZodType>>): z.ZodType {
  const def: z.ZodType = named(
    z.object({
      ...fields,
      get kids() {
        return z.array(def);
      },
    }),
    id,
  );
  return def;
}

/** A variant of a discriminated union, its discriminator a literal or refused, holding a leaf. */
function aVariant(next: Next): z.ZodObject {
  const discriminator = next() < 0.5 ? z.string() : z.literal(pickOf(next, ['a', 'b']));
  return z.object({ t: discriminator, v: aLeaf(next) });
}

/** Two defs that hold each other, entered at either. */
function aMutualPair(next: Next, id: string): z.ZodType {
  const either: z.ZodType = named(
    z.object({
      x: aLeaf(next),
      get d() {
        return other;
      },
    }),
    `${id}e`,
  );
  const other: z.ZodType = named(
    z.object({
      get e() {
        return either;
      },
    }),
    id,
  );
  return next() < 0.5 ? other : either;
}

/** A def held by another def, entered at either. */
function nestedDefs(next: Next, id: string): z.ZodType {
  const inner = aDef(`${id}i`, { at: aLeaf(next) });
  const outer = aDef(id, { i: inner });
  return next() < 0.5 ? outer : inner;
}

/** A cycle no id names. */
function anUnnamedCycle(): z.ZodType {
  const cycle: z.ZodType = z.object({
    get self() {
      return z.array(cycle);
    },
  });
  return cycle;
}

/** A cycle of two schemas no id names, the second holding a leaf and itself again: both, for declarations to enter at either. */
function anUnnamedPair(next: Next): readonly z.ZodType[] {
  const first: z.ZodType = z.object({
    get b() {
      return second;
    },
  });
  const second: z.ZodType = z.object({
    get a() {
      return first;
    },
    get b2() {
      return second;
    },
    d: aLeaf(next),
  });
  return [first, z.object({ q: second })];
}

/** A schema with no id held by two defs. */
function heldByTwoDefs(held: z.ZodType, id: string): z.ZodType {
  return z.object({ p: aDef(`${id}p`, { l: held }), q: aDef(`${id}q`, { l: held }) });
}

/** What the declarations of a draw share: 1 to 3 schemas, each holding refused constructs. */
function poolOf(next: Next): readonly z.ZodType[] {
  const idOf = (prefix: string) => `${prefix}${Math.floor(next() * 1e6)}`;
  const makers: readonly (() => z.ZodType)[] = [
    () => z.object({ a: aLeaf(next), b: aLeaf(next) }),
    () => z.object({ k: anOpenUnion() }),
    () => z.object({ k: z.union([anOpenUnion(), z.string()]) }),
    () => z.discriminatedUnion('t', [aVariant(next), aVariant(next)]),
    () => aDef(idOf('d'), { at: aLeaf(next) }),
    () => aDef(idOf('u'), { k: anOpenUnion() }),
    () => aDef(idOf('s'), { k: z.set(z.set(aLeaf(next))) }),
    anUnnamedCycle,
    () => nestedDefs(next, idOf('n')),
    () => aMutualPair(next, idOf('m')),
    () => {
      const def = aDef(idOf('g'), { at: aLeaf(next) });
      return z.object({ p: def, q: def });
    },
    () => heldByTwoDefs(z.object({ a: aLeaf(next) }), idOf('h')),
    () => heldByTwoDefs(anUnnamedCycle(), idOf('c')),
  ];
  const drawn = Array.from({ length: 1 + Math.floor(next() * 3) }, () => pickOf(next, makers)());
  const withPair = next() < 0.5 ? [...drawn, ...anUnnamedPair(next)] : drawn;
  if (next() < 0.5) {
    return withPair;
  }
  const { cycle, def } = cycleThroughDef();
  return [...withPair, cycle, def];
}

/** A body of a draw: a schema of the pool or one of its own, as is or wrapped. */
function aBody(next: Next, pool: readonly z.ZodType[]): z.ZodType {
  const drawn = next() < 0.75 ? pickOf(next, pool) : z.object({ fresh: z.date() });
  const wrappings: readonly ((schema: z.ZodType) => z.ZodType)[] = [
    (schema) => schema,
    (schema) => z.object({ w: schema }),
    (schema) => z.object({ p: schema, q: schema }),
    (schema) => z.array(schema),
  ];
  return pickOf(next, wrappings)(drawn);
}

/** The declarations of a draw: 1 to 5 Endpoints and 0 to 3 Events, their bodies sharing a pool. */
function declarationsOf(seed: number): readonly (Endpoint | Event)[] {
  const next = seededNext(seed);
  const pool = poolOf(next);
  const endpoints = Array.from({ length: 1 + Math.floor(next() * 5) }, (_, index) =>
    defineEndpoint({
      name: `e${index}`,
      method: 'GET',
      path: `/e${index}`,
      visibility: 'public',
      description: 'd',
      success: { status: 200, body: aBody(next, pool) },
    } as never),
  );
  const events = Array.from({ length: Math.floor(next() * 4) }, (_, index) =>
    defineEvent({
      name: `Ev${index}`,
      version: 1,
      visibility: 'internal',
      description: 'E',
      body: aBody(next, pool),
    } as never),
  );
  return [...endpoints, ...events];
}

function rootOf(declarations: readonly (Endpoint | Event)[]): Root {
  return serviceWith(declarations.filter(isEndpoint), declarations.filter(isEvent));
}

function isEndpoint(declaration: Endpoint | Event): declaration is Endpoint {
  return 'method' in declaration;
}

function isEvent(declaration: Endpoint | Event): declaration is Event {
  return !('method' in declaration);
}

function siteNameOf(declaration: Endpoint | Event): string {
  return isEndpoint(declaration)
    ? `endpoints.${declaration.method} ${declaration.path} (${declaration.name})`
    : `events.${declaration.name}@${declaration.version}`;
}

/** The `not allowed` lines `generate` prints for a Root. */
function refusedLinesOf(root: Root): readonly string[] {
  return linesOf(root).filter((line) => line.includes(' not allowed: '));
}

/** A line without the sites that also reach it and the origin: what it says, once. */
function textOf(line: string): string {
  return line.replace(/ \((also in|declared in) .*$/, '');
}

function constructOf(line: string): string {
  return textOf(line).replace(/^.*? not allowed: /, '');
}

const siteNames = /endpoints\.GET \/\w+ \(\w+\)|events\.Ev\d+@1|exports\.\w+|defs\.[\w-]+/g;

/** The sites a line names: where it sits, then each site after `also in`. */
function sitesOf(line: string): readonly string[] {
  const [head = ''] = line.split(' not allowed: ');
  const also = /\(also in (?<sites>.*?)\)(?: \(declared in |$)/.exec(line)?.groups?.['sites'] ?? '';
  return [...(head.match(siteNames) ?? []), ...(also.match(siteNames) ?? [])];
}

/** How many times the lines tell each construct at each site. */
function toldCountsOf(lines: readonly string[]): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const line of lines) {
    for (const site of sitesOf(line)) {
      const key = `${site} | ${constructOf(line)}`;
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return counts;
}

function shuffled<Item>(items: readonly Item[], next: Next): readonly Item[] {
  const shuffledItems = [...items];
  for (let index = shuffledItems.length - 1; index > 0; index -= 1) {
    const other = Math.floor(next() * (index + 1));
    [shuffledItems[index], shuffledItems[other]] = [
      shuffledItems[other] as Item,
      shuffledItems[index] as Item,
    ];
  }
  return shuffledItems;
}

/** A way a field of a random graph holds another of its schemas. */
const graphHolds: readonly ((held: () => z.ZodType) => z.ZodType)[] = [
  (held) => held(),
  (held) => z.array(held()),
  (held) => held().optional(),
  (held) => z.union([held(), z.string()]),
  (held) => z.lazy(held),
];

/**
 * A schema of a random graph holding the fields given: with an id, a refused id, an id a later
 * call drops, or none.
 */
function graphSchemaOf(next: Next, fields: Record<string, z.ZodType>, name: string): z.ZodType {
  const object = z.object(fields);
  const kind = next();
  if (kind < 0.3) {
    return named(object, name);
  }
  if (kind < 0.38) {
    return named(object, `n-${name}`);
  }
  return kind < 0.52 ? object.meta({ id: `lost${name}` }).describe('d') : object;
}

/** A random graph of 2 to 7 object schemas, each holding up to three of them and sometimes a date. */
function randomGraphOf(next: Next): readonly z.ZodType[] {
  const size = 2 + Math.floor(next() * 6);
  const schemas: z.ZodType[] = [];
  const serial = Math.floor(next() * 1e6);
  for (let index = 0; index < size; index++) {
    const fields: Record<string, z.ZodType> = {};
    for (let field = Math.floor(next() * 4) - 1; field >= 0; field--) {
      const to = Math.floor(next() * size);
      const hold = pickOf(next, graphHolds);
      Object.defineProperty(fields, `h${field}`, {
        enumerable: true,
        get: lazily(() => hold(() => schemas[to] as z.ZodType)),
      });
    }
    if (next() < 0.3) {
      fields['at'] = z.date();
    }
    schemas.push(graphSchemaOf(next, fields, `g${serial}x${index}`));
  }
  return schemas;
}

/** 2 to 4 Endpoints, each with two schemas of one random graph in its body. */
function graphDeclarationsOf(seed: number): readonly (Endpoint | Event)[] {
  const next = seededNext(seed * 31);
  const graph = randomGraphOf(next);
  return Array.from({ length: 2 + Math.floor(next() * 3) }, (_, index) =>
    answering(
      `e${index}`,
      `GET /e${index}`,
      z.object({ x: pickOf(next, graph), y: pickOf(next, graph) }),
    ),
  );
}

/** The 2 to 5 exports of a draw: schemas of a pool or a graph, often one under several names. */
function exportsOf(seed: number): Readonly<Record<string, z.ZodType>> {
  const next = seededNext(seed * 131);
  const schemas = next() < 0.5 ? poolOf(next) : randomGraphOf(next);
  const drawn = schemas.slice(0, 3);
  const names = ['a', 'b', 'c', 'd', 'f'].slice(0, 2 + Math.floor(next() * 4));
  return Object.fromEntries(names.map((name) => [name, pickOf(next, drawn)]));
}

/** What one draw declares: the lines of all of it, and of one of its declarations alone, by site. */
type Declared = {
  readonly lines: readonly string[];
  readonly aloneBySite: ReadonlyMap<string, () => readonly string[]>;
};

function declaredByService(declarations: readonly (Endpoint | Event)[]): Declared {
  return {
    lines: refusedLinesOf(rootOf(declarations)),
    aloneBySite: new Map(
      declarations.map((declaration) => [
        siteNameOf(declaration),
        () => refusedLinesOf(rootOf([declaration])),
      ]),
    ),
  };
}

function exportedLinesOf(rootExports: Readonly<Record<string, z.ZodType>>): readonly string[] {
  return linesOf(defineDefinitions({}), { rootExports }).filter((line) =>
    line.includes(' not allowed: '),
  );
}

function declaredByExports(rootExports: Readonly<Record<string, z.ZodType>>): Declared {
  return {
    lines: exportedLinesOf(rootExports),
    aloneBySite: new Map(
      Object.entries(rootExports).map(([name, schema]) => [
        `exports.${name}`,
        () => exportedLinesOf({ [name]: schema }),
      ]),
    ),
  };
}

/** A line without the hint of a cycle, which is that of the first place that meets it. */
function withoutHint(line: string): string {
  return line.replace(
    /(a cycle without \.meta\(\{ id \}\)).*?(?= \(also in | \(declared in |$)/,
    '$1',
  );
}

/**
 * The lines each anchor prints alone, by its site: every declaration, and every def a line names,
 * walked as the only field of one Endpoint.
 */
function anchoredAloneOf({ aloneBySite }: Declared): ReadonlyMap<string, readonly string[]> {
  const alone = new Map<string, readonly string[]>();
  const pending = [...aloneBySite.keys()];
  for (let site = pending.pop(); site !== undefined; site = pending.pop()) {
    if (alone.has(site)) {
      continue;
    }
    const def = defsById.get(site.replace('defs.', ''));
    const lines =
      aloneBySite.get(site)?.() ??
      refusedLinesOf(serviceWith([anEndpoint('solo', 'GET /solo', { f: def as z.ZodType })]));
    alone.set(site, lines);
    for (const named of lines.flatMap(sitesOf)) {
      if (named.startsWith('defs.')) {
        pending.push(named);
      }
    }
  }
  return alone;
}

/** The counts of what the lines tell at one site. */
function toldAtSite(lines: readonly string[], site: string): Readonly<Record<string, number>> {
  const counts = toldCountsOf(lines.map(withoutHint));
  return Object.fromEntries(Object.entries(counts).filter(([key]) => key.startsWith(`${site} | `)));
}

/** What `Declared` tells differently from what each of its anchors tells alone. */
function differencesOf(declared: Declared) {
  const alone = anchoredAloneOf(declared);
  const told = toldCountsOf(declared.lines.map(withoutHint));
  const expected = Object.fromEntries(
    [...alone].flatMap(([site, lines]) => Object.entries(toldAtSite(lines, site))),
  );
  const unprinted = declared.lines.filter((line) => {
    const [first = ''] = sitesOf(line);
    return !(alone.get(first) ?? [])
      .map((other) => withoutHint(textOf(other)))
      .includes(withoutHint(textOf(line)));
  });
  return { told, expected, unprinted };
}

const seeds = Array.from({ length: 200 }, (_, index) => index + 1);
const graphDrawSeeds = Array.from({ length: 300 }, (_, index) => index + 1);
const exportSeeds = Array.from({ length: 100 }, (_, index) => index + 1);

const anchorDraws = [
  ['pool', seeds, (seed: number) => declaredByService(declarationsOf(seed))],
  ['graph', graphDrawSeeds, (seed: number) => declaredByService(graphDeclarationsOf(seed))],
  ['exports', exportSeeds, (seed: number) => declaredByExports(exportsOf(seed))],
] as const;

describe.for(anchorDraws)(
  'failure lines: each anchor of a %s, drawn at random',
  ([, drawn, draw]) => {
    test.for(drawn)('draw %i: is told what it alone is told', (seed) => {
      const { told, expected, unprinted } = differencesOf(draw(seed));

      expect({ told, unprinted }).toEqual({ told: expected, unprinted: [] });
    });
  },
);

describe('failure lines: the draws of anchors', () => {
  test('hold a line naming a def beside its place, and one schema exported under two names in a row', () => {
    const lines = graphDrawSeeds.flatMap(
      (seed) => declaredByService(graphDeclarationsOf(seed)).lines,
    );
    const twice = exportSeeds.map(exportsOf).filter((drawn) => {
      const schemas = Object.values(drawn);
      return schemas.some((schema, index) => schema === schemas[index + 1]);
    });

    expect({
      defBesidePlace: lines.some((line) => /\(also in (.* and )?defs\./.test(line)),
      twice: twice.length > 0,
    }).toEqual({ defBesidePlace: true, twice: true });
  });
});

describe('failure lines: cycles no id names, drawn at random', () => {
  test.for(graphDrawSeeds)(
    'draw %i: a cycle no id names is one line for each schema it is met again at, naming every anchor that meets it there',
    (seed) => {
      const graph = reentryGraph(seed);
      const rootExports = Object.fromEntries(
        graph.roots.map((root, position) => [`r${position}`, graph.schemas[root] as z.ZodType]),
      );

      const lines = exportedLinesOf(rootExports).filter((line) => line.includes(unnamedCycle));

      const expected = [...cycleMeetingsOf(graph).metAt.values()].map((places) => {
        const [first, ...others] = [...places].sort((left, right) =>
          byPoints(`${left.site} ${left.location}`, `${right.site} ${right.location}`),
        );
        const sites = [...new Set(others.map(({ site }) => site))]
          .filter((site) => site !== first?.site)
          .sort(byPoints);
        const alsoIn = sites.length === 0 ? '' : ` (also in ${joinedOf(sites as Token[], 'and')})`;
        return `${first?.site} ${first?.location} ${unnamedCycle}${alsoIn}`;
      });
      expect([...lines].sort()).toEqual(expected.sort());
    },
  );
});

/** A draw of invariant 1 with what the order of declarations could decide: files and origins. */
function orderedDrawOf(seed: number) {
  const next = seededNext(seed * 977);
  const inner = aDef(`only${seed}`, { at: z.date() });
  const wrapper = z.object({ i: inner });
  const ring = aNodelessRing(next, seed);
  const drawn = next() < 0.5 ? declarationsOf(seed) : graphDeclarationsOf(seed);
  const declarations = [
    ...drawn,
    answering('w0', 'GET /w0', z.object({ w: wrapper })),
    answering('w1', 'GET /w1', inner),
    answering('r0', 'GET /r0', z.object({ r: pickOf(next, ring) })),
    answering('r1', 'GET /r1', z.object({ r: pickOf(next, ring) })),
  ];
  const packages = [anInstalledPackage(defineDefinitions({}), { wrapper })];
  return { declarations, packages };
}

/** A nodeless cycle of 2 to 4 defs, each a lazy of the next. */
function aNodelessRing(next: Next, seed: number): readonly z.ZodType[] {
  const size = 2 + Math.floor(next() * 3);
  const ring: z.ZodType[] = [];
  for (let index = 0; index < size; index++) {
    const to = (index + 1) % size;
    const name = `ring${seed}x${Math.floor(next() * 1e6)}`;
    ring.push(
      named(
        z.lazy(() => ring[to] as z.ZodType),
        name,
      ),
    );
  }
  return ring;
}

/** Each line with the file of the declaration it is told from, named by that declaration's site. */
function filedLinesOf(
  declarations: readonly (Endpoint | Event)[],
  given: Partial<RootPackage>,
): readonly string[] {
  const root = rootOf(declarations);
  return refusalsOf(root, given).map(({ line, declaration }) => {
    const filed = declarations.find((candidate) => candidate === declaration);
    return `${filed === undefined ? '' : siteNameOf(filed)}: ${line}`;
  });
}

describe('failure lines: the order of the declarations of a draw', () => {
  test.for(seeds)('draw %i: changes no line, file and origin included', (seed) => {
    const { declarations, packages } = orderedDrawOf(seed);

    const lines = filedLinesOf(declarations, { packages });

    const reordered = [1, 2].map((turn) =>
      filedLinesOf(shuffled(declarations, seededNext(seed * 7 + turn)), { packages }),
    );
    expect(reordered.map((told) => [...told].sort())).toEqual([
      [...lines].sort(),
      [...lines].sort(),
    ]);
  });

  test.for(seeds)(
    'draw %i: one more declaration that holds a def the others reach changes no line at a def but its file',
    (seed) => {
      const { declarations, packages } = orderedDrawOf(seed);
      const lines = refusalsOf(rootOf(declarations), { packages }).map(({ line }) => line);
      const atDefs = (told: readonly string[]) =>
        told.filter((line) => line.startsWith('defs.')).sort();
      const [id] = atDefs(lines).map((line) => line.split(' ')[0]?.slice('defs.'.length) ?? '');
      const def = defsById.get(id ?? '') as z.ZodType;
      const more = anEndpoint('a0', 'GET /0', { f: def });

      const told = refusalsOf(rootOf([...declarations, more]), { packages }).map(
        ({ line }) => line,
      );

      expect(atDefs(told)).toEqual(atDefs(lines));
    },
  );

  test.for(exportSeeds)('draw %i: of exports changes no line', (seed) => {
    const rootExports = exportsOf(seed);

    const lines = exportedLinesOf(rootExports);

    const next = seededNext(seed * 7 + 1);
    const reordered = exportedLinesOf(
      Object.fromEntries(shuffled(Object.entries(rootExports), next)),
    );
    expect([...reordered].sort()).toEqual([...lines].sort());
  });
});

describe('failure lines: shared refused schemas, drawn at random', () => {
  test.for(seeds)('draw %i: no line names a site twice, and no two lines say one thing', (seed) => {
    const lines = refusedLinesOf(rootOf(declarationsOf(seed)));

    const twice = lines.filter((line) => new Set(sitesOf(line)).size !== sitesOf(line).length);
    expect({ twice, texts: new Set(lines.map(textOf)).size }).toEqual({
      twice: [],
      texts: lines.length,
    });
  });
});

describe('failure lines: defs reached inside one another and from the body', () => {
  /** Defs `d0` to `d(count - 1)`, each holding the next and itself, a date in the last. */
  function chainedDefs(count: number): readonly z.ZodType[] {
    const defs: z.ZodType[] = [];
    for (let index = 0; index < count; index++) {
      const id = `d${index}`;
      const self = () => z.array(defs[index] as z.ZodType);
      const link = () => defs[index + 1] as z.ZodType;
      defs.push(
        index === count - 1
          ? z
              .object({
                at: z.date(),
                get self() {
                  return self();
                },
              })
              .meta({ id })
          : z
              .object({
                get next() {
                  return link();
                },
                get self() {
                  return self();
                },
              })
              .meta({ id }),
      );
    }
    return defs;
  }

  /** An Endpoint whose body has each of `count` chained defs as a field, the last of them first. */
  function chainedRoot(count: number): Root {
    const defs = chainedDefs(count);
    const fields: Record<string, z.ZodType> = {};
    for (let index = count - 1; index >= 0; index--) {
      fields[`f${String(index).padStart(5, '0')}`] = defs[index] as z.ZodType;
    }
    return serviceWith([anEndpoint('alpha', 'GET /a', fields)]);
  }

  test('a date in the last of 2,400 defs is one line at its def, in time that grows as the defs do', () => {
    const count = 2400;
    const told = (size: number) => {
      const root = chainedRoot(size);
      return () => linesOf(root);
    };

    const order = orderOf(told, { small: count / 8, large: count }, orders.linear);
    const lines = told(count)();

    expect(lines).toEqual([`defs.d${count - 1} at ${date}`]);
    expect(order).toBeLessThan(orders.linear);
  });

  /** An Endpoint whose body has a def of `count` fields holding the same dated def. */
  function heldRoot(count: number): Root {
    const held: z.ZodType = z
      .object({
        at: z.date(),
        get self() {
          return z.array(held);
        },
      })
      .meta({ id: 'held' });
    const fields: Record<string, z.ZodType> = {};
    for (let index = 0; index < count; index++) {
      fields[`f${String(index).padStart(6, '0')}`] = held;
    }
    const holder: z.ZodType = z
      .object({
        ...fields,
        get self() {
          return z.array(holder);
        },
      })
      .meta({ id: 'holder' });
    return serviceWith([anEndpoint('alpha', 'GET /a', { holder })]);
  }

  test('a date in a def held by 32,000 fields of another def is one line at its def, in time that grows as the fields do', () => {
    const count = 32000;
    const told = (size: number) => {
      const root = heldRoot(size);
      return () => linesOf(root);
    };

    const order = orderOf(told, { small: count / 8, large: count }, orders.linear);
    const lines = told(count)();

    expect(lines).toEqual([`defs.held at ${date}`]);
    expect(order).toBeLessThan(orders.linear);
  });

  /** An Endpoint whose body has `count` dated defs as fields, each holding the one before it. */
  function datedChainRoot(count: number): Root {
    const fields: Record<string, z.ZodType> = {};
    let before: z.ZodType | undefined;
    for (let index = 0; index < count; index++) {
      const previous = before;
      const def: z.ZodType = z
        .object({
          at: z.date(),
          ...(previous && { previous }),
          get self() {
            return z.array(def);
          },
        })
        .meta({ id: `c${index}` });
      fields[`c${String(index).padStart(6, '0')}`] = def;
      before = def;
    }
    return serviceWith([anEndpoint('alpha', 'GET /a', fields)]);
  }

  test('3,000 dated defs, each holding the one before and a field of the body, told in time that grows as they do', () => {
    const count = 3000;
    const told = (size: number) => {
      const root = datedChainRoot(size);
      return () => linesOf(root);
    };

    const order = orderOf(told, { small: count / 8, large: count }, orders.linear);
    const lines = told(count)();

    expect(lines).toHaveLength(count);
    expect(lines[0]).toBe(`defs.c0 at ${date}`);
    expect(lines.at(-1)).toBe(`defs.c2999 at ${date}`);
    expect(order).toBeLessThan(orders.linear);
  });
});

describe('failure lines: many dated defs that one def holds, reached from many fields', () => {
  /** A way a field holds the def that holds the dated defs: `hub` as it is, or inside something. */
  type Holding = (hub: z.ZodType, index: number) => z.ZodType;

  /**
   * An Endpoint whose body has `count` dated defs and a def holding them all, each as fields, and
   * `count` more fields holding that def.
   */
  function hubRoot(count: number, holding: Holding = (hub) => hub): Root {
    const dated: z.ZodType[] = [];
    for (let index = 0; index < count; index++) {
      const def: z.ZodType = z
        .object({
          at: z.date(),
          get self() {
            return z.array(def);
          },
        })
        .meta({ id: `d${index}` });
      dated.push(def);
    }
    const held: Record<string, z.ZodType> = {};
    for (let index = 0; index < count; index++) {
      held[`h${String(index).padStart(6, '0')}`] = dated[index] as z.ZodType;
    }
    const hub: z.ZodType = z
      .object({
        ...held,
        get self() {
          return z.array(hub);
        },
      })
      .meta({ id: 'hub' });
    const fields: Record<string, z.ZodType> = {};
    for (let index = 0; index < count; index++) {
      fields[`a${String(index).padStart(6, '0')}`] = dated[index] as z.ZodType;
      fields[`z${String(index).padStart(6, '0')}`] = holding(hub, index);
    }
    return serviceWith([anEndpoint('alpha', 'GET /a', fields)]);
  }

  test('3,000 dated defs, each a field of the body and of a def that 3,000 fields hold, told in time that grows as they do', () => {
    const count = 3000;
    const told = (size: number) => {
      const root = hubRoot(size);
      return () => linesOf(root);
    };

    const order = orderOf(told, { small: count / 8, large: count }, orders.linear);
    const lines = told(count)();

    expect(lines).toHaveLength(count);
    expect(lines[0]).toBe(`defs.d0 at ${date}`);
    expect(lines.at(-1)).toBe(`defs.d2999 at ${date}`);
    expect(order).toBeLessThan(orders.linear);
  });

  const holdings: readonly (readonly [string, Holding])[] = [
    ['in an array', (hub) => z.array(hub)],
    ['as optional', (hub) => hub.optional()],
    [
      'through a def of their own',
      (hub, index) => {
        const own: z.ZodType = z
          .object({
            hub,
            get self() {
              return z.array(own);
            },
          })
          .meta({ id: `w${index}` });
        return own;
      },
    ],
  ];

  test.for(holdings)(
    '3,000 dated defs, each a field of the body and of a def that 3,000 fields hold %s, told in time that grows as they do',
    ([, holding]) => {
      const count = 3000;
      const told = (size: number) => {
        const root = hubRoot(size, holding);
        return () => linesOf(root);
      };

      const order = orderOf(told, { small: count / 8, large: count }, orders.linear);
      const lines = told(count)();

      expect(lines).toHaveLength(count);
      expect(lines[0]).toBe(`defs.d0 at ${date}`);
      expect(lines.at(-1)).toBe(`defs.d2999 at ${date}`);
      expect(order).toBeLessThan(orders.linear);
    },
  );

  /** `count` Endpoints, each with the same dated def as a field of its body. */
  function endpointsRoot(count: number): Root {
    const def: z.ZodType = z
      .object({
        at: z.date(),
        get self() {
          return z.array(def);
        },
      })
      .meta({ id: 'd' });
    const endpoints = Array.from({ length: count }, (_, index) =>
      anEndpoint(`e${String(index).padStart(6, '0')}`, `GET /e${index}`, { def }),
    );
    return serviceWith(endpoints);
  }

  test('a dated def that 4,000 Endpoints hold is one line at its def, in time that grows as the Endpoints do', () => {
    const count = 4000;
    const told = (size: number) => {
      const root = endpointsRoot(size);
      return () => linesOf(root);
    };

    const order = orderOf(told, { small: count / 8, large: count }, orders.linear);
    const lines = told(count)();

    expect(lines).toEqual([`defs.d at ${date}`]);
    expect(order).toBeLessThan(orders.linear);
  });

  /** An Endpoint whose body has `count` dated defs of their own, beside `count` Endpoints with none. */
  function datedBesidePlainRoot(count: number): Root {
    const dated: Record<string, z.ZodType> = {};
    for (let index = 0; index < count; index++) {
      const def: z.ZodType = z
        .object({
          at: z.date(),
          get self() {
            return z.array(def);
          },
        })
        .meta({ id: `d${index}` });
      dated[`d${String(index).padStart(6, '0')}`] = def;
    }
    const plain = Array.from({ length: count }, (_, index) =>
      anEndpoint(`e${String(index + 1).padStart(6, '0')}`, `GET /e${index + 1}`, { s: z.string() }),
    );
    return serviceWith([anEndpoint('e000000', 'GET /e0', dated), ...plain]);
  }

  test('16,000 dated defs of one Endpoint, beside 16,000 Endpoints with none, are one line each, in time that grows as they do', () => {
    const count = 16000;
    const told = (size: number) => {
      const root = datedBesidePlainRoot(size);
      return () => linesOf(root);
    };

    const order = orderOf(told, { small: count / 8, large: count }, orders.linear);
    const lines = told(count)();

    expect(lines).toHaveLength(count);
    expect(lines[0]).toBe(`defs.d0 at ${date}`);
    expect(lines.at(-1)).toBe(`defs.d15999 at ${date}`);
    expect(order).toBeLessThan(orders.linear);
  });
});

describe('failure lines: a def held by a def of a Definitions Package, exported', () => {
  test.for([
    ['outer-x written first', ['outer-x', 'outer']],
    ['outer written first', ['outer', 'outer-x']],
  ] as const)('a date in the held def is told at the held def, with %s', ([, order]) => {
    const inner: z.ZodType = z
      .object({
        at: z.date(),
        get kids() {
          return z.array(inner);
        },
      })
      .meta({ id: 'inner' });
    const outer: z.ZodType = z
      .object({
        i: inner,
        get more() {
          return z.array(outer);
        },
      })
      .meta({ id: 'outer' });
    const exported = { 'outer-x': z.object({ i: inner }), outer };
    const rootExports = Object.fromEntries(order.map((name) => [name, exported[name]]));

    const lines = linesOf(defineDefinitions({}), { rootExports });

    expect(lines).toEqual([`defs.inner at ${date}`]);
  });
});

/** The `not allowed` failures `generate` finds in a Root, each with the line it prints and the declaration it names. */
function refusalsOf(root: Root, given: Partial<RootPackage> = {}) {
  const validated = validateRoot(root, aRootPackage(root, given));
  const failures = validated.kind === 'invalid' ? validated.failures : [];
  return failures
    .filter((failure) => failure.kind === 'not-allowed')
    .map((failure) => ({ line: failureLineOf(failure), declaration: failure.declaration }));
}

/** A Service whose Groups list the Endpoints given, one list for each Group, in order. */
function serviceOfGroups(...groups: readonly (readonly Endpoint[])[]): Root {
  return defineService({
    name: 'orders-service',
    groups: groups.map((endpoints, index) =>
      defineGroup({ name: `g${index}`, description: 'Group', endpoints } as never),
    ),
  });
}

describe('failure lines: Endpoints that share a site text', () => {
  const stamp = '(declared in @org/definitions@4.2.0#stamp)';

  test('two that hold a date at one field are one line, from the date met first, with its other site and its origin', () => {
    const exported = z.date();
    const earlier = anEndpoint('e0', 'GET /z', { a: exported });
    const first = anEndpoint('e', 'GET /x', { a: z.date() });
    const second = anEndpoint('e', 'GET /x', { a: exported });
    const installed = anInstalledPackage(defineDefinitions({}), { stamp: exported });

    const declared: readonly unknown[] = [earlier, first, second];

    const refusals = refusalsOf(serviceOfGroups([earlier], [first], [second]), {
      packages: [installed],
    });

    expect(refusals.map(({ line }) => line)).toEqual([
      `endpoints.GET /x (e) success.body.a ${date} (also in endpoints.GET /z (e0)) ${stamp}`,
    ]);
    expect(refusals.map(({ declaration }) => declared.indexOf(declaration))).toEqual([2]);
  });

  test('a def one holds directly and the other through a def, at one text, is told from the one walked first', () => {
    const exported = z.date();
    const inner: z.ZodType = z
      .object({
        d: exported,
        get s() {
          return z.array(inner);
        },
      })
      .meta({ id: 'x' });
    const outer: z.ZodType = z
      .object({
        b: inner,
        m: z.date(),
        get s() {
          return z.array(outer);
        },
      })
      .meta({ id: 'm' });
    const throughDef = anEndpoint('e', 'GET /x', { a: outer });
    const direct = anEndpoint('e', 'GET /x', { a: z.object({ b: inner }) });
    const installed = anInstalledPackage(defineDefinitions({}), { stamp: exported });

    const declared: readonly unknown[] = [throughDef, direct];

    const refusals = refusalsOf(serviceOfGroups([throughDef], [direct]), { packages: [installed] });

    expect(refusals.map(({ line }) => line)).toEqual([
      `defs.x d ${date} ${stamp}`,
      `defs.m m ${date}`,
    ]);
    expect(refusals.map(({ declaration }) => declared.indexOf(declaration))).toEqual([0, 0]);
  });
});

const inheritedName =
  'not allowed: a field named constructor, which every object already has (zod reads it from Object.prototype when it is absent)';

const intersectionIsRefused =
  'not allowed: an intersection that is not of open objects reaching an openEnum() (use .extend())';

/**
 * A way a field holds a schema, as the lines write it: the steps it adds to the text of a place,
 * what it builds around the schema held, and the sentence it is refused with when that schema
 * reaches an openEnum().
 */
type Holder = {
  readonly steps: string;
  readonly build: (held: z.ZodType) => z.ZodType;
  readonly refusedAs?: string;
};

const holderNames = [
  'field',
  'option',
  'tupleItem',
  'tupleRest',
  'intersectionItem',
  'items',
  'value',
  'variant',
] as const;

type HolderName = (typeof holderNames)[number];

const holders: Readonly<Record<HolderName, Holder>> = {
  field: { steps: '', build: (held) => held },
  option: {
    steps: '<|0>',
    build: (held) => z.union([held, z.boolean()]),
    refusedAs: unionIsRefused,
  },
  tupleItem: { steps: '[1]', build: (held) => z.tuple([z.string(), held]) },
  tupleRest: { steps: '[...]', build: (held) => z.tuple([z.string()]).rest(held) },
  intersectionItem: {
    steps: '[0]',
    build: (held) => z.intersection(held, z.object({ k: z.string() })),
    refusedAs: intersectionIsRefused,
  },
  items: { steps: '[]', build: (held) => z.array(held) },
  value: { steps: '{}', build: (held) => z.record(z.string(), held) },
  variant: {
    steps: '<k="x">.v',
    build: (held) =>
      z.discriminatedUnion('k', [
        z.object({ k: z.literal('x'), v: held }),
        z.object({ k: z.literal('y'), w: z.string() }),
      ]),
  },
};

describe('failure lines: a chain of defs, each holding the one before twice', () => {
  /** `count` defs, each holding the one before as `next` and again as `f` through `holder`, the first holding `leaf`. */
  function twiceHeldChain(count: number, leaf: z.ZodType, holder: Holder): z.ZodType {
    let before: z.ZodType = z.object({ leaf });
    for (let index = 0; index < count; index++) {
      const held = before;
      const link: z.ZodType = z
        .object({
          next: held,
          f: holder.build(held),
          get self() {
            return link.optional();
          },
        })
        .meta({ id: `link${index}` });
      before = link;
    }
    return before;
  }

  const count = 16000;
  const twiceHolders = [
    ['a field', 'field'],
    ['a union option', 'option'],
    ['an intersection item', 'intersectionItem'],
    ['a tuple item', 'tupleItem'],
  ] as const;

  test.for(twiceHolders)(
    'a date below 16,000 defs, each holding the one before as next and through %s, is one line at the def that holds it, in time that grows as the defs do',
    ([, name]) => {
      const holder = holders[name];
      const told = (size: number) => {
        const top = twiceHeldChain(size, z.date(), holder);
        const root = serviceWith([anEndpoint('alpha', 'GET /a', { top })]);
        return () => linesOf(root);
      };

      const order = orderOf(told, { small: count / 8, large: count }, orders.linear);
      const lines = told(count)();

      expect(lines).toEqual([`defs.link0 f${holder.steps}.leaf ${date}`]);
      expect(order).toBeLessThan(orders.linear);
    },
  );
});

describe('failure lines: a shared schema held by many fields below a chain of defs', () => {
  /** `size` defs, each holding the one before as `next`, below which a def holds one date in `size` fields. */
  function widelyHeldRoot(size: number): Root {
    const date = z.date();
    const fields: Record<string, z.ZodType> = {};
    for (let index = 0; index < size; index++) {
      fields[`f${String(index).padStart(6, '0')}`] = date;
    }
    const bottom: z.ZodType = z
      .object({
        ...fields,
        get self() {
          return bottom.optional();
        },
      })
      .meta({ id: 'bottom' });
    let before = bottom;
    for (let index = 0; index < size; index++) {
      const held = before;
      const link: z.ZodType = z
        .object({
          next: held,
          get self() {
            return link.optional();
          },
        })
        .meta({ id: `link${index}` });
      before = link;
    }
    return serviceWith([anEndpoint('alpha', 'GET /a', { top: before })]);
  }

  test('a date held by 4,000 fields of a def below 4,000 defs is one line at the first field of the def, in time that grows as both do', () => {
    const wide = 4000;
    const told = (size: number) => {
      const root = widelyHeldRoot(size);
      return () => linesOf(root);
    };

    const order = orderOf(told, { small: wide / 8, large: wide }, orders.linear);
    const lines = told(wide)();

    expect(lines).toEqual([`defs.bottom f000000 ${date}`]);
    expect(order).toBeLessThan(orders.linear);
  });
});

/** Field names with the text a line writes them as: names that are prefixes of one another, quoted ones, and code points on both sides of U+FFFF. */
const fieldNames = [
  ['a', 'a'],
  ['a-b', 'a-b'],
  ['ab', 'ab'],
  ['a_', 'a_'],
  ['A', 'A'],
  ['a.b', '"a.b"'],
  ['\u{1F600}', '"\u{1F600}"'],
  ['￿', '"￿"'],
  ['constructor', 'constructor'],
] as const;

type FieldName = (typeof fieldNames)[number];

/** What a def or a body may hold at a field of its own beside defs: a date of its own, the shared date, and a union reaching an openEnum(). */
type Leaf = 'at' | 'sh' | 'op';

/** How often a def or a body holds each leaf: unions that are an openEnum() are drawn more often than the dates that make a def fail. */
const leafChances: Readonly<Record<Leaf, number>> = { at: 0.2, sh: 0.15, op: 0.45 };

const leaves = Object.keys(leafChances) as readonly Leaf[];

type Holding = {
  readonly name: FieldName;
  readonly holder: HolderName;
  readonly to: number;
};

/** What one def or body holds. */
type Holds = { readonly holdings: readonly Holding[]; readonly leaves: readonly Leaf[] };

/** The body of an Endpoint, whose site is that of the Endpoint of index `site`, an earlier one when two share a site text. */
type Body = Holds & { readonly site: number };

/** A schema of the graph: what it holds, whether it has an id, and the order its fields are written in. */
type Def = Holds & { readonly hasId: boolean; readonly order: number };

/** A graph of schemas, each on a cycle of its own, with an id or none, held by the bodies of Endpoints. */
type Draw = {
  readonly defs: readonly Def[];
  readonly bodies: readonly Body[];
  readonly exported: boolean;
};

/** What one def or body holds: `least` to 3 defs of `defCount`, sometimes one twice, and some leaves. */
function holdsOf(next: Next, defCount: number, least: number): Holds {
  const named = shuffled(fieldNames, next).slice(0, least + Math.floor(next() * (4 - least)));
  const targets = named.map(() => Math.floor(next() * defCount));
  if (targets.length > 1 && next() < 0.3) {
    targets[targets.length - 1] = targets[0] as number;
  }
  return {
    holdings: named.map((name, index) => ({
      name,
      holder: pickOf(next, holderNames),
      to: targets[index] as number,
    })),
    leaves: leaves.filter((leaf) => next() < leafChances[leaf]),
  };
}

function drawOf(seed: number): Draw {
  const next = seededNext(seed * 7919);
  const defCount = 2 + Math.floor(next() * 8);
  const bodyCount = 1 + Math.floor(next() * 3);
  const bodies = Array.from({ length: bodyCount }, (_, index) => ({
    ...holdsOf(next, defCount, 1),
    site: index > 0 && next() < 0.4 ? Math.floor(next() * index) : index,
  }));
  const defs = Array.from({ length: defCount }, () => ({
    ...holdsOf(next, defCount, 0),
    hasId: next() < 0.6,
    order: Math.floor(next() * 1e6),
  }));
  return { defs, bodies, exported: next() < 0.5 };
}

/** The defs a def holds, itself, and those they hold, at any depth. */
function reachableFrom(defs: readonly Holds[], start: number): ReadonlySet<number> {
  const seen = new Set<number>();
  const pending = [start];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (!seen.has(next)) {
      seen.add(next);
      for (const { to } of defs[next]?.holdings ?? []) {
        pending.push(to);
      }
    }
  }
  return seen;
}

/** Whether a def holds a field named constructor, which leaves the object unbuilt, so nothing reaches through it. */
function isUnbuilt({ holdings }: Holds): boolean {
  return holdings.some(({ name }) => name[0] === 'constructor');
}

function lazily<Made>(make: () => Made): () => Made {
  let made: Made | undefined;
  return () => {
    made ??= make();
    return made;
  };
}

function leafOf(leaf: Leaf, shared: z.ZodType): z.ZodType {
  switch (leaf) {
    case 'at':
      return z.date();
    case 'sh':
      return shared;
    case 'op':
      return z.union([openEnum(['a', 'b']), z.number()]);
  }
}

/** The fields of a def or a body: its leaves, and each holding as a getter, since defs hold each other. */
function shapeOf(holds: Holds, defs: readonly z.ZodType[], shared: z.ZodType) {
  const shape: Record<string, z.ZodType> = {};
  for (const leaf of holds.leaves) {
    shape[leaf] = leafOf(leaf, shared);
  }
  for (const { name, holder, to } of holds.holdings) {
    const held = lazily(() => holders[holder].build(defs[to] as z.ZodType));
    Object.defineProperty(shape, name[0], { enumerable: true, get: held });
  }
  return shape;
}

/** The shape with its fields written in an order drawn from `seed`, its getters kept. */
function reordered(shape: Record<string, z.ZodType>, seed: number) {
  const keys = shuffled(Object.keys(shape), seededNext(seed));
  const written: Record<string, z.ZodType> = {};
  for (const key of keys) {
    Object.defineProperty(written, key, Object.getOwnPropertyDescriptor(shape, key) ?? {});
  }
  return written;
}

/** The Root of a draw, and the Definitions Package that exports the shared date when it does. */
function rootOfDraw(draw: Draw) {
  const shared = z.date();
  const defs: z.ZodType[] = [];
  draw.defs.forEach((holds, index) => {
    const shape = shapeOf(holds, defs, shared);
    Object.defineProperty(shape, 'self', {
      enumerable: true,
      get: () => z.array(defs[index] as z.ZodType),
    });
    const object = z.object(reordered(shape, holds.order));
    defs.push(holds.hasId ? object.meta({ id: `d${index}` }) : object);
  });
  const endpoints = draw.bodies.map((body) =>
    anEndpoint(`e${body.site}`, `GET /e${body.site}`, shapeOf(body, defs, shared)),
  );
  const root = serviceOfGroups(...endpoints.map((endpoint) => [endpoint]));
  const packages = draw.exported
    ? [anInstalledPackage(defineDefinitions({}), { stamp: shared })]
    : [];
  return { root, given: { packages } };
}

/** A place a refusal is told at, with its site. */
type At = { readonly text: string; readonly site: Token };

/** The text of a site of a body. */
function siteOf({ site }: Body): Token {
  return siteTextOf({ kind: 'endpoint', identity: `GET /e${site}`, name: `e${site}` });
}

/** The order of two texts by code point, a shorter text first when it begins the other, read from the code points themselves. */
function byPoints(left: string, right: string): number {
  const leftPoints = Array.from(left, (point) => point.codePointAt(0) ?? 0);
  const rightPoints = Array.from(right, (point) => point.codePointAt(0) ?? 0);
  const common = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < common; index++) {
    const difference = (leftPoints[index] as number) - (rightPoints[index] as number);
    if (difference !== 0) {
      return difference;
    }
  }
  return leftPoints.length - rightPoints.length;
}

/** The text a def or a body holds `path` at, below the place `from`, a path of its own after a site. */
function underOf(from: At, path: string): At {
  const separator = from.text === from.site ? ' ' : '.';
  return { text: `${from.text}${separator}${path}`, site: from.site };
}

/** The text a def held at a field is at, below the place `from` it is held at. */
function belowOf(from: At, { name, holder }: Holding): At {
  return underOf(from, `${name[1]}${holders[holder].steps}`);
}

/** A walk that starts afresh: a body, or a def with an id, at its own site. */
type Anchor = { readonly at: At; readonly holds: Holds; readonly id: string };

/** The bodies, and every def with an id a body reaches through any holding. */
function anchorsOf(draw: Draw): readonly Anchor[] {
  const bodies = draw.bodies.map((body, index) => ({
    at: { text: `${siteOf(body)} success.body`, site: siteOf(body) },
    holds: body,
    id: `b${index}`,
  }));
  const reached = new Set(
    draw.bodies.flatMap(({ holdings }) =>
      holdings.flatMap(({ to }) => [...reachableFrom(draw.defs, to)]),
    ),
  );
  const defs = [...reached]
    .filter((index) => draw.defs[index]?.hasId === true)
    .map((index) => {
      const site = siteTextOf({ kind: 'def', name: `d${index}` });
      return { at: { text: site, site }, holds: draw.defs[index] as Def, id: `d${index}` };
    });
  return [...bodies, ...defs];
}

/**
 * The first place, in code point order, of each schema with no id an anchor holds, through such
 * schemas alone, relaxing every hold as many rounds as there are schemas.
 */
function firstPlacesIn(draw: Draw, anchor: Anchor): ReadonlyMap<number, At> {
  let first = new Map<number, At>();
  for (let round = 0; round <= draw.defs.length; round++) {
    const next = new Map<number, At>();
    const offer = (from: At, holding: Holding) => {
      const at = belowOf(from, holding);
      const known = next.get(holding.to);
      const isFirst = known === undefined || byPoints(at.text, known.text) < 0;
      if (draw.defs[holding.to]?.hasId === false && isFirst) {
        next.set(holding.to, at);
      }
    };
    for (const holding of anchor.holds.holdings) {
      offer(anchor.at, holding);
    }
    for (const [owner, from] of first) {
      for (const holding of draw.defs[owner]?.holdings ?? []) {
        offer(from, holding);
      }
    }
    first = next;
  }
  return first;
}

/**
 * Whether each def with an id reaches a union that is an openEnum(), itself or through such defs,
 * so a union or an intersection that holds it is refused; a schema with no id is unbuilt.
 */
function reachesOpenOf({ defs }: Draw): readonly boolean[] {
  const built = defs.map((holds) => ({
    ...holds,
    holdings: isUnbuilt(holds) ? [] : holds.holdings.filter(({ to }) => defs[to]?.hasId),
    leaves: isUnbuilt(holds) ? [] : holds.leaves,
  }));
  return built.map(
    ({ hasId }, start) =>
      hasId &&
      [...reachableFrom(built, start)].some((index) => built[index]?.leaves.includes('op')),
  );
}

/** A refusal at a place: what is refused, the schema refused, and every site that reaches the place. */
type Telling = {
  readonly schema: string;
  readonly refusal: string;
  readonly at: At;
  readonly sites: ReadonlySet<Token>;
};

/** A def or a body that holds refusals: its name, its place and the sites that reach it. */
type Owner = {
  readonly id: string;
  readonly at: At;
  readonly sites: ReadonlySet<Token>;
};

/** The refusals a def or a body holds at its place: its leaves, and the unions and intersections that hold a def reaching an openEnum(). */
function tellingsOf(
  owner: Owner,
  holds: Holds,
  reachesOpen: readonly boolean[],
): readonly Telling[] {
  const { id, at: from, sites } = owner;
  const told = holds.leaves.map((leaf) => ({
    schema: leaf === 'sh' ? 'shared' : `${id}.${leaf}`,
    refusal: leaf === 'op' ? unionIsRefused : date,
    at: underOf(from, leaf),
    sites,
  }));
  for (const { name, holder, to } of holds.holdings) {
    const refusal = holders[holder].refusedAs;
    const at = underOf(from, name[1]);
    if (refusal !== undefined && reachesOpen[to]) {
      told.push({ schema: `${id}.${name[0]}`, refusal, at, sites });
    }
    if (name[0] === 'constructor') {
      told.push({ schema: `${id}.${name[0]}`, refusal: inheritedName, at, sites });
    }
  }
  return told;
}

/** Every refusal of a draw in each anchor: its own, and those of each schema with no id it holds, at that schema's first place there. */
function allTellingsOf(draw: Draw): readonly Telling[] {
  const reachesOpen = reachesOpenOf(draw);
  return anchorsOf(draw).flatMap((anchor) => {
    const sites = new Set([anchor.at.site]);
    const own = tellingsOf({ id: anchor.id, at: anchor.at, sites }, anchor.holds, reachesOpen);
    const held = [...firstPlacesIn(draw, anchor)].flatMap(([index, at]) =>
      tellingsOf({ id: `d${index}`, at, sites }, draw.defs[index] as Def, reachesOpen),
    );
    return [...own, ...held];
  });
}

/** The tellings of one schema as one, at the smallest of their places, with the sites of them all. */
function foldedBySchema(tellings: readonly Telling[]): readonly Telling[] {
  const bySchema = new Map<string, Telling[]>();
  for (const telling of tellings) {
    const key = `${telling.schema} ${telling.refusal}`;
    bySchema.set(key, [...(bySchema.get(key) ?? []), telling]);
  }
  return [...bySchema.values()].map((group) => {
    const [first] = [...group].sort((left, right) => byPoints(left.at.text, right.at.text));
    return { ...(first as Telling), sites: new Set(group.flatMap(({ sites }) => [...sites])) };
  });
}

/** The line of the refusals at one place: the sites that also reach it in code point order, and the origin of the shared date when it is exported. */
function lineOf(group: readonly Telling[], exported: boolean): string {
  const [{ at, refusal, schema }] = group as readonly [Telling];
  const sites = new Set(group.flatMap((telling) => [...telling.sites]));
  const others = [...sites].filter((site) => site !== at.site).sort(byPoints);
  const alsoIn = others.length === 0 ? '' : ` (also in ${joinedOf(others, 'and')})`;
  const origin =
    exported && schema === 'shared' ? ' (declared in @org/definitions@4.2.0#stamp)' : '';
  return `${at.text} ${refusal}${alsoIn}${origin}`;
}

/**
 * The lines a draw prints, its cycles aside, worked out from its own graph: each refusal inside a
 * def with an id at `defs.<id>` and its steps, a schema with no id at its first place in each
 * anchor and then in the first of them, with every anchor that holds it. The lines are compared
 * sorted, since their order is the order the walk meets them in, which this does not model.
 */
function toldLinesOf(draw: Draw): readonly string[] {
  const byPlace = new Map<string, Telling[]>();
  for (const telling of foldedBySchema(allTellingsOf(draw))) {
    const key = `${telling.at.text} ${telling.refusal}`;
    byPlace.set(key, [...(byPlace.get(key) ?? []), telling]);
  }
  return [...byPlace.values()].map((group) => lineOf(group, draw.exported));
}

/** Whether a def with an id is reached from no body directly. */
function isHeldByDefsAlone(draw: Draw, index: number): boolean {
  const isDirect = draw.bodies.some(({ holdings }) => holdings.some(({ to }) => to === index));
  return !isDirect && anchorsOf(draw).some(({ id }) => id === `d${index}`);
}

/** Whether a schema with no id is held by two defs with one. */
function isHeldByTwoDefs({ defs }: Draw, index: number): boolean {
  const owners = defs.filter(
    ({ hasId, holdings }) => hasId && holdings.some(({ to }) => to === index),
  );
  return defs[index]?.hasId === false && owners.length >= 2;
}

/** Whether an anchor holds a schema with no id at two fields, the one later in code point order written first. */
function holdsLaterFirst(draw: Draw, anchor: Anchor): boolean {
  return anchor.holds.holdings.some((held, index) =>
    anchor.holds.holdings
      .slice(index + 1)
      .some(
        (other) =>
          other.to === held.to &&
          draw.defs[held.to]?.hasId === false &&
          byPoints(belowOf(anchor.at, other).text, belowOf(anchor.at, held).text) < 0,
      ),
  );
}

const graphSeeds = Array.from({ length: 400 }, (_, index) => index + 1);

/** Whether two Endpoints of a draw have one site text. */
function sharesSiteText({ bodies }: Draw): boolean {
  return bodies.some(({ site }, index) => site !== index);
}

/** A line without the origin of the schema, which two refusals at one site text and one place may name differently. */
function withoutOrigin(line: string): string {
  return line.replace(/ \(declared in [^)]*\)$/, '');
}

describe('failure lines: a graph of defs, drawn at random', () => {
  test.for(graphSeeds)(
    'draw %i: each refusal is told from its def, or at the first place of its schema with no id, naming every anchor',
    (seed) => {
      const draw = drawOf(seed);
      const { root, given } = rootOfDraw(draw);

      const lines = linesOf(root, given).filter(
        (line) => line.includes(' not allowed: ') && !line.includes(unnamedCycle),
      );

      const read = (line: string) => (sharesSiteText(draw) ? withoutOrigin(line) : line);
      expect(lines.map(read).sort()).toEqual(toldLinesOf(draw).map(read).sort());
    },
  );

  test('the draws hold every kind of step, name and place the oracle tells apart', () => {
    const draws = graphSeeds.map(drawOf);
    const holdings = draws.flatMap(({ defs, bodies }) =>
      [...defs, ...bodies].flatMap(({ holdings: held }) => held),
    );
    const lines = draws.flatMap(toldLinesOf);
    const unmet = (parts: readonly string[]) =>
      parts.filter((part) => !lines.some((line) => line.includes(part)));
    const somewhere = (holds: (draw: Draw, index: number) => boolean) =>
      draws.some((draw) => draw.defs.some((_, index) => holds(draw, index)));

    const refusedOverFailingDef = draws.some((draw) => {
      const reachesOpen = reachesOpenOf(draw);
      return [...draw.defs, ...draw.bodies]
        .flatMap(({ holdings: held }) => held)
        .some(
          ({ holder, to }) =>
            holders[holder].refusedAs !== undefined &&
            reachesOpen[to] === true &&
            draw.defs[to]?.leaves.some((leaf) => leaf !== 'op') === true,
        );
    });

    expect({
      holders: holderNames.filter((name) => !holdings.some(({ holder }) => holder === name)),
      names: fieldNames.filter(([name]) => !holdings.some((held) => held.name[0] === name)),
      steps: unmet(holderNames.map((name) => holders[name].steps).filter((steps) => steps !== '')),
      written: unmet(fieldNames.map(([, written]) => `.${written}`)),
      words: unmet([' (also in ', ' (declared in ', unionIsRefused, intersectionIsRefused]),
      sharedSiteTexts: draws.some(sharesSiteText),
      refusedOverFailingDef,
      defHeldByDefsAlone: somewhere(isHeldByDefsAlone),
      noIdHeldByTwoDefs: somewhere(isHeldByTwoDefs),
      noIdHeldTwiceLaterFirst: draws.some((draw) =>
        anchorsOf(draw).some((anchor) => holdsLaterFirst(draw, anchor)),
      ),
    }).toEqual({
      holders: [],
      names: [],
      steps: [],
      written: [],
      words: [],
      sharedSiteTexts: true,
      refusedOverFailingDef: true,
      defHeldByDefsAlone: true,
      noIdHeldByTwoDefs: true,
      noIdHeldTwiceLaterFirst: true,
    });
  });
});
