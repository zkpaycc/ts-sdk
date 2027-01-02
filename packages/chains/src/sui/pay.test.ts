import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import { makeSuiPayment } from '../../test/sui/payment.js';
import { detectAtomicCapability, planPayment, sendPayment, type SuiPaymentPlan } from './pay.js';
import { createSuiGraphqlReader } from './reader.js';

describe('sendPayment', () => {
  const signer = Ed25519Keypair.generate();
  let node: FakeSuiNode;
  let plan: SuiPaymentPlan;

  beforeEach(async () => {
    node = await FakeSuiNode.start();
    const { id, anchor } = await makeSuiPayment(createSuiGraphqlReader(node.graphqlUrl));
    const sender = signer.toSuiAddress();
    plan = planPayment({ id, anchor, sender, amount: 2_000_000n });
  });
  afterEach(() => {
    node.close();
  });

  function send(answer: object) {
    const client = { signAndExecuteTransaction: () => Promise.resolve(answer) };
    return sendPayment({ plan, signer, client });
  }

  it('supports atomic capability and explicit plain-transfer mode', async () => {
    await expect(detectAtomicCapability()).resolves.toBe('supported');
    const { id, anchor } = await makeSuiPayment(createSuiGraphqlReader(node.graphqlUrl));
    const plain = planPayment({
      id,
      anchor,
      sender: signer.toSuiAddress(),
      amount: 2_000_000n,
      mode: 'plain-transfer',
    });
    expect(plain.executionMode).toBe('plain-transfer');
  });

  it('says why Sui cancelled a payment, and that nothing was paid', async () => {
    const error = { $kind: 'CongestedObjects', message: 'CongestedObjects' };

    await expect(send({ FailedTransaction: { status: { error } } })).rejects.toMatchObject({
      name: 'PaymentFailedError',
      code: 'PAYMENT_FAILED',
      cause: error,
    });
  });

  it('does not know the outcome when the client names no transaction', async () => {
    await expect(send({})).rejects.toMatchObject({
      name: 'PaymentUnconfirmedError',
      code: 'PAYMENT_UNCONFIRMED',
    });
  });
});
