import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import type * as core from 'zod/v4/core';
import { summarized } from '../../test/failures.ts';
import { orderOf, orders } from '../../test/growth.ts';
import { aRootPackage } from '../../test/root-package.ts';
import { defineEndpoint, defineEvent, defineGroup, defineService, openEnum } from '../index.ts';
import { type SchemaNode, validateRoot } from '../internal/index.ts';

/** The Service whose one Endpoint answers the body given. */
function aServiceAnswering(body: core.$ZodType) {
  const echo = defineEndpoint({
    name: 'echo',
    method: 'GET',
    path: '/echo',
    visibility: 'public',
    description: 'Echo',
    success: { status: 200, body },
  });
  const group = defineGroup({ name: 'shapes', description: 'Shapes', endpoints: [echo] });
  return defineService({ name: 'shapes-service', groups: [group] });
}

/** Validates a Contract whose one Endpoint answers the body given. */
function validatedWithBody(body: core.$ZodType) {
  const root = aServiceAnswering(body);
  return summarized(validateRoot(root, aRootPackage(root)));
}

/** Validates a Contract whose one Endpoint takes the body given as its Input. */
function validatedWithInputBody(body: core.$ZodType) {
  const echo = defineEndpoint({
    name: 'echo',
    method: 'POST',
    path: '/echo',
    visibility: 'public',
    description: 'Echo',
    input: { body },
    success: { status: 204 },
  });
  const group = defineGroup({ name: 'shapes', description: 'Shapes', endpoints: [echo] });
  const root = defineService({ name: 'shapes-service', groups: [group] });
  return summarized(validateRoot(root, aRootPackage(root)));
}

/** Validates a Contract whose one Event carries the body given. */
function validatedWithMessageBody(body: core.$ZodType) {
  const shaped = defineEvent({
    name: 'Shaped',
    version: 1,
    visibility: 'internal',
    description: 'Shaped',
    body,
  });
  const group = defineGroup({ name: 'shapes', description: 'Shapes', events: [shaped] });
  const root = defineService({ name: 'shapes-service', groups: [group] });
  return summarized(validateRoot(root, aRootPackage(root)));
}

const refusal = {
  kind: 'not-allowed',
  construct: 'an intersection that is not of open objects reaching an openEnum()',
  instead: '.extend()',
  alsoIn: [],
};

const bodyAt = 'endpoints.GET /echo (echo) success.body';

