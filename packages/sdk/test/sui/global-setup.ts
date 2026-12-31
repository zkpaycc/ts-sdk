import { SuiNetwork } from './local-network.js';

export const SHARED_SUI_ENV = 'ZKPAY_SUI_LOCALNET';

export default async function setup(): Promise<() => Promise<void>> {
  const network = await SuiNetwork.start();
  process.env[SHARED_SUI_ENV] = JSON.stringify(network.connectionInfo());
  return async () => {
    Reflect.deleteProperty(process.env, SHARED_SUI_ENV);
    await network.stop();
  };
}
