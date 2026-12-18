'use client';

/**
 * useOwnedNfts
 *
 * Returns the NFT badges owned by `address` on the LyricsFlip NFT contract,
 * each with its milestone kind and display name.
 *
 * Badges are loaded one page at a time (`MAX_TOKENS_PER_PAGE` tokens). A page
 * makes two RPC calls however many tokens the wallet holds in total:
 * 1. `simulateTransaction` of `tokens_of_owner(owner, start, MAX_TOKENS_PER_PAGE)`
 *    (LF-170, paged for #1165) to list the page's token ids.
 * 2. One batched `getLedgerEntries` that reads every `TokenKind(id)` entry
 *    (LF-168) for the page at once, instead of one `token_kind` call per token.
 *
 * Failures are isolated per badge (#1164): if the metadata read for a page
 * fails, its badges are still returned with `metadataError` set, and each one
 * can be retried on its own with `retryBadge`.
 *
 * Badge order (#1167): badges are sorted by token id, which the contract
 * assigns from an increasing counter at mint time. Ascending token id is
 * therefore issuance order, and it does not depend on the order the RPC
 * returns tokens in.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { createConfig } from '../lib/stellar/stellar-config';
import { MILESTONE_NAMES, type Milestone } from '../lib/stellar/types';

/** Mirrors `MAX_TOKENS_PER_PAGE` in the NFT contract. */
const MAX_TOKENS_PER_PAGE = 50;

/** Attempts made for a metadata read before the affected badges are marked failed. */
const METADATA_READ_ATTEMPTS = 2;

export interface NftMetadata {
  tokenId: bigint;
  /** Milestone the badge represents (`token_kind`). */
  kind: number;
  /** Display name for the milestone, when the kind is known. */
  name?: string;
  /** Optional badge image URL. */
  image?: string;
  /** True when this badge's metadata could not be read. It can be retried with `retryBadge`. */
  metadataError?: boolean;
}

export interface OwnedNftsPage {
  items: NftMetadata[];
  /** True when the owner may hold more tokens beyond this page. */
  hasMore: boolean;
}

export interface UseOwnedNftsResult {
  nfts: NftMetadata[];
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  refresh: () => void;
  loadMore: () => void;
  retryBadge: (tokenId: bigint) => void;
}

/** Ledger key of the NFT contract's `DataKey::TokenKind(token_id)` entry. */
function tokenKindKey(contractId: string, tokenId: bigint): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol('TokenKind'),
        nativeToScVal(tokenId, { type: 'u128' }),
      ]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

function getNftContext() {
  const { lyricsflipNftContractId, rpcUrl, networkPassphrase } = createConfig();
  if (!lyricsflipNftContractId) {
    throw new Error('NFT contract ID is not configured');
  }
  const server = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith('http://') });
  return { contractId: lyricsflipNftContractId, server, networkPassphrase };
}

/** Reads the kind of each token in one batched `getLedgerEntries` call. */
async function readKinds(
  server: rpc.Server,
  contractId: string,
  tokenIds: bigint[],
): Promise<Map<bigint, number>> {
  const keys = tokenIds.map((id) => tokenKindKey(contractId, id));
  const { entries } = await server.getLedgerEntries(...keys);
  const kindByKey = new Map<string, number>();
  for (const entry of entries) {
    if (entry.val.type !== 'contractData') continue;
    kindByKey.set(
      entry.key.toXDR('base64'),
      Number(scValToNative(entry.val.contractData.val)),
    );
  }
  // `token_kind` defaults to 0 when no kind was stored.
  return new Map(tokenIds.map((id, i) => [id, kindByKey.get(keys[i].toXDR('base64')) ?? 0]));
}

/** Like `readKinds`, retried a bounded number of times. Returns null if every attempt fails. */
async function readKindsWithRetry(
  server: rpc.Server,
  contractId: string,
  tokenIds: bigint[],
): Promise<Map<bigint, number> | null> {
  for (let attempt = 0; attempt < METADATA_READ_ATTEMPTS; attempt++) {
    try {
      return await readKinds(server, contractId, tokenIds);
    } catch {
      // Try again; the caller marks the badges as failed if all attempts fail.
    }
  }
  return null;
}

