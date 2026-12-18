/**
 * LF-314 · Transaction manager
 *
 * Wraps withTxToast with:
 *   1. Registration in the Zustand tx-store so every transaction is visible in
 *      the navbar tray.
 *   2. Automatic retry on TRY_AGAIN_LATER (congestion) with exponential jitter.
 *   3. Automatic rebuild-and-resign on txBadSeq (stale sequence number).
 *   4. Double-submit guard: a pending entry in the store for the same `label`
 *      prevents the same game action being submitted twice.
 */

import { toast } from 'sonner';
import type { contract } from '@stellar/stellar-sdk';
import type { QueryClient } from '@tanstack/react-query';
import {
  type ContractErrorInfo,
  LYRICSFLIP_ERRORS,
  parseLocalizedContractError,
} from './errors';
import { getClientLocale } from '@/i18n/messages';
import { useTxStore } from '@/store/tx-store';
import { rpc } from '@stellar/stellar-sdk';
import { createConfig } from './stellar-config';

const PUBLIC_PASSPHRASE = 'Public Global Stellar Network ; September 2015';
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

/**
 * Returns the stellar.expert explorer transaction URL for the given network,
 * or `null` when the active network has no public explorer (e.g. local mode).
 */
function explorerTxUrl(
  hash: string,
  networkPassphrase: string,
): string | null {
  if (networkPassphrase === PUBLIC_PASSPHRASE) {
    return `https://stellar.expert/explorer/public/tx/${hash}`;
  }
  if (networkPassphrase === TESTNET_PASSPHRASE) {
    return `https://stellar.expert/explorer/testnet/tx/${hash}`;
  }
  return null;
}

/** True when the error looks like a Soroban TRY_AGAIN_LATER status. */
function isTryAgainLater(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return /TRY_AGAIN_LATER|try_again_later/i.test(text);
}

/** True when the error is a stale sequence number. */
function isBadSeq(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return /txBadSeq|bad_seq|sequence/i.test(text);
}

/**
 * Returns a jittered delay in milliseconds for retry attempt `n` (0-indexed).
 * Base is 2 s, doubles each time up to 30 s, with ±20 % jitter.
 */
function retryDelayMs(attempt: number): number {
  const base = Math.min(2_000 * 2 ** attempt, 30_000);
  const jitter = base * 0.2 * (Math.random() * 2 - 1);
  return Math.round(base + jitter);
}

/**
 * Tracks pending operations keyed by transaction hash so concurrent
 * confirmations never overwrite each other's terminal status.
 */
const pendingByHash = new Map<string, string>();

/**
 * Resolves the store entry id for a transaction hash. When a hash is already
 * tracked, returns the existing id so concurrent confirmations update their
 * own entry rather than sharing or overwriting status.
 */
function trackPending(hash: string, txId: string): string {
  const existing = pendingByHash.get(hash);
  if (existing) return existing;
  pendingByHash.set(hash, txId);
  return txId;
}

function releasePending(hash: string): void {
  pendingByHash.delete(hash);
}

export interface ManagedTxOptions {
  /** Short label shown in the tray and toast ("Join round #42"). */
  label: string;
  /** Maximum number of automatic retries on transient errors. Default: 3. */
  maxRetries?: number;
  /** Query keys to invalidate after success. */
  invalidateKeys?: unknown[][];
  queryClient?: QueryClient;
  errors?: Record<number, ContractErrorInfo>;
}

/**
 * Builds, signs and submits a mutating Soroban transaction with:
 *  - Sonner toast feedback (pending → success / failed).
 *  - Entry in the Zustand tx-store (visible in the navbar tray).
 *  - Retry on TRY_AGAIN_LATER with exponential jitter.
 *  - Rebuild-and-resign on txBadSeq.
 *  - Double-submit guard by label.
 */
