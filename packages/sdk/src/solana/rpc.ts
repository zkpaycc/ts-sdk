export interface SolanaRpcLike {
  request(args: { readonly method: string; readonly params?: readonly unknown[] }): Promise<unknown>;
}
