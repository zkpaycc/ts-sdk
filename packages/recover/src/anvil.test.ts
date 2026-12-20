import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FAMILY_CODES, encodeId } from '@zkpay/core';
import {
  formatEip55Address,
  parseEip55Address,
  schemeConstants as evmSchemeConstants,
} from '@zkpay/family-evm';
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  http,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RECOVER_EXIT_CODES, runRecoverCli } from './index.js';

// Anvil default account #0 & #1 private keys (test-only)
const ANVIL_KEY_0 =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as Hex;
const ANVIL_KEY_1 =
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as Hex;

// Minimal solc 0.9.0 Paris StandardToken (mint/balanceOf/transfer) creation bytecode
const STANDARD_TOKEN_INITCODE =
  '0x6080604052348015600f57600080fd5b506101fa8061001f6000396000f3fe608060405234801561001057600080fd5b50600436106100415760003560e01c806340c10f191461004657806370a082311461005b578063a9059cbb1461008e575b600080fd5b61005961005436600461018d565b6100b1565b005b61007b6100693660046101b7565b60006020819052908152604090205481565b6040519081526020015b60405180910390f35b6100a161009c36600461018d565b6100e2565b6040519015158152602001610085565b6001600160a01b038216600090815260208190526040812080548392906100d99084906101d9565b90915550505050565b3360009081526020819052604081205482111561013c5760405162461bcd60e51b8152602060048201526014602482015273494e53554646494349454e545f42414c414e434560601b604482015260640160405180910390fd5b5033600090815260208190526040808220805484900390556001600160a01b0384168252902080548201905560015b92915050565b80356001600160a01b038116811461018857600080fd5b919050565b600080604083850312156101a057600080fd5b6101a983610171565b946020939093013593505050565b6000602082840312156101c957600080fd5b6101d282610171565b9392505050565b8082018082111561016b57634e487b7160e01b600052601160045260246000fd' as Hex;

const TOKEN_ABI = parseAbi([
  'function mint(address to, uint256 amount)',
  'function balanceOf(address account) view returns (uint256)',
]);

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

const requireAnvil = process.env['ZKPAY_REQUIRE_ANVIL'] === '1';
const anvilBin = requireAnvil ? findAnvilBinary() : null;

if (requireAnvil && anvilBin === null) {
  throw new Error('ZKPAY_REQUIRE_ANVIL=1 was set, but anvil was not found');
}