function toNft(tokenId: bigint, kind: number | null): NftMetadata {
  if (kind === null) {
    return { tokenId, kind: 0, metadataError: true };
  }
  return { tokenId, kind, name: MILESTONE_NAMES[kind as Milestone] };
}

/**
 * Sorts badges into issuance order (ascending token id). Returns a new array.
 * See the module comment for why token id is the sort key.
 */
export function sortByIssuance(nfts: NftMetadata[]): NftMetadata[] {
  return [...nfts].sort((a, b) => (a.tokenId < b.tokenId ? -1 : a.tokenId > b.tokenId ? 1 : 0));
}

/** Fetches one page of the owner's badges, starting at index `start` of their token list. */
export async function fetchOwnedNfts(owner: string, start = 0): Promise<OwnedNftsPage> {
  const { contractId, server, networkPassphrase } = getNftContext();

  // RPC call 1: list this page's token ids. A read-only simulation needs no
  // funded source account, so the owner's address with sequence 0 is enough.
  const tx = new TransactionBuilder(new Account(owner, '0'), {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(
      new Contract(contractId).call(
        'tokens_of_owner',
        nativeToScVal(owner, { type: 'address' }),
        nativeToScVal(start, { type: 'u32' }),
        nativeToScVal(MAX_TOKENS_PER_PAGE, { type: 'u32' }),
      ),
    )
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error);
  }
  const tokenIds = (sim.result ? scValToNative(sim.result.retval) : []) as bigint[];
  if (tokenIds.length === 0) {
    return { items: [], hasMore: false };
  }

  // RPC call 2: read this page's token kinds in one batched request.
  const kinds = await readKindsWithRetry(server, contractId, tokenIds);
  const items = sortByIssuance(
    tokenIds.map((tokenId) => toNft(tokenId, kinds ? (kinds.get(tokenId) ?? 0) : null)),
  );
  return {
    items,
    hasMore: tokenIds.length === MAX_TOKENS_PER_PAGE,
  };
}

export function useOwnedNfts(address: string | null | undefined): UseOwnedNftsResult {
  const [nfts, setNfts] = useState<NftMetadata[]>([]);
  const [nextStart, setNextStart] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!address) {
      setNfts([]);
      setNextStart(0);
      setHasMore(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const page = await fetchOwnedNfts(address, 0);
      setNfts(page.items);
      setNextStart(page.items.length);
      setHasMore(page.hasMore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch owned NFTs');
    } finally {
      setIsLoading(false);
    }
  }, [address]);

  const loadMore = useCallback(async () => {
    if (!address || !hasMore || isLoading || isLoadingMore) return;
    setIsLoadingMore(true);
    setError(null);
    try {
      const page = await fetchOwnedNfts(address, nextStart);
      setNfts((prev) => {
        const seen = new Set(prev.map((n) => n.tokenId));
        return sortByIssuance([...prev, ...page.items.filter((n) => !seen.has(n.tokenId))]);
      });
      setNextStart(nextStart + page.items.length);
      setHasMore(page.hasMore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch owned NFTs');
    } finally {
      setIsLoadingMore(false);
    }
  }, [address, hasMore, isLoading, isLoadingMore, nextStart]);

  const retryBadge = useCallback(async (tokenId: bigint) => {
    try {
      const { contractId, server } = getNftContext();
      const kinds = await readKindsWithRetry(server, contractId, [tokenId]);
      if (!kinds) return; // Still failing: leave the badge marked as failed.
      const updated = toNft(tokenId, kinds.get(tokenId) ?? 0);
      setNfts((prev) => prev.map((n) => (n.tokenId === tokenId ? updated : n)));
    } catch {
      // Configuration errors leave the badge marked as failed.
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return {
    nfts,
    isLoading,
    isLoadingMore,
    hasMore,
    error,
    refresh: load,
    loadMore,
    retryBadge,
  };
}
