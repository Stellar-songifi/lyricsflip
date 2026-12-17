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
        const page = await this.fetchEventPage(rpcServerUrl, contractId, cursor);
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
          await this.saveCheckpoint(contractId, nextCursor);
        }
      }

      this.logger.debug(
        `Polled contract ${contractId} at cursor ${this.currentCursor}`,
      );
    } catch (error) {
      this.logger.error(
        `RPC polling failed for contract ${contractId}: ${error.message}`,
      );
      throw error;
    }
  }

  /**
   * #1085: resolve the starting cursor for a contract. Prefers the persisted
   * per-contract checkpoint (network + contract + cursor) so a restarted
   * worker resumes from the saved position; falls back to the in-memory
   * cursor for backwards compatibility.
   */
  private async resolveCursorForContract(
    contractId: string,
  ): Promise<string | null> {
    const checkpoint = await this.loadCheckpoint(contractId);
    if (checkpoint) {
      this.currentCursor = checkpoint.cursor;
      return checkpoint.cursor;
    }
    return this.currentCursor;
  }

  /**
   * #1085: persist the network and contract checkpoint alongside projection
   * writes. Stored in the indexer state table keyed by network + contract so
   * multiple contracts and networks do not clobber each other.
   */
  protected async saveCheckpoint(
    contractId: string,
    cursor: string,
  ): Promise<void> {
    const network = this.getNetworkIdentifier();
    const checkpoint: IndexerCheckpoint = {
      network,
      contractId,
      cursor,
      updatedAt: new Date().toISOString(),
    };

    try {
      await this.dataSource.query(
        `INSERT INTO indexer_checkpoints (network, contract_id, cursor, updated_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (network, contract_id)
         DO UPDATE SET cursor = EXCLUDED.cursor, updated_at = EXCLUDED.updated_at`,
        [checkpoint.network, checkpoint.contractId, checkpoint.cursor, checkpoint.updatedAt],
      );
    } catch (error) {
      this.logger.error(
        `Failed to persist checkpoint for contract ${contractId}: ${error.message}`,
      );
      throw error;
    }
  }

  /**
   * #1085: load the persisted checkpoint for a contract on the current network.
   */
  protected async loadCheckpoint(
    contractId: string,
  ): Promise<IndexerCheckpoint | null> {
    const network = this.getNetworkIdentifier();
    try {
      const rows: any[] = await this.dataSource.query(
        `SELECT network, contract_id, cursor, updated_at
         FROM indexer_checkpoints
         WHERE network = $1 AND contract_id = $2
         LIMIT 1`,
        [network, contractId],
      );
      if (!rows || rows.length === 0) {
        return null;
      }
      const row = rows[0];
      return {
        network: row.network,
        contractId: row.contract_id,
        cursor: row.cursor,
        updatedAt:
          row.updated_at instanceof Date
            ? row.updated_at.toISOString()
            : String(row.updated_at),
      };
    } catch (error) {
      this.logger.warn(
        `Failed to load checkpoint for contract ${contractId}: ${error.message}`,
      );
      return null;
    }
  }

  /**
   * #1085: stable network identifier used to scope checkpoints.
   */
  private getNetworkIdentifier(): string {
    return (
      this.configService.get<string>('soroban.network') ??
      this.configService.get<string>('stellar.network') ??
      'unknown'
    );
  }

  /**
   * Fetch a single page of contract events from Soroban RPC.
   * Overridable so tests can serve two pages with an overlapping boundary.
   */
  protected async fetchEventPage(
    rpcServerUrl: string,
    contractId: string,
    cursor: string | null,


/* … truncated 2483 chars — edit only what you need near the top … */
