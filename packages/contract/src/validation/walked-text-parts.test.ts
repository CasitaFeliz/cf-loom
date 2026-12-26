import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  defineEndpoint,
  defineGroup,
  defineGuard,
  defineService,
  type Endpoint,
} from '../index.ts';
import { failureLineOf, walkedTextPartsOf } from '../internal/index.ts';

const userToken = defineGuard({
  name: 'userToken',
  description: 'A user',
  demands: { headers: z.object({ authorization: z.string() }) },
  context: z.object({ userId: z.string() }),
});

/** A Contract of the given Endpoints, in one Group. */
function contractOf(...endpoints: readonly [Endpoint, ...Endpoint[]]) {
  return defineService({
    name: 'orders-service',
    groups: [defineGroup({ name: 'orders', description: 'Orders', endpoints })],
  });
}

describe('walkedTextPartsOf', () => {
  test('walks the parts of an Endpoint that travel as text, each an object of its fields', () => {
    const getOrder = defineEndpoint({
      name: 'getOrder',
      method: 'GET',
      path: '/orders/:orderId',
      visibility: 'public',
      description: 'One order',
      input: {
        params: z.object({ orderId: z.string() }),
        query: z.object({ ids: z.array(z.number()).optional() }),
      },
      success: { status: 204 },
    });

    const walked = walkedTextPartsOf(contractOf(getOrder));

    const nodes = walked.kind === 'valid' ? walked.nodes.get(getOrder) : undefined;
    expect(nodes).toStrictEqual({
      'input.params': {
        type: 'object',
        fields: { orderId: { required: true, schema: { type: 'string' } } },
      },
      'input.query': {
        type: 'object',
        fields: { ids: { required: false, schema: { type: 'array', items: { type: 'number' } } } },
      },
    });
  });

  test('walks what a Guard demands, once for every Endpoint that attaches it', () => {
    const anEndpoint = (name: string, path: string) =>
      defineEndpoint({
        name,
        method: 'GET',
        path,
        visibility: 'public',
        description: 'An Endpoint',
        guards: [userToken],
        success: { status: 204 },
      });

    const walked = walkedTextPartsOf(contractOf(anEndpoint('a', '/a'), anEndpoint('b', '/b')));

    const nodes = walked.kind === 'valid' ? walked.nodes.get(userToken) : undefined;
    expect(nodes?.['demands.headers']?.fields).toHaveProperty('authorization');
  });

  test('a text part generate refuses is a failure, as generate words it', () => {
    const search = defineEndpoint({
      name: 'search',
      method: 'GET',
      path: '/search',
      visibility: 'public',
      description: 'Searches',
      input: { query: z.object({ filter: z.object({ name: z.string() }) }) },
      success: { status: 204 },
    });

    const walked = walkedTextPartsOf(contractOf(search));

    expect(walked).toMatchObject({
      kind: 'invalid',
      failures: [{ rule: 'not-text', message: expect.stringContaining('filter') }],
    });
  });

  test('a text part that is no object is a failure', () => {
    const lookup = defineEndpoint({
      name: 'lookup',
      method: 'GET',
      path: '/lookup',
      visibility: 'public',
      description: 'Looks up',
      input: { headers: z.string() as never },
      success: { status: 204 },
    });

    const walked = walkedTextPartsOf(contractOf(lookup));

    expect(walked).toMatchObject({ kind: 'invalid', failures: [{ rule: 'not-an-object-schema' }] });
  });

  test('refuses an id on a query param at the def it names', () => {
    const lookup = defineEndpoint({
      name: 'lookup',
      method: 'GET',
      path: '/lookup',
      visibility: 'public',
      description: 'Looks one up',
      input: { query: z.object({ sku: z.string().meta({ id: 'sku' }) }) },
      success: { status: 204 },
    });

    const walked = walkedTextPartsOf(contractOf(lookup));

    const failures = walked.kind === 'invalid' ? walked.failures.map(failureLineOf) : [];
    expect(failures).toEqual([
      'defs.sku not allowed: .meta({ id: "sku" }) on a schema that lies on no cycle (use .meta({ id }) only on a recursive schema)',
    ]);
  });
});
