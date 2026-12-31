import { SuiNetwork } from './local-network.js';

export const SHARED_SUI_ENV = 'ZKPAY_SUI_LOCALNET';
export const LOCALNET_MAX_WORKERS = 4;

export default async function setup(): Promise<() => Promise<void>> {
  const network = await SuiNetwork.start();
  const workerBanks = await network.createWorkerBanks(LOCALNET_MAX_WORKERS * 2);
  process.env[SHARED_SUI_ENV] = JSON.stringify(network.connectionInfo(workerBanks));
  return async () => {
    Reflect.deleteProperty(process.env, SHARED_SUI_ENV);
    await network.stop();
  };
}
