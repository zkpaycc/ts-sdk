import { parseAbi } from 'viem';

/**
 * Hand-written viem ABIs matching `ZkpayDepositFactory` and `ZkpayDeposit` in `04-contracts/evm.md`
 * (`SDK-03`, `D-93`). `address(0)` in `assets` represents the native coin.
 */
export const ZKPAY_DEPOSIT_FACTORY_ABI = parseAbi([
  'function SCHEME_ID() view returns (uint8)',
  'function IMPLEMENTATION() view returns (address)',
  'function depositAddress(address destination, bytes32 digest) view returns (address)',
  'function sweep(address destination, bytes32 digest, address[] assets) returns (address)',
  'function sweepMany((address destination, bytes32 digest, address[] assets)[] items)',
  'event DepositDeployed(address indexed deposit, address indexed destination, bytes32 indexed digest)',
  'event SweepFailed(uint256 indexed index, address indexed deposit, bytes reason)',
  'event Swept(address indexed asset, address indexed destination, uint256 amount, uint256 fee, bool feeToTreasury)',
  'event PayoutDeferred(address indexed asset, uint256 amount)',
  'error ZeroDestination()',
  'error ZeroTreasury()',
  'error ZeroFactory()',
  'error OnlyFactory()',
  'error Reentrancy()',
  'error DeployFailed()',
  'error FeeGasTooLow()',
]);
