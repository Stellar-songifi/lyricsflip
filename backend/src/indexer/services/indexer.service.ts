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
   */
  private async pollAndProcessEvents(
    rpcServerUrl: string,
    contractId: string,
  ): Promise<void> {
    try {
      const seenEventIds = new Set<string>();
      let cursor = this.currentCursor;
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
          await this.saveCursorToStorage(this.currentCursor);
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
   * Fetch a single page of contract events from Soroban RPC.
   * Overridable so tests can serve two pages with an overlapping boundary.
   */
  protected async fetchEventPage(
    rpcServerUrl: string,
    contractId: string,
    cursor: string | null,
  ): Promise<{ records: any[]; pagingToken?: string | null }> {
    // TODO: Implement Soroban RPC polling
    // const client = new SorobanRpc.Server(rpcServerUrl);
    // return client.getEvents({
    //   contractIds: [contractId],
    //   startLedger: this.getLedgerFromCursor(),
    //   cursor,
    //   limit: this.pageLimit,
    // });
    void rpcServerUrl;
    void contractId;
    void cursor;
    return { records: [], pagingToken: null };
  }

  /**
   * Stable identifier for an event, used to deduplicate across RPC pages.
   */
  private getEventIdentifier(event: any, contractId: string): string {
    if (event?.id) {
      return String(event.id);
    }
    const transactionHash = event?.transactionHash ?? '';
    const eventIndex = event?.eventIndex ?? '';
    return `${contractId}:${transactionHash}:${eventIndex}`;
  }

  /**
   * Process a single event and upsert database records
   */
  private async processEvent(event: any, contractId: string): Promise<void> {
    try {
      const eventType = event.type;
      const transactionHash = event.transactionHash;
      const eventIndex = event.eventIndex;

      // Create composite key for idempotency
      const eventKey = `${contractId}:${transactionHash}:${eventIndex}`;

      // Check if already processed (idempotency)
      // const existing = await this.eventRepository.findOne({ where: { eventKey } });
      // if (existing) return;

      // LF-340: route escrow contract events to the wager projection.
      const escrowContractId = this.configService.get<string>(
        'soroban.escrowContractId',
      );
      if (escrowContractId && contractId === escrowContractId) {
        await this.processEscrowEvent(event, transactionHash);
        return;
      }

      void eventType;
      void eventKey;
    } catch (error) {
      this.logger.error(
        `Failed to process event ${event?.id ?? ''} for contract ${contractId}: ${error.message}`,
      );
      throw error;
    }
  }

  /**
   * LF-340: project an escrow contract event into a Wager row.
   */
  private async processEscrowEvent(
    event: any,
    transactionHash: string,
  ): Promise<void> {
    void event;
    void transactionHash;
    void this.wagerService;
    void WagerStatus;
  }

  private async loadCursorFromStorage(): Promise<void> {
    // TODO: load persisted cursor
  }

  private async saveCursorToStorage(cursor: string | null): Promise<void> {
    void cursor;
    // TODO: persist cursor
  }
}
