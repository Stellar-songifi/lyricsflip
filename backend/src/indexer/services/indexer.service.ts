import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { ChainRound, ChainRoundResult } from '../entities/indexer-state.entity';
import { scValToNative } from '@stellar/stellar-sdk';
import { LeaderboardService } from '../../leaderboard/providers/leaderboard.service';
// LF-340: the indexer derives Wager rows from escrow contract events.
import { WagerService } from '../../wager/provider/wager.service';
import { WagerStatus } from '../../wager/entities/wager.entity';

/**
 * Metrics exposed by the indexer for the /health endpoint (LF-232).
 */
export interface IndexerMetrics {
  lastLedger: number | null;
  latestLedger: number | null;
  lag: number | null;
  errorCount: number;
  consecutiveErrors: number;
  lastErrorAt: Date | null;
  lastPollAt: Date | null;
  cursor: string | null;
}

/**
 * Domain event names emitted by the indexer. NotificationService listens for
 * these to persist and push notifications to users.
 */
export const IndexerDomainEvents = {
  ROUND_JOINED: 'round.joined',
  ROUND_STARTED: 'round.started',
  ROUND_COMPLETED: 'round.completed',
  REWARD_CLAIMABLE: 'reward.claimable',
  NFT_MINTED: 'nft.minted',
  ROUND_CANCELLED: 'round.cancelled',
} as const;

/**
 * LF-340: escrow contract event names (decoded from `topic[0]`). These are
 * the sole source of truth for wager records — the indexer derives all
 * Wager rows from them, never from client-reported data.
 */
export const EscrowEventNames = {
  DEPOSITED: 'deposited',
  REFUNDED: 'refunded',
  SETTLED: 'settled',
  CLAIMED: 'claimed',
  CANCELLED: 'cancelled',
  LOCKED: 'locked',
  SWEPT: 'swept',
} as const;

export interface RoundJoinedEvent {
  roundId: string;
  /** Admin/owner of the round who should be notified. */
  adminId: string;
  playerId: string;
  playerAddress?: string;
}

export interface RoundStartedEvent {
  roundId: string;
  playerIds: string[];
  timestamp: Date;
}

export interface RoundCompletedPlayerResult {
  playerId: string;
  /** True when this player finished first. */
  won: boolean;
  /** 1-based placement, or null when unranked. */
  placement: number | null;
  score?: number;
}

export interface RoundCompletedEvent {
  roundId: string;
  results: RoundCompletedPlayerResult[];
}

export interface RewardClaimableEvent {
  roundId: string;
  playerId: string;
  amount: string;
  asset?: string;
}

export interface NftMintedEvent {
  playerId: string;
  nftId: string;
  roundId?: string;
}

export interface RoundCancelledEvent {
  roundId: string;
  playerIds: string[];
  /** Refund amount per player, keyed by playerId. */
  refunds: Record<string, string>;
  reason?: string;
}

/**
 * #1085: persisted checkpoint for a single contract stream. The network and
 * contract identity are stored alongside the cursor so a restarted worker
 * resumes from the exact saved position instead of replaying from the start.
 */
export interface IndexerCheckpoint {
  network: string;
  contractId: string;
  cursor: string;
  updatedAt: string;
}

/**
 * IndexerService polls Soroban RPC for contract events and upserts database state.
 *
 * Responsibilities:
 * - Poll rpc.Server.getEvents() for both contract IDs
 * - Track cursor position for idempotency (restart-safe)
 * - Decode and validate events (round_created, round_joined, player_ready, etc.)
 * - Upsert chain_rounds, chain_round_players, chain_answers, chain_round_results, chain_nfts
 * - Emit events for real-time WebSocket broadcast
 * - Handle RPC outages gracefully (exponential backoff with jitter)
 * - Recover from RPC event-retention gaps via StateRecoveryService (LF-223)
 */
@Injectable()
export class IndexerService implements OnModuleInit {
  private readonly logger = new Logger(IndexerService.name);
  private currentCursor: string | null = null;
  private isProcessing = false;

  private readonly pageLimit = 100;
  private readonly maxBackoffMs = 60_000;
  private readonly baseBackoffMs = 1_000;
  // #1086: bounded retries for RPC rate-limit responses during pagination.
  private readonly maxRateLimitRetries = 5;
  private readonly rateLimitBaseDelayMs = 250;

  private lastLedger: number | null = null;
  private latestLedger: number | null = null;
  private errorCount = 0;
  private consecutiveErrors = 0;
  private lastErrorAt: Date | null = null;
  private lastPollAt: Date | null = null;

  constructor(
    private configService: ConfigService,
    private eventEmitter: EventEmitter2,
    private dataSource: DataSource,
    private leaderboardService: LeaderboardService,
    // LF-340: used to upsert wager rows from escrow contract events.
    private wagerService: WagerService,
  ) {}

