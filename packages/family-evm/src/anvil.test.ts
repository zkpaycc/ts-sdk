import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  DESTINATION_REFUSAL_CODES,
  FAMILY_CODES,
  decodeId,
  digest,
  encodeId,
  fromCaip2,
  type AssetRef,
  type DecodedId,
} from '@zkpay/core';
import {
  decodeEventLog,
  decodeFunctionResult,
  encodeFunctionData,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bytesToHex, hexToBytes } from './crypto.js';
import {
  createEip155Reader,
  eip155Adapter,
  expectedDepositRuntime,
  formatEip55Address,
  parseEip55Address,
  schemeConstants,
} from './index.js';
import {
  ZKPAY_DEPOSIT_FACTORY_ABI,
  buildDeployFactoryTx,
  buildSweep,
  simulateSweep,
  type EvmUnsignedSweepPayload,
} from './sweep.js';

const ANVIL_ACCOUNT_0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const NICK_PROXY_RUNTIME_KECCAK =
  '0x2fa86add0aed31f33a762c9d88e807c475bd51d0f52bd0955754b2608f7e4989';

// Minimal solc 0.9.0 Paris StandardToken (mint/balanceOf/transfer) creation bytecode from contracts/evm/test/mocks/StandardToken.sol
const STANDARD_TOKEN_INITCODE =
  '0x6080604052348015600f57600080fd5b506101fa8061001f6000396000f3fe608060405234801561001057600080fd5b50600436106100415760003560e01c806340c10f191461004657806370a082311461005b578063a9059cbb1461008e575b600080fd5b61005961005436600461018d565b6100b1565b005b61007b6100693660046101b7565b60006020819052908152604090205481565b6040519081526020015b60405180910390f35b6100a161009c36600461018d565b6100e2565b6040519015158152602001610085565b6001600160a01b038216600090815260208190526040812080548392906100d99084906101d9565b90915550505050565b3360009081526020819052604081205482111561013c5760405162461bcd60e51b8152602060048201526014602482015273494e53554646494349454e545f42414c414e434560601b604482015260640160405180910390fd5b5033600090815260208190526040808220805484900390556001600160a01b0384168252902080548201905560015b92915050565b80356001600160a01b038116811461018857600080fd5b919050565b600080604083850312156101a057600080fd5b6101a983610171565b946020939093013593505050565b6000602082840312156101c957600080fd5b6101d282610171565b9392505050565b8082018082111561016b57634e487b7160e01b600052601160045260246000fd' as Hex;

const STANDARD_TOKEN_ABI = parseAbi([
  'function mint(address to, uint256 amount)',
  'function balanceOf(address account) view returns (uint256)',
]);

interface JsonRpcRes {
  readonly result?: unknown;
  readonly error?: { readonly code?: number; readonly message?: string };
}

interface EthReceipt {
  readonly status: Hex;
  readonly contractAddress: Address | null;
  readonly logs: readonly {
    readonly address: Address;
    readonly topics: readonly Hex[];
    readonly data: Hex;
  }[];
}

function findAnvilBinary(): string | null {
  const candidates = [
    process.env['ANVIL_BIN'],
    '/tmp/zkpay-tools/foundry-1.11.0/anvil',
    'anvil',
  ].filter((c): c is string => typeof c === 'string' && c.length > 0);

  for (const bin of candidates) {
    if (bin.includes('/') && !fs.existsSync(bin)) continue;
    const probe = spawnSync(bin, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.includes('anvil')) {
      return bin;
    }
  }
  return null;
}

async function rpc(url: string, method: string, params: readonly unknown[] = []): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = (await res.json()) as JsonRpcRes;
  if (body.error !== undefined) {
    throw new Error(`Anvil RPC ${method} error: ${body.error.message ?? JSON.stringify(body.error)}`);
  }
  return body.result;
}

