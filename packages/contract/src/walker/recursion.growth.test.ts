import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { orderOf, orders, type Sizes } from '../../test/growth.ts';
import { walkSchemas } from '../internal/index.ts';

/** zod reads a clone's metadata through every clone before it, on the call stack, which 7,000 can exhaust. */
const sizes: Sizes = { small: 500, large: 4000 };

/** An object of `size` fields described `size` times, each time a clone of the one before. */
function describedObject(size: number): z.ZodType {
  const fields = Array.from({ length: size }, (_, index) => [`f${index}`, z.string()] as const);
  let schema = z.object(Object.fromEntries(fields));
  for (let index = 0; index < size; index++) {
    schema = schema.describe('d');
  }
  return schema;
}

function walkBody(schema: z.ZodType) {
  const at = { site: { kind: 'export', name: 'body' }, declaration: {}, steps: undefined } as const;
  return walkSchemas([{ at, schema }], () => undefined).located.map(({ walked }) => walked.kind);
}

describe('walkSchemas: the time of a schema that was cloned many times', () => {
  test('an object of n fields described n times walks in time that grows as n does', () => {
    const built = new Map([sizes.small, sizes.large].map((size) => [size, describedObject(size)]));
    const schemaOf = (size: number) => built.get(size) as z.ZodType;

    const order = orderOf(
      (size) => {
        const schema = schemaOf(size);
        return () => walkBody(schema);
      },
      sizes,
      orders.linear,
    );

    expect(walkBody(schemaOf(sizes.large))).toEqual(['walked']);
    expect(order).toBeLessThan(orders.linear);
  });
});
