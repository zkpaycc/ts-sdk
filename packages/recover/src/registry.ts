import { createRegistryClient, getSnapshot } from '@zkpay/registry';

export const REGISTRY = createRegistryClient(getSnapshot());
