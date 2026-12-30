/** In a file without Kit, because `@zkpay/sdk/pay` needs this type in projects that don't have Kit. */
export interface SolanaRpcLike {
  request(args: { readonly method: string; readonly params?: readonly unknown[] }): Promise<unknown>;
}