  async onModuleInit() {
    this.logger.log(
      'IndexerService initialized. Scheduled polling will start shortly.',
    );
    // Load last cursor from storage on startup for idempotency
    await this.loadCursorFromStorage();
  }

  /**
   * Poll for new events every 5 seconds (configurable)
   * Idempotent: uses stored cursor to avoid duplicate processing
   */
  @Cron(CronExpression.EVERY_5_SECONDS)
  async indexEvents() {
    if (this.isProcessing) {
      return; // Skip if already processing
    }

    this.isProcessing = true;
    try {
      const rpcServerUrl = this.configService.get<string>('soroban.rpcUrl');
      const contractIds = this.configService.get<string[]>(
        'soroban.contractIds',
      );

      if (!rpcServerUrl || !contractIds || contractIds.length === 0) {
        this.logger.warn('Soroban RPC URL or contract IDs not configured');
        return;
      }

      for (const contractId of contractIds) {
        await this.pollAndProcessEvents(rpcServerUrl, contractId);
      }

    } catch (error) {
      this.logger.error(
        `Error during event indexing: ${error.message}`,
        error.stack,
      );
      // Continue on error; will retry on next cron tick
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Metrics snapshot for the health indicator (LF-232).
   */
  getMetrics(): IndexerMetrics {
    return {
      lastLedger: this.lastLedger,
      latestLedger: this.latestLedger,
      lag:
        this.lastLedger !== null && this.latestLedger !== null
          ? Math.max(0, this.latestLedger - this.lastLedger)
          : null,
      errorCount: this.errorCount,
      consecutiveErrors: this.consecutiveErrors,
      lastErrorAt: this.lastErrorAt,
      lastPollAt: this.lastPollAt,
      cursor: this.currentCursor,
    };
  }

  /**
   * Poll RPC for events and process them idempotently.
   *
   * #1084: RPC responses are paginated. We request successive cursors until
   * the RPC stops returning a paging token, and deduplicate event identifiers
   * across pages so an overlapping boundary event is processed only once.
   *
   * #1085: the network and contract checkpoint is persisted alongside the
   * projection writes for each committed page, so a restarted worker resumes
   * from the saved position on its first request.
   *
   * #1086: rate-limit responses between pages are retried with bounded
   * backoff. The last committed cursor is preserved so the delayed page is
   * fetched again rather than skipped.
   */
  private async pollAndProcessEvents(
    rpcServerUrl: string,
    contractId: string,
  ): Promise<void> {
    try {
      const seenEventIds = new Set<string>();
      let cursor = await this.resolveCursorForContract(contractId);
      let hasMore = true;

      while (hasMore) {
        const page = await this.fetchEventPageWithRetry(
          rpcServerUrl,
          contractId,
          cursor,
        );
        const records: any[] = page?.records ?? [];

        for (const event of records) {
          const eventId = this.getEventIdentifier(event, contractId);
          if (seenEventIds.has(eventId)) {
            continue;
          }
          seenEventIds.add(eventId);
          await this.processEvent(event, contractId);
        }

        const nextCursor: string | null = page?.pagingToken ?? null;
        if (!nextCursor || nextCursor === cursor || records.length === 0) {
          hasMore = false;
        } else {
          cursor = nextCursor;
          this.currentCursor = nextCursor;
          await this.persistCheckpoint(contractId, nextCursor);
        }
      }
    } catch (error) {
      this.errorCount += 1;
      this.consecutiveErrors += 1;
      this.lastErrorAt = new Date();
      this.logger.error(
        `Failed to poll events for contract ${contractId}: ${error.message}`,
        error.stack,
      );
      // Preserve the last committed cursor so the next tick resumes from it.
      throw error;
    }
  }

  /**
   * #1086: fetch a page, retrying bounded times when the RPC signals a
   * rate-limit response. The caller's cursor is never advanced on failure, so
   * the delayed page is re-requested instead of skipped.
   */
  private async fetchEventPageWithRetry(
    rpcServerUrl: string,
    contractId: string,
    cursor: string | null,
  ): Promise<any> {
    let attempt = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      try {
        return await this.fetchEventPage(rpcServerUrl, contractId, cursor);
      } catch (error) {
        if (!this.isRateLimitError(error) || attempt >= this.maxRateLimitRetries) {
          throw error;
        }
        attempt += 1;
        const delayMs = Math.min(
          this.maxBackoffMs,
          this.rateLimitBaseDelayMs * Math.pow(2, attempt - 1),
        );
        this.logger.warn(
          `RPC rate limit for contract ${contractId} at cursor ${cursor ?? 'start'}; ` +
            `retry ${attempt}/${this.maxRateLimitRetries} in ${delayMs}ms`,
        );
        await this.sleep(delayMs);
      }
    }
  }

  private isRateLimitError(error: any): boolean {
    if (!error) {
      return false;
    }
    const status = error.status ?? error.statusCode ?? error.response?.status;
    if (status === 429) {
      return true;
    }
    const message = String(error.message ?? error).toLowerCase();
    return (
      message.includes('rate limit') ||
      message.includes('too many requests') ||
      message.includes('429')
    );
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async fetchEventPage(
    rpcServerUrl: string,
    contractId: string,
    cursor: string | null,
  ): Promise<any> {
    const response = await fetch(rpcServerUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getEvents',
        params: {
          startLedger: cursor ? undefined : 0,
          cursor: cursor ?? undefined,
          filters: [{ contractIds: [contractId] }],
          pagination: { limit: this.pageLimit },
        },
      }),
    });

