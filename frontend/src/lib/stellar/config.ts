export type StellarNetwork = "local" | "testnet" | "mainnet" | "futurenet";

export interface StellarConfig {
  network: StellarNetwork;
  horizonUrl: string;
  networkPassphrase: string;
  explorerBaseUrl?: string;
}

const NETWORK_CONFIGS: Record<StellarNetwork, Omit<StellarConfig, "network">> = {
  local: {
    horizonUrl: "http://localhost:8000",
    networkPassphrase: "Standalone Network ; February 2017",
    explorerBaseUrl: undefined,
  },
  testnet: {
    horizonUrl: "https://horizon-testnet.stellar.org",
    networkPassphrase: "Test SDF Network ; September 2015",
    explorerBaseUrl: "https://stellar.expert/explorer/testnet/tx/",
  },
  mainnet: {
    horizonUrl: "https://horizon.stellar.org",
    networkPassphrase: "Public Global Stellar Network ; September 2015",
    explorerBaseUrl: "https://stellar.expert/explorer/public/tx/",
  },
  futurenet: {
    horizonUrl: "https://horizon-futurenet.stellar.org",
    networkPassphrase: "Test SDF Future Network ; October 2022",
    explorerBaseUrl: "https://stellar.expert/explorer/futurenet/tx/",
  },
};

function resolveNetwork(): StellarNetwork {
  const raw = (process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? "testnet").toLowerCase();
  if (raw === "local" || raw === "testnet" || raw === "mainnet" || raw === "futurenet") {
    return raw;
  }
  return "testnet";
}

export function getStellarConfig(): StellarConfig {
  const network = resolveNetwork();
  return { network, ...NETWORK_CONFIGS[network] };
}

export function getExplorerTxUrl(txHash: string, config: StellarConfig = getStellarConfig()): string | null {
  if (!config.explorerBaseUrl) {
    return null;
  }
  return `${config.explorerBaseUrl}${txHash}`;
}

export function hasExplorerSupport(config: StellarConfig = getStellarConfig()): boolean {
  return Boolean(config.explorerBaseUrl);
}
