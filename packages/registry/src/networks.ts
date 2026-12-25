/** The CAIP-2 ids of the networks zkpay starts with. Every function takes any other id as well. */
export const NETWORKS = Object.freeze({
  ETHEREUM: 'eip155:1',
  BASE: 'eip155:8453',
  BSC: 'eip155:56',
  SEPOLIA: 'eip155:11155111',
  BASE_SEPOLIA: 'eip155:84532',
  BSC_TESTNET: 'eip155:97',
  SOLANA_MAINNET: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  SOLANA_DEVNET: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
  SUI_MAINNET: 'sui:mainnet',
  SUI_TESTNET: 'sui:testnet',
} as const);
