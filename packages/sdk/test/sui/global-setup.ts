import { SuiNetwork, type SharedSuiNetwork } from './local-network.js';

export const SHARED_SUI_ENV = 'ZKPAY_SUI_LOCALNET';
export const LOCALNET_MAX_WORKERS = 4;

export default async function setup(): Promise<() => Promise<void>> {
  const network = await SuiNetwork.start();
  const bankSecretKeys = await network.createWorkerBanks(LOCALNET_MAX_WORKERS * 2);
  const shared: SharedSuiNetwork = { url: network.url, bankSecretKeys };
  process.env[SHARED_SUI_ENV] = JSON.stringify(shared);
  return async () => {
    Reflect.deleteProperty(process.env, SHARED_SUI_ENV);
    await network.stop();
  };
}