describe('validateRoot: an intersection reaching an Open Enum', () => {
  test('an intersection of an object and a discriminated union is allowed', () => {
    const payment = z.discriminatedUnion('type', [z.object({ type: z.literal('card') })]);
    const body = z.intersection(z.object({ type: z.string() }), payment);

    const validated = validatedWithBody(body);

    expect(validated.kind).toBe('valid');
  });

  test('an intersection with an Open Enum deep inside is not allowed where it is written', () => {
    const status = z.object({ inner: z.object({ status: openEnum(['a']) }) });
    const body = z.object({
      both: z.intersection(status, z.record(z.string(), z.json())),
    });

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [{ ...refusal, location: `${bodyAt}.both` }],
    });
  });

  test('an intersection reaching an Open Enum through a recursive def is not allowed', () => {
    const tree = z
      .object({
        status: openEnum(['a']),
        get children() {
          return z.array(tree);
        },
      })
      .meta({ id: 'tree' });
    const body = z.intersection(z.object({ root: tree }), z.record(z.string(), z.json()));

    const validated = validatedWithBody(body);

    expect(validated).toEqual({ kind: 'invalid', failures: [{ ...refusal, location: bodyAt }] });
  });

  test('an intersection inside a recursive def is not allowed once, at the def', () => {
    const tree = z
      .object({
        both: z.intersection(z.object({ status: openEnum(['a']) }), z.record(z.string(), z.json())),
        get children() {
          return z.array(tree);
        },
      })
      .meta({ id: 'tree' });
    const body = z.object({ first: tree, second: tree });

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [{ ...refusal, location: 'defs.tree both' }],
    });
  });

  test.each([
    [
      'an intersection',
      (inner: core.$ZodType) =>
        z.intersection(inner, z.union([z.object({ c: z.string() }), z.object({ d: z.string() })])),
      [
        ['union', '[0][0]'],
        ['intersection', '[0]'],
        ['intersection', ''],
      ],
    ],
    [
      'a union in an intersection',
      (inner: core.$ZodType) =>
        z.intersection(z.union([inner, z.object({ e: z.string() })]), z.object({ f: z.string() })),
      [
        ['union', '[0]<|0>[0]'],
        ['intersection', '[0]<|0>'],
        ['union', '[0]'],
        ['intersection', ''],
      ],
    ],
  ])(
    'an intersection reaching an Open Enum inside %s is reported at every depth that reaches it',
    (_outer, outerOf, inside) => {
      const options = z.union([z.object({ s: openEnum(['a']) }), z.object({ t: z.string() })]);
      const inner = z.intersection(options, z.object({ b: z.string() }));

      const validated = validatedWithBody(outerOf(inner));

      expect(validated).toEqual({
        kind: 'invalid',
        failures: inside.map(([kind, at]) => ({
          ...(kind === 'union' ? unionRefusal : refusal),
          location: `${bodyAt}${at}`,
        })),
      });
    },
  );

  test('two separate intersections reaching an Open Enum are each reported', () => {
    const open = () =>
      z.intersection(
        z.union([z.object({ s: openEnum(['a']) }), z.object({ q: z.string() })]),
        z.object({ b: z.string() }),
      );

    const validated = validatedWithBody(z.object({ a: open(), b: open() }));

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        { ...unionRefusal, location: `${bodyAt}.a[0]` },
        { ...refusal, location: `${bodyAt}.a` },
        { ...unionRefusal, location: `${bodyAt}.b[0]` },
        { ...refusal, location: `${bodyAt}.b` },
      ],
    });
  });

  test('two intersections reaching an Open Enum at different depths are each reported', () => {
    const open = () =>
      z.intersection(
        z.union([z.object({ s: openEnum(['a']) }), z.object({ q: z.string() })]),
        z.object({ b: z.string() }),
      );

    const validated = validatedWithBody(z.object({ a: open(), b: z.object({ c: open() }) }));

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        { ...unionRefusal, location: `${bodyAt}.a[0]` },
        { ...refusal, location: `${bodyAt}.a` },
        { ...unionRefusal, location: `${bodyAt}.b.c[0]` },
        { ...refusal, location: `${bodyAt}.b.c` },
      ],
    });
  });

  test('an intersection in a def is judged where it is used even when the schema using it fails the walk', () => {
    const tree = z
      .object({
        x: z.intersection(
          z.union([z.object({ s: openEnum(['a']) }), z.object({ q: z.string() })]),
          z.object({ b: z.string() }),
        ),
        get c() {
          return z.array(tree);
        },
      })
      .meta({ id: 'tree' });

    const validated = validatedWithBody(z.object({ bad: z.any(), t: tree }));

    expect(validated.kind === 'invalid' ? validated.failures : []).toEqual(
      expect.arrayContaining([
        { ...refusal, location: 'defs.tree x' },
        { ...unionRefusal, location: 'defs.tree x[0]' },
        expect.objectContaining({ location: `${bodyAt}.bad` }),
      ]),
    );
  });

  test('an intersection with no Open Enum is allowed', () => {
    const body = z.intersection(
      z.object({ status: z.enum(['a']) }),
      z.record(z.string(), z.string()),
    );

    const validated = validatedWithBody(body);

    expect(validated.kind).toBe('valid');
  });

  test('an Open Enum in a merged intersection of open objects is allowed', () => {
    const body = z.intersection(z.object({ status: openEnum(['a']) }), z.object({ b: z.string() }));

    const validated = validatedWithBody(body);

    expect(validated.kind).toBe('valid');
  });
});

const unionRefusal = {
  kind: 'not-allowed',
  construct: 'a z.union() reaching an openEnum()',
  instead: 'z.discriminatedUnion(), or one openEnum() of all the values',
  alsoIn: [],
};

const inputBodyAt = 'endpoints.POST /echo (echo) input.body';