export async function withManagedTx<T>(
  build: () => Promise<contract.AssembledTransaction<T>>,
  networkPassphrase: string,
  options: ManagedTxOptions,
): Promise<T> {
  const {
    label,
    maxRetries = 3,
    invalidateKeys,
    queryClient,
    errors = LYRICSFLIP_ERRORS,
  } = options;

  const store = useTxStore.getState();

  // --- Double-submit guard ---
  const inFlight = store.transactions.find(
    (tx) =>
      tx.label === label &&
      (tx.status === 'pending' || tx.status === 'retrying'),
  );
  if (inFlight) {
    toast.warning(`"${label}" is already being submitted. Please wait.`);
    throw new Error(`Double-submit guard: "${label}" is already in flight.`);
  }

  const txId = store.addTx(label);
  const toastId = toast.loading(`${label} — waiting for signature…`);

  let lastError: unknown;
  let trackedHash: string | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const assembled = await build();
      await assembled.sign();

      store.updateTx(txId, { status: 'pending' });
      toast.loading(`${label} — submitting…`, { id: toastId });

      const signed = assembled.signed;
      if (!signed) throw new Error('Missing signed transaction.');
      const maxTime = Number(signed.timeBounds?.maxTime ?? 0);
      const expired = () => maxTime > 0 && Date.now() > maxTime * 1000;
      const expiryMessage = 'Transaction expired. Retry to sign a fresh transaction.';
      if (expired()) throw new Error(expiryMessage);

      const hash = signed.hash().toString('hex');
      trackedHash = hash;
      const entryId = trackPending(hash, txId);
      store.updateTx(entryId, { hash });
      let result: T;
      try {
        const sent = await assembled.send();
        result = sent.result;
      } catch (submissionError) {
        const server = new rpc.Server(assembled.options.rpcUrl, {
          allowHttp: assembled.options.allowHttp,
        });
        const receipt = await server.pollTransaction(hash);
        if (receipt.status === 'SUCCESS' && receipt.returnValue) {
          result = assembled.options.parseResultXdr(receipt.returnValue);
        } else if (receipt.status === 'FAILED') {
          throw new Error('The submitted transaction failed on the ledger.');
        } else if (expired()) {
          throw new Error(expiryMessage);
        } else {
          throw submissionError;
        }
      }

      // Update store with final hash and success status
      store.updateTx(entryId, { status: 'success', hash });
      releasePending(hash);

      const explorerUrl = hash ? explorerTxUrl(hash, networkPassphrase) : null;
      toast.success(`${label} — confirmed`, {
        id: toastId,
        action: explorerUrl
          ? {
              label: 'View',
              onClick: () => window.open(explorerUrl, '_blank'),
            }
          : undefined,
      });

      // Invalidate React Query caches
      if (queryClient && invalidateKeys?.length) {
        await Promise.all(
          invalidateKeys.map((key) =>
            queryClient.invalidateQueries({ queryKey: key }),
          ),
        );
      }

      return result;
    } catch (err) {
      lastError = err;

      if (isBadSeq(err) && attempt < maxRetries) {
        // Stale sequence: we need a fresh assembled transaction (new nonce)
        // so we simply loop — `build()` will re-simulate on the next iteration.
        const delay = retryDelayMs(attempt);
        store.updateTx(txId, {
          status: 'retrying',
          attempts: attempt + 2,
          error: 'Stale sequence number — rebuilding transaction…',
        });
        toast.loading(
          `${label} — stale sequence, retrying in ${Math.round(delay / 1000)} s…`,
          { id: toastId },
        );
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }

      if (isTryAgainLater(err) && attempt < maxRetries) {
        const delay = retryDelayMs(attempt);
        store.updateTx(txId, {
          status: 'retrying',
          attempts: attempt + 2,
          error: 'Network congestion — retrying…',
        });
        toast.loading(
          `${label} — network busy, retrying in ${Math.round(delay / 1000)} s…`,
          { id: toastId },
        );
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }

      // Permanent failure
      const { message } = parseLocalizedContractError(
        err,
        errors,
        getClientLocale(),
      );
      store.updateTx(txId, { status: 'failed', error: message });
      if (trackedHash) releasePending(trackedHash);
      toast.error(`${label} — failed: ${message}`, { id: toastId });
      // Return the decoded cause to callers so their UI can show the same
      throw err;
    }
  }

  throw lastError;
}
