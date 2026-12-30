import { Transaction } from '@mysten/sui/transactions';
import { SUI_DENY_LIST_OBJECT_ID } from '@mysten/sui/utils';
import { schemeConstants } from '../../src/sui/index.js';
import compiled from './coin/test_coins.json' with { type: 'json' };
import type { SuiNetwork } from './local-network.js';

interface Issued {
  readonly packageId: string;
  readonly find: (type: RegExp) => string;
}

async function issueCoins(network: SuiNetwork): Promise<Issued> {
  const transaction = new Transaction();
  transaction.transferObjects([transaction.publish(compiled)], network.bank.toSuiAddress());
  const { packageIds, listChanged } = await network.run(transaction);
  return { packageId: packageIds[0] ?? '', find: (type) => listChanged(type)[0] ?? '' };
}

class IssuedCoin {
  readonly type: string;
  readonly supply: string;
  protected readonly network: SuiNetwork;
  private readonly cap: string;

  protected constructor(
    network: SuiNetwork,
    { packageId, find }: Issued,
    name: string,
    cap: RegExp,
  ) {
    this.network = network;
    this.type = `${packageId}::${name}`;
    this.supply = find(new RegExp(`::coin::Coin<.*::${name}>$`));
    this.cap = find(cap);
  }

  protected async regulate(target: string, list: string, address: string): Promise<void> {
    const transaction = new Transaction();
    transaction.moveCall({
      target,
      typeArguments: [this.type],
      arguments: [
        transaction.object(list),
        transaction.object(this.cap),
        transaction.pure.address(address),
      ],
    });
    await this.network.run(transaction);
  }
}

/** Its issuer freezes addresses on `FreezeList`. */
export class TestCoin extends IssuedCoin {
  static async issueOn(network: SuiNetwork): Promise<TestCoin> {
    const issued = await issueCoins(network);
    return new TestCoin(network, issued, 'test_coin::TEST_COIN', /::ComplianceCap</);
  }

  async freeze(address: string): Promise<void> {
    const { freezeListObjectId } = schemeConstants();
    await this.regulate('0x2::coin_regulation::freeze_address', freezeListObjectId, address);
  }
}

/** Its issuer denies addresses on `DenyList` v2, as Circle can for USDC. */
export class DenylistedCoin extends IssuedCoin {
  static async issueOn(network: SuiNetwork): Promise<DenylistedCoin> {
    const issued = await issueCoins(network);
    return new DenylistedCoin(network, issued, 'denylisted_coin::DENYLISTED_COIN', /::DenyCapV2</);
  }

  /** Counts for a receiver from the next epoch on. */
  async deny(address: string): Promise<void> {
    await this.regulate('0x2::coin::deny_list_v2_add', SUI_DENY_LIST_OBJECT_ID, address);
  }

  waiveFeeIfDenied(transaction: Transaction): void {
    const { packageId, registryId } = this.network;
    transaction.moveCall({
      target: `${packageId}::deposit::waive_fee_if_denied`,
      typeArguments: [this.type],
      arguments: [transaction.object(registryId), transaction.object(SUI_DENY_LIST_OBJECT_ID)],
    });
  }
}