describe('validateRoot: a plain union reaching an Open Enum', () => {
  test('an Open Enum option of a union is not allowed, at the union', () => {
    const body = z.union([openEnum(['a']), z.literal('b')]);

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [{ ...unionRefusal, location: bodyAt }],
    });
  });

  test.each([
    [
      'an object option',
      z.union([z.object({ t: openEnum(['a']) }), z.object({ t: z.literal('b') })]),
      [''],
    ],
    ['an array option', z.union([z.array(openEnum(['a'])), z.string()]), ['']],
    [
      'a discriminated union option',
      z.union([
        z.discriminatedUnion('type', [
          z.object({ type: z.literal('card'), brand: openEnum(['visa']) }),
          z.object({ type: z.literal('transfer') }),
        ]),
        z.string(),
      ]),
      [''],
    ],
    ['a union option', z.union([z.union([openEnum(['a']), z.number()]), z.string()]), ['<|0>', '']],
  ])('an Open Enum inside %s is reported at every union that reaches it', (_place, body, at) => {
    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: at.map((steps) => ({ ...unionRefusal, location: `${bodyAt}${steps}` })),
    });
  });

  test('a union reaching an Open Enum through a recursive def is not allowed, at the union', () => {
    const tree = z
      .object({
        status: openEnum(['a']),
        get children() {
          return z.array(tree);
        },
      })
      .meta({ id: 'tree' });
    const body = z.union([tree, z.string()]);

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [{ ...unionRefusal, location: bodyAt }],
    });
  });

  test('a union inside a recursive def is not allowed once, at the def', () => {
    const tree = z
      .object({
        either: z.union([z.object({ status: openEnum(['a']) }), z.string()]),
        get children() {
          return z.array(tree);
        },
      })
      .meta({ id: 'tree' });
    const body = z.object({ first: tree, second: tree });

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [{ ...unionRefusal, location: 'defs.tree either' }],
    });
  });

  test('a union inside an intersection is reported with the intersection', () => {
    const either = z.union([z.object({ s: openEnum(['a']) }), z.object({ t: z.string() })]);
    const body = z.intersection(either, z.object({ b: z.string() }));

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        { ...unionRefusal, location: `${bodyAt}[0]` },
        { ...refusal, location: bodyAt },
      ],
    });
  });

  test('an intersection inside a union is reported with the union', () => {
    const both = z.intersection(z.object({ s: openEnum(['a']) }), z.record(z.string(), z.json()));
    const body = z.union([both, z.object({ e: z.string() })]);

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        { ...refusal, location: `${bodyAt}<|0>` },
        { ...unionRefusal, location: bodyAt },
      ],
    });
  });

  test('two separate unions reaching an Open Enum are each reported', () => {
    const open = () => z.union([z.object({ s: openEnum(['a']) }), z.string()]);

    const validated = validatedWithBody(z.object({ a: open(), b: open() }));

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        { ...unionRefusal, location: `${bodyAt}.a` },
        { ...unionRefusal, location: `${bodyAt}.b` },
      ],
    });
  });

  test('a union reaching an Open Enum in an Input body is not allowed', () => {
    const body = z.union([z.object({ t: openEnum(['a']) }), z.object({ t: z.literal('b') })]);

    const validated = validatedWithInputBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [{ ...unionRefusal, location: inputBodyAt }],
    });
  });

  test('a union reaching an Open Enum in a Message body is not allowed', () => {
    const choice = z.union([z.object({ t: openEnum(['a']) }), z.object({ t: z.literal('b') })]);

    const validated = validatedWithMessageBody(z.object({ choice }));

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        {
          ...unionRefusal,
          location: 'events.Shaped@1 body.choice',
        },
      ],
    });
  });

  test('a discriminated union whose variants hold an Open Enum is allowed', () => {
    const body = z.discriminatedUnion('type', [
      z.object({ type: z.literal('card'), brand: openEnum(['visa']) }),
      z.object({ type: z.literal('transfer') }),
    ]);

    const validated = validatedWithBody(body);

    expect(validated.kind).toBe('valid');
  });

  test('a union of closed values is allowed', () => {
    const body = z.union([
      z.object({ t: z.enum(['a', 'b']) }),
      z.object({ t: z.literal('c') }),
      z.string(),
    ]);

    const validated = validatedWithBody(body);

    expect(validated.kind).toBe('valid');
  });
});

/** What holds an Open Enum inside it, and the compositions inside it that the Open Enum makes refused. */
type Holder = {
  readonly label: string;
  readonly holding: (open: core.$ZodType) => core.$ZodType;
  /** The kind and the steps, from the holder, of each composition it holds that reaches the Open Enum. */
  readonly inside: readonly (readonly ['union' | 'intersection', string])[];
};

/**
 * How each kind of node holds an Open Enum inside it; a kind that holds none lists no holder, and
 * a `ref` reaches one through a def, as the ways below do.
 */
