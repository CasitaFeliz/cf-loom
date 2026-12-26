import { expect, test } from 'vitest';
import { outcome, payments } from '../snippets/testing-faking-providers.ts';

test('the testing README’s Handler asks getPayment again after the scripted Fault and answers the Success’s amount', () => {
  const sent = { params: { paymentId: 'pay-1' }, headers: { 'x-api-key': 'k' } };

  expect(outcome).toEqual({ kind: 'success', status: 200, body: { amount: 1200 } });
  expect(payments.calls('getPayment')).toEqual([sent, sent]);
});
