import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import { makeSuiPayment } from '../../test/sui/payment.js';
import { buildSuiPaymentTransaction, sendSuiPayment } from './pay.js';
import { createSuiGraphqlReader } from './reader.js';

describe('sendSuiPayment', () => {
  let node: FakeSuiNode;

  beforeEach(async () => {
    node = await FakeSuiNode.start();
  });
  afterEach(() => {
    node.close();
  });

  it('says why Sui cancelled a payment, so that the caller knows whether to send another one', async () => {
    const signer = Ed25519Keypair.generate();
    const { id, anchor } = await makeSuiPayment(createSuiGraphqlReader(node.graphqlUrl));
    const sender = signer.toSuiAddress();
    const plan = buildSuiPaymentTransaction({ id, anchor, sender, amount: 2_000_000n });
    const error = { $kind: 'CongestedObjects', message: 'CongestedObjects' };
    const client = {
      signAndExecuteTransaction: () =>
        Promise.resolve({ FailedTransaction: { status: { error } } }),
    };

    const sent = sendSuiPayment({ plan, signer, client });

    await expect(sent).rejects.toMatchObject({ message: 'CongestedObjects', cause: error });
  });
});