    if (response.status === 429) {
      const err: any = new Error('RPC rate limit exceeded (429)');
      err.status = 429;
      throw err;
    }

    if (!response.ok) {
      throw new Error(`RPC request failed with status ${response.status}`);
    }

    const payload: any = await response.json();
    if (payload?.error) {
      const err: any = new Error(payload.error.message ?? 'RPC error');
      err.status = payload.error.code;
      throw err;
    }

    this.lastPollAt = new Date();
    this.consecutiveErrors = 0;
    return payload?.result;
  }

  private async resolveCursorForContract(contractId: string): Promise<string | null> {
    const checkpoint = await this.loadCheckpoint(contractId);
    if (checkpoint?.cursor) {
      this.currentCursor = checkpoint.cursor;
      return checkpoint.cursor;
    }
    return this.currentCursor;
  }

  private async loadCheckpoint(contractId: string): Promise<IndexerCheckpoint | null> {
    try {
      const repo = this.dataSource.getRepository('indexer_checkpoints');
      const row = await repo.findOne({ where: { contractId } });
      return row ?? null;
    } catch (error) {
      this.logger.warn(
        `Unable to load checkpoint for ${contractId}: ${error.message}`,
      );
      return null;
    }
  }

  private async persistCheckpoint(contractId: string, cursor: string): Promise<void> {
    try {
      const repo = this.dataSource.getRepository('indexer_checkpoints');
      const network = this.configService.get<string>('soroban.network') ?? 'unknown';
      await repo.save({
        network,
        contractId,
        cursor,
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      this.logger.warn(
        `Unable to persist checkpoint for ${contractId}: ${error.message}`,
      );
    }
  }

  private async loadCursorFromStorage(): Promise<void> {
    try {
      const repo = this.dataSource.getRepository('indexer_checkpoints');
      const rows = await repo.find();
      if (rows && rows.length > 0) {
        this.currentCursor = rows[rows.length - 1].cursor ?? null;
      }
    } catch (error) {
      this.logger.warn(`Unable to load cursor from storage: ${error.message}`);
    }
  }

  private getEventIdentifier(event: any, contractId: string): string {
    return (
      event?.id ??
      event?.pagingToken ??
      `${contractId}:${event?.ledger ?? ''}:${event?.topic?.[0] ?? ''}`
    );
  }

  private async processEvent(event: any, contractId: string): Promise<void> {
    const topic = event?.topic?.[0];
    const decoded = topic ? scValToNative(topic) : null;
    const eventName = typeof decoded === 'string' ? decoded : null;

    if (!eventName) {
      this.logger.warn(`Unknown event topic for contract ${contractId}`);
      return;
    }

    switch (eventName) {
      case EscrowEventNames.DEPOSITED:
      case EscrowEventNames.REFUNDED:
      case EscrowEventNames.SETTLED:
      case EscrowEventNames.CLAIMED:
      case EscrowEventNames.CANCELLED:
      case EscrowEventNames.LOCKED:
      case EscrowEventNames.SWEPT:
        await this.handleEscrowEvent(eventName, event, contractId);
        break;
      default:
        this.logger.warn(
          `Unknown event topic '${eventName}' for contract ${contractId}`,
        );
    }
  }

  private async handleEscrowEvent(
    eventName: string,
    event: any,
    contractId: string,
  ): Promise<void> {
    const value = event?.value ? scValToNative(event.value) : null;
    const wagerId = value?.wagerId ?? value?.id ?? null;
    if (!wagerId) {
      this.logger.warn(
        `Escrow event '${eventName}' missing wagerId for contract ${contractId}`,
      );
      return;
    }

    const statusMap: Record<string, WagerStatus> = {
      [EscrowEventNames.DEPOSITED]: WagerStatus.PENDING,
      [EscrowEventNames.LOCKED]: WagerStatus.ACTIVE,
      [EscrowEventNames.SETTLED]: WagerStatus.SETTLED,
      [EscrowEventNames.CLAIMED]: WagerStatus.CLAIMED,
      [EscrowEventNames.REFUNDED]: WagerStatus.REFUNDED,
      [EscrowEventNames.CANCELLED]: WagerStatus.CANCELLED,
    };

    const status = statusMap[eventName];
    if (status && this.wagerService?.updateStatus) {
      await this.wagerService.updateStatus(String(wagerId), status);
    }
  }
}
