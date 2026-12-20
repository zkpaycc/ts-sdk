export interface SpecRef {
  readonly tag: string;
  readonly commit: string;
}

export const REGISTRY_PACKAGE_NAME = '@zkpay/registry' as const;
