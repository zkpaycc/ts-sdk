import { Transaction } from '@mysten/sui/transactions';
import { schemeConstants } from '../../src/sui/index.js';
import compiled from './coin/test_coin.json' with { type: 'json' };
import type { SuiNetwork } from './local-network.js';

/** A coin whose issuer can freeze addresses and pause it, as the issuers of stablecoins do. */
export class TestCoin {
  readonly type: string;
  /** The coin object with all that exists of it. */
  readonly supply: string;
  private readonly network: SuiNetwork;
  private readonly cap: string;

  private constructor(network: SuiNetwork, type: string, supply: string, cap: string) {
    this.network = network;
    this.type = type;
    this.supply = supply;
    this.cap = cap;
  }

  static async issueOn(network: SuiNetwork): Promise<TestCoin> {
    const transaction = new Transaction();
    transaction.transferObjects([transaction.publish(compiled)], network.bank.toSuiAddress());
    const { packageIds, listChanged } = await network.run(transaction);
    const [supply = ''] = listChanged(/::coin::Coin<.*::TEST_COIN>$/);
    const [cap = ''] = listChanged(/::ComplianceCap</);
    return new TestCoin(network, `${packageIds[0] ?? ''}::test_coin::TEST_COIN`, supply, cap);
  }

  async freeze(address: string): Promise<void> {
    const transaction = new Transaction();
    this.regulate(transaction, 'freeze_address', [transaction.pure.address(address)]);
    await this.network.run(transaction);
  }

  async pause(): Promise<void> {
    const transaction = new Transaction();
    this.regulate(transaction, 'enable_global_pause');
    await this.network.run(transaction);
  }

  private regulate(
    transaction: Transaction,
    name: string,
    values: ReturnType<Transaction['pure']>[] = [],
  ): void {
    transaction.moveCall({
      target: `0x2::coin_regulation::${name}`,
      typeArguments: [this.type],
      arguments: [
        transaction.object(schemeConstants().freezeListObjectId),
        transaction.object(this.cap),
        ...values,
      ],
    });
  }
}