async function sendTx(
  url: string,
  tx: { readonly from: Address; readonly to?: Address; readonly data?: Hex; readonly value?: bigint; readonly gas?: bigint },
): Promise<EthReceipt> {
  const payload: Record<string, string> = { from: tx.from };
  if (tx.to !== undefined) payload['to'] = tx.to;
  if (tx.data !== undefined) payload['data'] = tx.data;
  if (tx.value !== undefined) payload['value'] = `0x${tx.value.toString(16)}`;
  if (tx.gas !== undefined) payload['gas'] = `0x${tx.gas.toString(16)}`;

  const hash = (await rpc(url, 'eth_sendTransaction', [payload])) as Hex;
  let receipt: EthReceipt | null = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    receipt = (await rpc(url, 'eth_getTransactionReceipt', [hash])) as EthReceipt | null;
    if (receipt !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  if (receipt === null) {
    throw new Error(`Missing receipt for tx ${hash}`);
  }
  if (receipt.status !== '0x1') {
    throw new Error(`Transaction ${hash} reverted (status=${receipt.status})`);
  }
  return receipt;
}

function startAnvil(bin: string): Promise<{ readonly proc: ChildProcess; readonly url: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, ['--host', '127.0.0.1', '--port', '0', '--hardfork', 'osaka'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        proc.kill('SIGTERM');
        reject(new Error(`Timed out waiting for anvil to start.\nstdout: ${stdout}\nstderr: ${stderr}`));
      }
    }, 15_000);

    proc.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      const match = /Listening on (127\.0\.0\.1:\d+)/.exec(stdout);
      if (match?.[1] !== undefined && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ proc, url: `http://${match[1]}` });
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    proc.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`anvil exited early with code ${String(code)}.\nstderr: ${stderr}`));
      }
    });
  });
}

function makeSeededBytes(seed: number, len: number): Uint8Array {
  let state = seed >>> 0;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    out[i] = (state >>> 24) & 0xff;
  }
  return out;
}

function mustNetworkRef(caip2: string): Uint8Array {
  const parsed = fromCaip2(caip2);
  if (parsed === undefined) {
    throw new Error(`Invalid CAIP-2: ${caip2}`);
  }
  return parsed.networkRef;
}

function makeId(destination: Uint8Array, nonce: Uint8Array, chainId = 31337): DecodedId {
  const c = schemeConstants();
  const text = encodeId({
    family: FAMILY_CODES.eip155,
    scheme: 1,
    networkRef: mustNetworkRef(`eip155:${String(chainId)}`),
    anchor: c.factoryBytes,
    destination,
    nonce,
    terms: [],
  });
  return decodeId(text);
}

const anvilBin = findAnvilBinary();
const requireAnvil = process.env['ZKPAY_REQUIRE_ANVIL'] === '1';

if (anvilBin === null && requireAnvil) {
  throw new Error('ZKPAY_REQUIRE_ANVIL=1 was set, but Foundry anvil was not found in PATH or ANVIL_BIN.');
}