const holders = {
  string: [],
  number: [],
  boolean: [],
  json: [],
  ref: [],
  enum: [{ label: 'an Open Enum', holding: (open) => open, inside: [] }],
  object: [{ label: 'an object field', holding: (open) => z.object({ status: open }), inside: [] }],
  record: [{ label: 'a record value', holding: (open) => z.record(z.string(), open), inside: [] }],
  array: [{ label: 'an array item', holding: (open) => z.array(open), inside: [] }],
  tuple: [
    { label: 'a tuple item', holding: (open) => z.tuple([open, z.string()]), inside: [] },
    { label: 'a tuple rest', holding: (open) => z.tuple([z.string()], open), inside: [] },
  ],
  tagged: [
    {
      label: 'a tagged variant',
      holding: (open) =>
        z.discriminatedUnion('type', [
          z.object({ type: z.literal('card'), status: open }),
          z.object({ type: z.literal('transfer') }),
        ]),
      inside: [],
    },
  ],
  union: [
    {
      label: 'a union option',
      holding: (open) => z.union([open, z.string()]),
      inside: [['union', '']],
    },
  ],
  allOf: [
    {
      label: 'an intersection item',
      holding: (open) => z.intersection(z.object({ status: open }), z.record(z.string(), z.json())),
      inside: [['intersection', '']],
    },
  ],
} as const satisfies Record<SchemaNode['type'], readonly Holder[]>;

const holdersOfEveryKind: readonly Holder[] = Object.values(holders).flat();

/**
 * Where a composition names what holds the Open Enum, the steps from the composition's operand down
 * to it, and the line it is told at when a def holds it.
 */
type Way = {
  readonly label: string;
  readonly reaching: (held: core.$ZodType) => {
    readonly operand: core.$ZodType;
    readonly steps: string;
    readonly heldAt?: string;
  };
};

const ways: readonly Way[] = [
  { label: 'written inline', reaching: (held) => ({ operand: held, steps: '' }) },
  {
    label: 'a def',
    reaching: (held) => {
      const named: z.ZodType = z
        .object({
          held,
          get self() {
            return named.optional();
          },
        })
        .meta({ id: 'toString' });
      return { operand: named, steps: '.held', heldAt: 'defs.toString held' };
    },
  },
  {
    label: 'a chain of two defs',
    reaching: (held) => {
      const inner: z.ZodType = z
        .object({
          held,
          get self() {
            return inner.optional();
          },
        })
        .meta({ id: 'inner' });
      const outer: z.ZodType = z
        .object({
          next: inner,
          get self() {
            return outer.optional();
          },
        })
        .meta({ id: 'outer' });
      return { operand: outer, steps: '.next.held', heldAt: 'defs.inner held' };
    },
  },
  {
    label: 'a cycle of two defs',
    reaching: (held) => {
      const first: z.ZodType = z
        .object({
          get second() {
            return second.optional();
          },
        })
        .meta({ id: 'first' });
      const second: z.ZodType = z
        .object({
          held,
          get first() {
            return first.optional();
          },
        })
        .meta({ id: 'second' });
      return { operand: first, steps: '.second.held', heldAt: 'defs.second held' };
    },
  },
  {
    label: 'an alias def',
    reaching: (held) => {
      const target: z.ZodType = z
        .object({
          held,
          get back() {
            return alias.optional();
          },
        })
        .meta({ id: 'target' });
      const alias: z.ZodType = z.lazy(() => target).meta({ id: 'alias' });
      return { operand: alias, steps: '.held', heldAt: 'defs.target held' };
    },
  },
];

/** A composition around an operand, with where it puts the operand and what it refuses. */
type Around = {
  readonly label: string;
  readonly composed: (operand: core.$ZodType) => core.$ZodType;
  readonly operandAt: string;
  readonly refusal: typeof refusal;
};

const arounds: readonly Around[] = [
  {
    label: 'a union',
    composed: (operand) => z.union([operand, z.string()]),
    operandAt: '<|0>',
    refusal: unionRefusal,
  },
  {
    label: 'an intersection',
    composed: (operand) => z.intersection(operand, z.string()),
    operandAt: '[0]',
    refusal,
  },
];