describe.skipIf(anvilBin === null)('zkpay-recover eip155/1 Anvil E2E drill (SDK-12)', () => {
  let proc: ChildProcess | undefined;
  let rpcUrl = '';
  const chainId = 31337;

  beforeAll(async () => {
    if (anvilBin === null) return;
    const port = 18_700 + Math.floor(Math.random() * 400);
    rpcUrl = `http://127.0.0.1:${String(port)}`;
    proc = spawn(anvilBin, ['--host', '127.0.0.1', '--port', String(port), '--chain-id', String(chainId), '--silent'], {
      stdio: 'ignore',
    });

    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
        });
        if (res.ok) return;
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for Anvil at ${rpcUrl}`);
  }, 20_000);

  afterAll(() => {
    proc?.kill('SIGTERM');
  });

  it('deploys factory in 1 tx via Nick proxy and sweeps ETH + ERC-20 with exact 50-bps ceil fee math', async () => {
    const chain = defineChain({
      id: chainId,
      name: 'Anvil',
      nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [rpcUrl] } },
    });
    const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
    const payer = privateKeyToAccount(ANVIL_KEY_1);
    const walletClient = createWalletClient({ account: payer, chain, transport: http(rpcUrl) });

    // Fresh merchant destination address (not Anvil #0 treasury!)
    const destBytes = new Uint8Array(20).fill(0x55);
    const destAddress = formatEip55Address(destBytes) as Address;
    const treasuryAddress = evmSchemeConstants().treasury as Address;

    // 1. Deploy ERC-20 token on Anvil (no zkpay contracts deployed yet!)
    const tokenDeployHash = await walletClient.sendTransaction({
      account: payer,
      data: STANDARD_TOKEN_INITCODE,
    });
    const tokenReceipt = await publicClient.waitForTransactionReceipt({ hash: tokenDeployHash });
    const tokenAddress = tokenReceipt.contractAddress;
    expect(tokenAddress).toBeTruthy();
    if (tokenAddress === null || tokenAddress === undefined) return;

    // 2. Encode payment ID referencing this ERC-20 on chainId 31337 (0x7a69)
    const idText = encodeId({
      family: FAMILY_CODES.eip155,
      scheme: 1,
      networkRef: new Uint8Array([0x7a, 0x69]),
      anchor: evmSchemeConstants().factoryBytes,
      destination: destBytes,
      nonce: new Uint8Array(16).fill(0x42),
      terms: [{ tag: 0x01, value: parseEip55Address(tokenAddress) }],
    });

    // 3. Derive deposit offline via CLI `address`
    const addrOut: string[] = [];
    const addrRes = await runRecoverCli(['address', idText, '--json'], {
      stdout: (l) => { addrOut.push(l); },
      stderr: () => {},
    });
    expect(addrRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const depositAddress = (JSON.parse(addrOut.join('\n')) as { depositAddress: Address }).depositAddress;

    // 4. Fund deposit with 1.000000000000000003 ETH (tests ceil rounding!) + 100_000_001 token units
    const ethPaid = 1_000_000_000_000_000_003n;
    const tokenPaid = 100_000_001n;

    const ethFundHash = await walletClient.sendTransaction({
      account: payer,
      to: depositAddress,
      value: ethPaid,
    });
    await publicClient.waitForTransactionReceipt({ hash: ethFundHash });

    const mintHash = await walletClient.sendTransaction({
      account: payer,
      to: tokenAddress,
      data: encodeFunctionData({
        abi: TOKEN_ABI,
        functionName: 'mint',
        args: [depositAddress, tokenPaid],
      }),
    });
    await publicClient.waitForTransactionReceipt({ hash: mintHash });

    // 5. Before deploy-anchors, `sweep` refuses cleanly with exit 3 suggesting deploy-anchors
    const preOut: string[] = [];
    const preErr: string[] = [];
    const preRes = await runRecoverCli(
      ['sweep', idText, '--rpc', rpcUrl, '--key', 'env:SWEEPER_KEY', '--yes'],
      {
        stdout: (l) => { preOut.push(l); },
        stderr: (l) => { preErr.push(l); },
        env: { SWEEPER_KEY: ANVIL_KEY_1 },
      },
    );
    expect(preRes.exitCode).toBe(RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED);
    expect(preErr.join('\n')).toContain('deploy-anchors');

    // 6. `deploy-anchors` deploys factory + implementation in ONE tx through Nick's proxy
    const depOut: string[] = [];
    const depRes = await runRecoverCli(
      ['deploy-anchors', idText, '--rpc', rpcUrl, '--key', 'env:SWEEPER_KEY', '--json'],
      {
        stdout: (l) => { depOut.push(l); },
        stderr: () => {},
        env: { SWEEPER_KEY: ANVIL_KEY_1 },
      },
    );
    expect(depRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const depJson = JSON.parse(depOut.join('\n')) as {
      alreadyDeployed: boolean;
      factory: string;
      implementation: string;
      txHash: string;
    };
    expect(depJson.alreadyDeployed).toBe(false);
    expect(depJson.factory).toBe(evmSchemeConstants().factory);
    expect(depJson.implementation).toBe(evmSchemeConstants().implementation);

    // 7. `balances` sees both ETH and ERC-20 automatically (ID's own token term included!)
    const balOut: string[] = [];
    const balRes = await runRecoverCli(['balances', idText, '--rpc', rpcUrl, '--json'], {
      stdout: (l) => { balOut.push(l); },
      stderr: () => {},
    });
    expect(balRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const balJson = JSON.parse(balOut.join('\n')) as {
      balances: Array<{ asset: string; amount: string }>;
    };
    expect(balJson.balances.map((b) => b.amount)).toContain(ethPaid.toString(10));
    expect(balJson.balances.map((b) => b.amount)).toContain(tokenPaid.toString(10));

    // 8. `sweep --print-unsigned` works with NO key and prints factory target + calldata
    const unsOut: string[] = [];
    const unsRes = await runRecoverCli(
      ['sweep', idText, '--rpc', rpcUrl, '--print-unsigned', '--json'],
      { stdout: (l) => { unsOut.push(l); }, stderr: () => {} },
    );
    expect(unsRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const unsJson = JSON.parse(unsOut.join('\n')) as {
      unsigned: { to: string; data: string };
    };
    expect(unsJson.unsigned.to).toBe(evmSchemeConstants().factory);
    expect(unsJson.unsigned.data).toMatch(/^0x[0-9a-f]+$/);

    // 9. Execute `sweep` with file: key source (sweeping both ETH and ERC-20 in 1 tx!)
    // Use ANVIL_KEY_1 as sweeper so Anvil #0 treasury ETH balance changes ONLY by exact fee!
    const treasuryEthBefore = await publicClient.getBalance({ address: treasuryAddress });
    const tmpKeyFile = path.join(os.tmpdir(), `zkpay-recover-key-${String(Date.now())}`);
    fs.writeFileSync(tmpKeyFile, ANVIL_KEY_1, 'utf8');
    const sweepOut: string[] = [];
    try {
      const sweepRes = await runRecoverCli(
        ['sweep', idText, '--rpc', rpcUrl, '--key', `file:${tmpKeyFile}`, '--yes', '--json'],
        { stdout: (l) => { sweepOut.push(l); }, stderr: () => {} },
      );
      expect(sweepRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    } finally {
      fs.rmSync(tmpKeyFile, { force: true });
    }

    // 10. Verify exact ceil(amount * 50 / 10_000) fee math on chain for BOTH ETH and ERC-20
    const expectedEthFee = (ethPaid + 199n) / 200n;
    const expectedEthMerchant = ethPaid - expectedEthFee;
    const expectedTokFee = (tokenPaid + 199n) / 200n;
    const expectedTokMerchant = tokenPaid - expectedTokFee;

    const destEthAfter = await publicClient.getBalance({ address: destAddress });
    const treasuryEthAfter = await publicClient.getBalance({ address: treasuryAddress });
    expect(destEthAfter).toBe(expectedEthMerchant);
    expect(treasuryEthAfter - treasuryEthBefore).toBe(expectedEthFee);

    const destTokAfter = await publicClient.readContract({
      address: tokenAddress,
      abi: TOKEN_ABI,
      functionName: 'balanceOf',
      args: [destAddress],
    });
    const treasuryTokAfter = await publicClient.readContract({
      address: tokenAddress,
      abi: TOKEN_ABI,
      functionName: 'balanceOf',
      args: [treasuryAddress],
    });
    expect(destTokAfter).toBe(expectedTokMerchant);
    expect(treasuryTokAfter).toBe(expectedTokFee);

    // 11. Running `sweep` again reports NOTHING_TO_SWEEP (exit 4)
    const emptyRes = await runRecoverCli(
      ['sweep', idText, '--rpc', rpcUrl, '--key', 'env:SWEEPER_KEY', '--yes', '--json'],
      { stdout: () => {}, stderr: () => {}, env: { SWEEPER_KEY: ANVIL_KEY_0 } },
    );
    expect(emptyRes.exitCode).toBe(RECOVER_EXIT_CODES.NOTHING_TO_SWEEP);
  }, 30_000);
});