describe.skipIf(anvilBin === null)('@zkpay/family-evm Foundry Anvil end-to-end (SDK-03)', () => {
  let proc: ChildProcess | undefined;
  let rpcUrl = '';
  const constants = schemeConstants();

  beforeAll(async () => {
    if (anvilBin === null) return;
    const started = await startAnvil(anvilBin);
    proc = started.proc;
    rpcUrl = started.url;
  }, 30_000);

  afterAll(() => {
    proc?.kill('SIGTERM');
  });

  it('asserts Nick proxy predeploy, deploys factory in 1 tx, and matches 1,000 random depositAddress calls', async () => {
    const reader = createEip155Reader(rpcUrl);

    // 1. Assert Nick's proxy is predeployed on Anvil with exact EIP-7997 bytecode
    const nickCode = await reader.getCode(constants.nickProxy);
    expect(nickCode.length).toBeGreaterThan(0);
    expect(bytesToHex(keccak_256(nickCode))).toBe(NICK_PROXY_RUNTIME_KECCAK);

    // 2. Single-transaction Nick's proxy deploy (constructor deploys ZkpayDeposit at salt 0, D-163)
    const deployTx = buildDeployFactoryTx(ANVIL_ACCOUNT_0);
    await sendTx(rpcUrl, {
      from: deployTx.from,
      to: deployTx.to,
      data: deployTx.data,
      value: deployTx.value,
      gas: 3_000_000n,
    });

    const factoryCode = await reader.getCode(constants.factory);
    expect(factoryCode.length).toBeGreaterThan(0);

    const implCode = await reader.getCode(constants.implementation);
    expect(implCode.length).toBeGreaterThan(0);

    // Verify factory.IMPLEMENTATION() and factory.SCHEME_ID()
    const implRaw = await reader.call({
      to: constants.factory,
      data: hexToBytes(
        encodeFunctionData({ abi: ZKPAY_DEPOSIT_FACTORY_ABI, functionName: 'IMPLEMENTATION' }),
      ),
    });
    const onchainImpl = decodeFunctionResult({
      abi: ZKPAY_DEPOSIT_FACTORY_ABI,
      functionName: 'IMPLEMENTATION',
      data: bytesToHex(implRaw) as Hex,
    });
    expect(onchainImpl).toBe(constants.implementation);

    const schemeRaw = await reader.call({
      to: constants.factory,
      data: hexToBytes(
        encodeFunctionData({ abi: ZKPAY_DEPOSIT_FACTORY_ABI, functionName: 'SCHEME_ID' }),
      ),
    });
    const onchainScheme = decodeFunctionResult({
      abi: ZKPAY_DEPOSIT_FACTORY_ABI,
      functionName: 'SCHEME_ID',
      data: bytesToHex(schemeRaw) as Hex,
    });
    expect(onchainScheme).toBe(1);

    // 3. Compare factory.depositAddress(dest, digest) === deriveDeposit(id, anchor) for 1,000 random pairs
    const BATCH_SIZE = 50;
    for (let start = 0; start < 1000; start += BATCH_SIZE) {
      const checks = Array.from({ length: BATCH_SIZE }, async (_, offset) => {
        const idx = start + offset;
        const dest = makeSeededBytes(idx * 2 + 101, 20);
        // Ensure non-zero destination
        dest[19] = (dest[19] ?? 0) | 0x01;
        const nonce = makeSeededBytes(idx * 2 + 102, 16);

        const id = makeId(dest, nonce);
        const anchorCheck = await eip155Adapter.checkAnchor(id);
        if (anchorCheck.status !== 'verified') throw new Error('expected verified anchor');
        const derived = await eip155Adapter.deriveDeposit(id, anchorCheck.anchor);

        const idDigest = bytesToHex(digest(id.payload)) as Hex;
        const callOut = await reader.call({
          to: constants.factory,
          data: hexToBytes(
            encodeFunctionData({
              abi: ZKPAY_DEPOSIT_FACTORY_ABI,
              functionName: 'depositAddress',
              args: [formatEip55Address(dest) as Address, idDigest],
            }),
          ),
        });
        const onchainPredicted = decodeFunctionResult({
          abi: ZKPAY_DEPOSIT_FACTORY_ABI,
          functionName: 'depositAddress',
          data: bytesToHex(callOut) as Hex,
        });

        expect(derived.address).toBe(onchainPredicted);
      });
      await Promise.all(checks);
    }
  }, 60_000);

  it('sweeps ETH and ERC-20 via ./sweep, verifies exact 71-byte deposit runtime and Swept event vs summary', async () => {
    const reader = createEip155Reader(rpcUrl);

    // Deploy minimal StandardToken ERC-20
    const tokenReceipt = await sendTx(rpcUrl, {
      from: ANVIL_ACCOUNT_0,
      data: STANDARD_TOKEN_INITCODE,
      gas: 1_000_000n,
    });
    const tokenAddress = tokenReceipt.contractAddress;
    if (tokenAddress === null) throw new Error('Failed to deploy StandardToken');

    const destAddr = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
    const destBytes = parseEip55Address(destAddr);
    const id = makeId(destBytes, makeSeededBytes(9999, 16));
    const anchorCheck = await eip155Adapter.checkAnchor(id);
    if (anchorCheck.status !== 'verified') throw new Error('expected verified');
    const deposit = await eip155Adapter.deriveDeposit(id, anchorCheck.anchor);

    const ethAmount = 1_000_000_000_000_000_000n; // 1 ETH
    const tokenAmount = 100_000_001n; // tests ceil rounding: fee = 500_001, merchant = 99_500_000

    // Fund counterfactual deposit with native ETH and ERC-20 before deployment
    await sendTx(rpcUrl, {
      from: ANVIL_ACCOUNT_0,
      to: deposit.address as Address,
      value: ethAmount,
      gas: 21_000n,
    });
    await sendTx(rpcUrl, {
      from: ANVIL_ACCOUNT_0,
      to: tokenAddress,
      data: encodeFunctionData({
        abi: STANDARD_TOKEN_ABI,
        functionName: 'mint',
        args: [deposit.address as Address, tokenAmount],
      }),
      gas: 200_000n,
    });

    const nativeAsset: AssetRef = { caip19: 'eip155:31337/slip44:60', raw: null, decimals: 18 };
    const tokenAsset: AssetRef = {
      caip19: `eip155:31337/erc20:${tokenAddress}`,
      raw: parseEip55Address(tokenAddress),
      decimals: 6,
    };

    // Read balances via adapter
    const preBalances = await eip155Adapter.readBalances(deposit, [nativeAsset, tokenAsset], reader);
    expect(preBalances.map((b) => b.amount)).toEqual([ethAmount, tokenAmount]);

    // Build and simulate sweep
    const unsigned = await buildSweep(id, anchorCheck.anchor, [nativeAsset, tokenAsset], {
      sender: ANVIL_ACCOUNT_0,
      reader,
    });
    const sim = await simulateSweep(unsigned, reader);
    expect(sim.ok).toBe(true);

    const destEthBefore = await reader.getBalance(destAddr);
    const treasuryEthBefore = await reader.getBalance(constants.treasury);

    const payload = unsigned.payload as EvmUnsignedSweepPayload;
    const receipt = await sendTx(rpcUrl, {
      from: payload.from,
      to: payload.to,
      data: payload.data,
      value: payload.value,
      gas: 1_000_000n,
    });

    // Assert deployed deposit runtime equals exact 71-byte expectedDepositRuntime
    const deployedCode = await reader.getCode(deposit.address);
    const expectedCode = expectedDepositRuntime(anchorCheck.anchor, destBytes);
    expect(bytesToHex(deployedCode)).toBe(bytesToHex(expectedCode));

    // Decode Swept events emitted from the deposit address and match against unsigned.summary
    const sweptEvents: { asset: string; destination: string; amount: bigint; fee: bigint; feeToTreasury: boolean }[] = [];
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== deposit.address.toLowerCase()) continue;
      if (log.topics.length === 0) continue;
      try {
        const decoded = decodeEventLog({
          abi: ZKPAY_DEPOSIT_FACTORY_ABI,
          data: log.data,
          topics: log.topics as [Hex, ...Hex[]],
        });
        if (decoded.eventName === 'Swept') {
          sweptEvents.push(decoded.args);
        }
      } catch {
        // Ignore non-Swept events
      }
    }

    expect(sweptEvents.length).toBe(2);
    expect(sweptEvents[0]).toEqual({
      asset: '0x0000000000000000000000000000000000000000',
      destination: destAddr,
      amount: unsigned.summary.assets[0]?.merchant,
      fee: unsigned.summary.assets[0]?.fee,
      feeToTreasury: true,
    });
    expect(sweptEvents[1]).toEqual({
      asset: formatEip55Address(parseEip55Address(tokenAddress)),
      destination: destAddr,
      amount: unsigned.summary.assets[1]?.merchant,
      fee: unsigned.summary.assets[1]?.fee,
      feeToTreasury: true,
    });

    // Confirm exact final native & token balances on destination and treasury
    const destEthAfter = await reader.getBalance(destAddr);
    const treasuryEthAfter = await reader.getBalance(constants.treasury);
    expect(destEthAfter - destEthBefore).toBe(995_000_000_000_000_000n);
    expect(treasuryEthAfter - treasuryEthBefore).toBe(5_000_000_000_000_000n);

    const destTokRaw = await reader.call({
      to: tokenAddress,
      data: hexToBytes(
        encodeFunctionData({ abi: STANDARD_TOKEN_ABI, functionName: 'balanceOf', args: [destAddr] }),
      ),
    });
    const treasTokRaw = await reader.call({
      to: tokenAddress,
      data: hexToBytes(
        encodeFunctionData({
          abi: STANDARD_TOKEN_ABI,
          functionName: 'balanceOf',
          args: [constants.treasury as Address],
        }),
      ),
    });
    expect(
      decodeFunctionResult({
        abi: STANDARD_TOKEN_ABI,
        functionName: 'balanceOf',
        data: bytesToHex(destTokRaw) as Hex,
      }),
    ).toBe(99_500_000n);
    expect(
      decodeFunctionResult({
        abi: STANDARD_TOKEN_ABI,
        functionName: 'balanceOf',
        data: bytesToHex(treasTokRaw) as Hex,
      }),
    ).toBe(500_001n);
  }, 30_000);

  it('checkDestination accepts EOA, Safe-like payable contract, and payable 7702 delegate; refuses rejecting contract and rejecting 7702 delegate', async () => {
    const reader = createEip155Reader(rpcUrl);
    const net = mustNetworkRef('eip155:31337');

    const eoaAddr = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
    const safeLikeAddr = '0x0000000000000000000000000000000000005afe';
    const rejectingContractAddr = '0x000000000000000000000000000000000000dead';
    const eip7702PayableEoa = '0x0000000000000000000000000000000000007701';
    const eip7702RejectingEoa = '0x0000000000000000000000000000000000007702';

    // Payable Safe-like receive: emits LOG0(0,0) and STOP (0x60006000a000)
    await rpc(rpcUrl, 'anvil_setCode', [safeLikeAddr, '0x60006000a000']);
    // Non-payable contract: PUSH1 0, PUSH1 0, REVERT (0x60006000fd)
    await rpc(rpcUrl, 'anvil_setCode', [rejectingContractAddr, '0x60006000fd']);
    // EIP-7702 delegation designators (0xef0100 || 20-byte delegate)
    await rpc(rpcUrl, 'anvil_setCode', [
      eip7702PayableEoa,
      `0xef0100${safeLikeAddr.slice(2)}`,
    ]);
    await rpc(rpcUrl, 'anvil_setCode', [
      eip7702RejectingEoa,
      `0xef0100${rejectingContractAddr.slice(2)}`,
    ]);

    expect(await eip155Adapter.checkDestination(parseEip55Address(eoaAddr), net, reader)).toEqual({
      status: 'accepted',
    });
    expect(
      await eip155Adapter.checkDestination(parseEip55Address(safeLikeAddr), net, reader),
    ).toEqual({
      status: 'accepted',
    });
    expect(
      await eip155Adapter.checkDestination(parseEip55Address(rejectingContractAddr), net, reader),
    ).toEqual({
      status: 'refused',
      code: DESTINATION_REFUSAL_CODES.eip155.rejectsNative,
    });
    expect(
      await eip155Adapter.checkDestination(parseEip55Address(eip7702PayableEoa), net, reader),
    ).toEqual({
      status: 'accepted',
    });
    expect(
      await eip155Adapter.checkDestination(parseEip55Address(eip7702RejectingEoa), net, reader),
    ).toEqual({
      status: 'refused',
      code: DESTINATION_REFUSAL_CODES.eip155.rejectsNative,
    });
  }, 30_000);
});