describe('validateRoot: a composition reaching an Open Enum through every kind of node', () => {
  const cases = arounds.flatMap((around) =>
    ways.flatMap((way) => holdersOfEveryKind.map((holder) => ({ around, way, holder }))),
  );

  test.each(cases)(
    '$around.label reaching an Open Enum through $holder.label, $way.label, is not allowed, at the composition',
    ({ around, way, holder }) => {
      const { operand, steps, heldAt } = way.reaching(holder.holding(openEnum(['a'])));
      const insideAt = heldAt ?? `${bodyAt}${around.operandAt}${steps}`;

      const validated = validatedWithBody(around.composed(operand));

      const insides = holder.inside.map(([kind, at]) => ({
        ...(kind === 'union' ? unionRefusal : refusal),
        location: `${insideAt}${at}`,
      }));
      expect(validated).toEqual({
        kind: 'invalid',
        failures: [...insides, { ...around.refusal, location: bodyAt }],
      });
    },
  );

  test.each(cases)(
    '$around.label whose operand is $holder.label holding what reaches an Open Enum through $way.label is not allowed, at the composition',
    ({ around, way, holder }) => {
      const { operand } = way.reaching(openEnum(['a']));

      const validated = validatedWithBody(around.composed(holder.holding(operand)));

      const insides = holder.inside.map(([kind, at]) => ({
        ...(kind === 'union' ? unionRefusal : refusal),
        location: `${bodyAt}${around.operandAt}${at}`,
      }));
      expect(validated).toEqual({
        kind: 'invalid',
        failures: [...insides, { ...around.refusal, location: bodyAt }],
      });
    },
  );

  test('a union or an intersection beside an Open Enum it does not reach is allowed', () => {
    const closed: z.ZodType = z
      .object({
        status: z.enum(['a', 'b']),
        get self() {
          return closed.optional();
        },
      })
      .meta({ id: 'closed' });
    const open: z.ZodType = z
      .object({
        status: openEnum(['a']),
        get self() {
          return open.optional();
        },
      })
      .meta({ id: 'open' });
    const body = z.object({
      open,
      either: z.union([closed, z.string()]),
      both: z.intersection(closed, z.string()),
    });

    const validated = validatedWithBody(body);

    expect(validated.kind).toBe('valid');
  });

  test('a union naming a def called toString that holds no Open Enum is allowed', () => {
    const named: z.ZodType = z
      .object({
        status: z.enum(['a']),
        get self() {
          return named.optional();
        },
      })
      .meta({ id: 'toString' });

    const validated = validatedWithBody(z.union([named, z.string()]));

    expect(validated.kind).toBe('valid');
  });
});

const dateRefusal = {
  kind: 'not-allowed',
  construct: 'z.date()',
  instead: 'z.iso.datetime()',
  alsoIn: [],
};

describe('validateRoot: an open union or intersection beside a schema that fails', () => {
  test('a union whose option holds an Open Enum and a date tells both', () => {
    const body = z.union([z.object({ status: openEnum(['a']) }), z.date()]);

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        { ...unionRefusal, location: bodyAt },
        { ...dateRefusal, location: `${bodyAt}<|1>` },
      ],
    });
  });

  test('an intersection that is not of objects, over an item that fails and reaches an Open Enum, tells both', () => {
    const tree: z.ZodType = z
      .object({
        get children() {
          return z.array(tree);
        },
      })
      .meta({ id: 'tree' });
    const body = z.intersection(tree, z.object({ status: openEnum(['a']), at: z.date() }));

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        { ...refusal, location: bodyAt },
        { ...dateRefusal, location: `${bodyAt}[1].at` },
      ],
    });
  });

  test('a union over a def that holds an Open Enum and fails on its own tells the union and the failure', () => {
    const tree: z.ZodType = z
      .object({
        status: openEnum(['a']),
        placedAt: z.date(),
        get children() {
          return z.array(tree);
        },
      })
      .meta({ id: 'tree' });
    const body = z.union([tree, z.string()]);

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        { ...unionRefusal, location: bodyAt },
        { ...dateRefusal, location: 'defs.tree placedAt' },
      ],
    });
  });

  test('a shared field of an intersection that fails is not kept, so no union reaches the Open Enum in it', () => {
    const failing = z.object({ a: z.object({ e: openEnum(['a']), d: z.date() }) });
    const whole = z.object({ a: z.object({ e: openEnum(['a']) }) });
    const body = z.union([z.intersection(failing, whole), z.boolean()]);

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [{ ...dateRefusal, location: `${bodyAt}<|0>[0].a.d` }],
    });
  });

  test('a tuple whose rest fails and holds an Open Enum is reached by a union', () => {
    const rest = z.object({ e: openEnum(['a']), placedAt: z.date() });
    const body = z.union([z.tuple([z.string()], rest), z.boolean()]);

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        { ...unionRefusal, location: bodyAt },
        { ...dateRefusal, location: `${bodyAt}<|0>[...].placedAt` },
      ],
    });
  });

  test.each([
    ['z.set()', z.set(openEnum(['a']))],
    ['z.function()', z.function({ input: [openEnum(['a'])], output: z.string() })],
    ['.pipe()', z.string().pipe(openEnum(['a']) as never)],
    ['.default()', openEnum(['a']).default('a')],
  ])('a union over %s holding an Open Enum tells only that construct', (construct, option) => {
    const body = z.union([option, z.boolean()]);

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [expect.objectContaining({ construct, location: `${bodyAt}<|0>` })],
    });
  });

  test.each([
    ['z.null()', z.null(), 'z.null()'],
    ['z.undefined()', z.undefined(), 'z.undefined()'],
    ['z.literal(null)', z.literal(null), 'z.literal(null)'],
  ])('a union of an object holding an Open Enum and %s tells both', (_name, option, construct) => {
    const body = z.union([z.object({ status: openEnum(['a']) }), option]);

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        { ...unionRefusal, location: bodyAt },
        expect.objectContaining({ construct, location: `${bodyAt}<|1>` }),
      ],
    });
  });

  test('a union of a literal and a refused construct may become an enum, so it tells no intersection line', () => {
    const lettered = z.union([z.literal('a'), z.date()]);
    const body = z.intersection(z.object({ status: openEnum(['a']) }), lettered);

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [{ ...dateRefusal, location: `${bodyAt}[1]<|1>` }],
    });
  });

  test('a union of an object that holds an Open Enum and a literal beside a refused construct is still a union', () => {
    const body = z.union([z.object({ status: openEnum(['a']) }), z.literal('b'), z.date()]);

    const validated = validatedWithBody(body);

    expect(validated).toEqual({
      kind: 'invalid',
      failures: [
        { ...unionRefusal, location: bodyAt },
        { ...dateRefusal, location: `${bodyAt}<|2>` },
      ],
    });
  });
});

