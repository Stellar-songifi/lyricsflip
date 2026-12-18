'use client';

import { useState } from 'react';
import { useOwnedNfts, type NftMetadata } from '@/hooks/use-owned-nfts';
import { createConfig } from '@/lib/stellar/stellar-config';

interface NftBadgeGalleryProps {
  address: string | null | undefined;
}

/**
 * A responsive grid of NFT badges owned by `address`.
 * Each badge shows its image (or a placeholder) and its token ID / name.
 *
 * Part of Issue #476 / LF-059.
 */
export function NftBadgeGallery({ address }: NftBadgeGalleryProps) {
  const { nfts, isLoading, error, refresh } = useOwnedNfts(address);
  const [selectedTokenId, setSelectedTokenId] = useState<bigint | null>(null);
  const selectedNft = nfts.find((nft) => nft.tokenId === selectedTokenId) ?? null;

  if (!address) {
    return (
      <section aria-label="NFT badge gallery">
        <p className="text-gray-500 text-sm">Connect your wallet to see your badges.</p>
      </section>
    );
  }

  return (
    <section aria-label="NFT badge gallery" className="mt-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-bold text-gray-900">My Badges</h2>
        <button
          onClick={refresh}
          className="text-sm text-purple-600 hover:underline focus-visible:ring-2 focus-visible:ring-purple-500 rounded"
          aria-label="Refresh badge gallery"
          disabled={isLoading}
        >
          {isLoading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      {/* Loading state */}
      {isLoading && nfts.length === 0 && (
        <div
          role="status"
          aria-label="Loading badges"
          className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4"
        >
          {[...Array(4)].map((_, i) => (
            <div
              key={i}
              className="animate-pulse bg-gray-100 rounded-2xl h-36"
              aria-hidden="true"
            />
          ))}
        </div>
      )}

      {/* Error state */}
      {error && (
        <p role="alert" className="text-red-600 text-sm">
          {error}
        </p>
      )}

      {/* Empty state */}
      {!isLoading && !error && nfts.length === 0 && (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <img
            src="/newbadge.png"
            alt=""
            className="w-20 h-20 opacity-30 mb-4"
            aria-hidden="true"
          />
          <p className="text-gray-500 text-sm">No badges yet. Win rounds to earn them!</p>
        </div>
      )}

      {/* Badge grid */}
      {nfts.length > 0 && (
        <ul
          className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 list-none p-0"
          aria-label={`${nfts.length} badge${nfts.length === 1 ? '' : 's'}`}
        >
          {nfts.map((nft) => (
            <BadgeCard
              key={nft.tokenId.toString()}
              nft={nft}
              selected={nft.tokenId === selectedTokenId}
              onSelect={() => setSelectedTokenId(nft.tokenId)}
            />
          ))}
        </ul>
      )}

      {/* Details for the selected badge */}
      {selectedNft && (
        <BadgeDetails nft={selectedNft} onClose={() => setSelectedTokenId(null)} />
      )}
    </section>
  );
}

// ── Individual badge card ──────────────────────────────────────────────────

function BadgeCard({
  nft,
  selected,
  onSelect,
}: {
  nft: NftMetadata;
  selected: boolean;
  onSelect: () => void;
}) {
  const label = nft.name ?? `Badge #${nft.tokenId.toString()}`;

  return (
    <li
      className={`flex flex-col items-center p-4 bg-white border rounded-2xl shadow-sm hover:shadow-md transition-shadow ${
        selected ? 'border-purple-500 ring-2 ring-purple-300' : 'border-purple-100'
      }`}
    >
      {/* Badge image */}
      {nft.image ? (
        <img
          src={nft.image}
          alt={label}
          className="w-16 h-16 object-contain mb-3 rounded-full"
        />
      ) : (
        <img
          src="/newbadge.png"
          alt={label}
          className="w-16 h-16 object-contain mb-3 rounded-full"
        />
      )}

      {/* Badge name / ID */}
      <p className="text-xs font-semibold text-gray-800 text-center leading-tight truncate w-full text-center">
        {label}
      </p>
      <p className="text-xs text-gray-400 mt-1">#{nft.tokenId.toString()}</p>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className="mt-2 text-xs text-purple-600 hover:underline focus-visible:ring-2 focus-visible:ring-purple-500 rounded"
      >
        View details
      </button>
    </li>
  );
}

// ── Selected badge details ─────────────────────────────────────────────────

function BadgeDetails({ nft, onClose }: { nft: NftMetadata; onClose: () => void }) {
  const contractId = createConfig().lyricsflipNftContractId || 'Not configured';
  const label = nft.name ?? `Badge #${nft.tokenId.toString()}`;

  return (
    <aside
      aria-label="Badge details"
      className="mt-6 p-4 bg-white border border-purple-100 rounded-2xl shadow-sm"
    >
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-base font-semibold text-gray-900">{label}</h3>
        <button
          type="button"
          onClick={onClose}
          className="text-sm text-gray-500 hover:underline focus-visible:ring-2 focus-visible:ring-purple-500 rounded"
        >
          Close
        </button>
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="font-medium text-gray-700">Token ID</dt>
        <dd className="font-mono text-gray-900 break-all">{nft.tokenId.toString()}</dd>
        <dt className="font-medium text-gray-700">Contract</dt>
        <dd className="font-mono text-gray-900 break-all">{contractId}</dd>
      </dl>
    </aside>
  );
}
