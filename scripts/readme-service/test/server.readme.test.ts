import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { resetServiceCode } from '../src/service-code.ts';

const customerId = '3b241101-e2bb-4255-8caf-4136c566a962';

beforeEach(() => {
  resetServiceCode();
  vi.resetModules();
});

let opened: { close(): PromiseLike<unknown> } | undefined;

afterEach(async () => {
  vi.unstubAllGlobals();
  await opened?.close();
  opened = undefined;
});

/** The Fastify app of the server README’s fastify block, as the README Service writes it out. */
async function readmeApp() {
  const { app } = await import('../snippets/server-fastify.ts');
  opened = app;
  return app;
}

describe('the server README’s fastify', () => {
  test('the README’s app answers its own /healthz and serves a declared Endpoint: createOrder without its API key is the Guard’s Rejection', async () => {
    const app = await readmeApp();

    const health = await app.inject({ method: 'GET', url: '/healthz' });
    const created = await app.inject({
      method: 'POST',
      url: '/orders',
      payload: { customerId, total: { amount: 1200, currency: 'EUR' } },
    });

    expect(health.statusCode).toBe(200);
    expect(health.body).toBe('ok');
    expect(created.statusCode).toBe(401);
    expect(created.json()).toMatchObject({ rejection: { code: 'UNAUTHENTICATED' } });
  });

  test('an undeclared path of the README’s app is Fastify’s 404', async () => {
    const app = await readmeApp();

    const response = await app.inject({ method: 'GET', url: '/customers' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: 'Not Found' });
  });
});

/** Asks the server README’s onServiceFault block to settle a payment, whose Handler calls payments-service through the global `fetch`. */
async function settledWith(fetch: () => Promise<Response>) {
  vi.stubGlobal('fetch', fetch);
  const { http } = await import('../snippets/server-serving.ts');
  const { logged } = await import('../src/service-code.ts');
  const response = await http(new Request('http://test/payments/pay-1/settle', { method: 'POST' }));
  return { status: response.status, logged };
}

describe('the server README’s onServiceFault', () => {
  test('a Handler’s throw is logged with its Endpoint and what it threw', async () => {
    const boom = new Error('boom');

    const { status, logged } = await settledWith(() => Promise.reject(boom));

    expect(status).toBe(500);
    expect(logged).toEqual([
      {
        line: 'the Handler threw',
        about: { kind: 'thrown', endpoint: 'settlePayment', guard: undefined, cause: boom },
      },
    ]);
  });

  test('a Fault a Handler returned is logged with its message', async () => {
    const { status, logged } = await settledWith(async () => new Response(null, { status: 502 }));

    expect(status).toBe(500);
    expect(logged).toMatchObject([
      { line: 'Internal error', about: { kind: 'returned', endpoint: 'settlePayment' } },
    ]);
  });
});