describe('validateRoot, many unions over one def that fails on its own', () => {
  const sizes = { small: 500, large: 4_000 };

  /** The validation of a body of `count` fields, each a union over one def that holds an Open Enum and a date. */
  function validateFan(count: number) {
    const failing: z.ZodType = z
      .object({
        status: openEnum(['a']),
        placedAt: z.date(),
        get next() {
          return failing.optional();
        },
      })
      .meta({ id: 'failing' });
    const fields = Array.from({ length: count }, (_, index) => [
      `field${index}`,
      z.union([failing, z.boolean()]),
    ]);
    const root = aServiceAnswering(z.object(Object.fromEntries(fields)));
    const rootPackage = aRootPackage(root);
    return () => validateRoot(root, rootPackage);
  }

  test('are validated in time that grows with their number, each told beside the one date', () => {
    const validated = validateFan(sizes.large)();
    const order = orderOf(validateFan, sizes, orders.linear);

    expect(validated.kind === 'invalid' ? validated.failures.length : 0).toBe(sizes.large + 1);
    expect(order).toBeLessThan(orders.linear);
  });
});

describe('validateRoot, a long chain of ids', () => {
  const sizes = { small: 2_000, large: 16_000 };

  /** `count` ids, each on a cycle of its own, holding the one before it in what `holdingOf` makes of it. */
  function aChainOf(count: number, holdingOf: (previous: z.ZodType) => z.ZodType): z.ZodType {
    let head: z.ZodType = z.string();
    for (let index = 0; index < count; index++) {
      const previous = head;
      const link: z.ZodType = z
        .object({
          held: holdingOf(previous),
          get self() {
            return link.optional();
          },
        })
        .meta({ id: `link${index}` });
      head = link;
    }
    return head;
  }

  /** The validation of a Service whose Endpoint answers `body`, built outside the time. */
  function validationOf(body: z.ZodType) {
    const root = aServiceAnswering(body);
    const rootPackage = aRootPackage(root);
    return () => validateRoot(root, rootPackage);
  }

  test('many unions, each naming the head of one long chain of ids, are validated in time that grows with their number and the chain’s length', () => {
    const validateFan = (count: number) => {
      const head = aChainOf(count, (previous) => previous);
      const fields = Array.from({ length: count }, (_, index) => [
        `field${index}`,
        z.union([head, z.boolean()]),
      ]);
      return validationOf(z.object(Object.fromEntries(fields)));
    };

    const validated = validateFan(sizes.large)();
    const order = orderOf(validateFan, sizes, orders.linear);

    expect(validated.kind).toBe('valid');
    expect(order).toBeLessThan(orders.linear);
  });
});
