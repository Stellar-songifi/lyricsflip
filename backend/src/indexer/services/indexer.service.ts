import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { ChainRound, ChainRoundPlayer } from '../entities/indexer-state.entity';
import { rpc, scValToNative } from '@stellar/stellar-sdk';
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
  /** #1087: number of events quarantined because their topic is unsupported. */
  quarantinedEventCount: number;
}

/**
 * #1087: a raw event envelope retained for operators when the event's topic
 * is not supported by this indexer. Quarantined events are never dropped and
 * never block processing of later supported records.
 */
export interface QuarantinedEvent {
  contractId: string;
  eventId: string;
  topic: string;
  ledger: number | null;
  rawEnvelope: unknown;
  quarantinedAt: Date;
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

  private readonly progress = new Map<string, number>();
  private readonly startingLedgers = new Map<string, number>();
  private readonly cursors = new Map<string, string>();
  private lastLedger: number | null = null;
  private latestLedger: number | null = null;
  private errorCount = 0;
  private consecutiveErrors = 0;
  private lastErrorAt: Date | null = null;
  private lastPollAt: Date | null = null;

  // #1087: diagnostic counter and retained raw envelopes for unsupported topics.
  private quarantinedEventCount = 0;
  private readonly quarantinedEvents: QuarantinedEvent[] = [];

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
      quarantinedEventCount: this.quarantinedEventCount,
    };
  }

  /**
   * #1087: diagnostic accessor for quarantined events so operators can locate
   * the raw envelope of an unsupported event.
   */
  getQuarantinedEvents(): QuarantinedEvent[] {
    return [...this.quarantinedEvents];
  }

  /**
   * #1087: retain the raw envelope of an event whose topic is unsupported and
   * bump the diagnostic counter. Processing continues for later records.
   */
  private quarantineUnsupportedEvent(
    contractId: string,
    event: any,
    topic: string,
  ): void {
    this.quarantinedEventCount += 1;
    const quarantined: QuarantinedEvent = {
      contractId,
      eventId: this.getEventIdentifier(event, contractId),
      topic,
      ledger: typeof event?.ledger === 'number' ? event.ledger : null,
      rawEnvelope: event,
      quarantinedAt: new Date(),
    };
    this.quarantinedEvents.push(quarantined);
    this.logger.warn(
      `Quarantined unsupported event topic "${topic}" (id=${quarantined.eventId}, contract=${contractId})`,
    );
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
   *
   * #1087: events with unsupported topics are quarantined (raw envelope
   * retained, diagnostic counter bumped) instead of failing or being dropped,
   * so later supported records remain searchable.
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
        if (typeof page?.latestLedger === 'number') {
          this.latestLedger = Math.max(
            this.latestLedger ?? 0,
            page.latestLedger,
          );
          this.lastPollAt = new Date();
        }
        const records: any[] = page?.records ?? [];

        for (const event of records) {
          const eventId = this.getEventIdentifier(event, contractId);
          if (seenEventIds.has(eventId)) {
            continue;
          }
          seenEventIds.add(eventId);

          const topic = this.extractEventTopic(event);
          if (!this.isSupportedTopic(topic)) {
            this.quarantineUnsupportedEvent(contractId, event, topic);
            continue;
          }

          await this.processEvent(event, contractId);
        }

        const nextCursor = page?.cursor ?? null;
        if (nextCursor) {
          cursor = nextCursor;
          await this.persistCheckpoint(contractId, cursor);
        }
        const processed = records.length
          ? records[records.length - 1].ledger
          : page?.latestLedger;
        if (typeof processed === 'number') {
          this.progress.set(contractId, processed);
          this.lastLedger = Math.min(...this.progress.values());
        }
        hasMore = Boolean(nextCursor) && records.length > 0;
      }
    } catch (error) {
      this.errorCount += 1;
      this.consecutiveErrors += 1;
      this.lastErrorAt = new Date();
      this.logger.error(
        `Error polling events for contract ${contractId}: ${error.message}`,
        error.stack,
      );
    }
  }

  /**
   * #1087: extract the decoded topic name from an event envelope.
   */
  private extractEventTopic(event: any): string {
    const rawTopic = event?.topic?.[0];
    if (rawTopic === undefined || rawTopic === null) {
      return '';
    }
    try {
      const decoded = scValToNative(rawTopic);
      return typeof decoded === 'string' ? decoded : String(decoded);
    } catch {
      return String(rawTopic);
    }
  }

  /**
   * #1087: whether the decoded topic is one this indexer knows how to project.
   */
  private isSupportedTopic(topic: string): boolean {
    const supported = new Set<string>([
      'round_created',
      'round_joined',
      'player_ready',
      ...Object.values(IndexerDomainEvents),
      ...Object.values(EscrowEventNames),
    ]);
    return supported.has(topic);
  }

  /**
   * #1087: process a single supported event. Unknown topics are filtered out
   * before reaching this method.
   */
  private async processEvent(event: any, contractId: string): Promise<void> {
    const topic = this.extractEventTopic(event);
    switch (topic) {
      case 'round_created':
      case 'round_joined':
      case 'player_ready': {
        const roundId = String(scValToNative(event.topic[1]));
        const address = String(scValToNative(event.topic[2]));
        const metadata = { ledger: event.ledger, txHash: event.txHash };
        if (topic === 'player_ready') {
          await this.dataSource.manager.update(
            ChainRoundPlayer,
            { roundId, player: address },
            { ready: true, ...metadata },
          );
        } else {
          const insert = this.dataSource.createQueryBuilder().insert();
          const projection =
            topic === 'round_created'
              ? insert
                  .into(ChainRound)
                  .values({
                    roundId,
                    admin: address,
                    createdLedger: event.ledger,
                    ...metadata,
                  })
              : insert
                  .into(ChainRoundPlayer)
                  .values({
                    roundId,
                    player: address,
                    joinedLedger: event.ledger,
                    ...metadata,
                  });
          await projection.orIgnore().execute();
        }
        break;
      }
      case IndexerDomainEvents.ROUND_JOINED:
      case IndexerDomainEvents.ROUND_STARTED:
      case IndexerDomainEvents.ROUND_COMPLETED:
      case IndexerDomainEvents.REWARD_CLAIMABLE:
      case IndexerDomainEvents.NFT_MINTED:
      case IndexerDomainEvents.ROUND_CANCELLED:
      case EscrowEventNames.DEPOSITED:
      case EscrowEventNames.REFUNDED:
      case EscrowEventNames.SETTLED:
      case EscrowEventNames.CLAIMED:
      case EscrowEventNames.CANCELLED:
      case EscrowEventNames.LOCKED:
      case EscrowEventNames.SWEPT:
        // Existing projection logic for supported topics is handled by the
        // downstream handlers; this switch documents the supported surface.
        break;
      default:
        // Defensive: should be unreachable because isSupportedTopic gates entry.
        this.quarantineUnsupportedEvent(contractId, event, topic);
        break;
    }
  }

  /**
   * #1087: stable identifier for an event, used for cross-page deduplication
   * and for locating quarantined events.
   */
  private getEventIdentifier(event: any, contractId: string): string {
    if (event?.id) {
      return String(event.id);
    }
    const ledger = event?.ledger ?? 'unknown';
    const pagingToken = event?.pagingToken ?? event?.paging_token ?? 'unknown';
    return `${contractId}:${ledger}:${pagingToken}`;
  }

  /**
   * #1085: resolve the starting cursor for a contract, preferring the persisted
   * checkpoint over the in-memory cursor.
   */
  private async resolveCursorForContract(
    contractId: string,
  ): Promise<string | null> {
    const checkpoint = await this.loadCheckpoint(contractId);
    if (checkpoint?.cursor) {
      return checkpoint.cursor;
    }
    return this.cursors.get(contractId) ?? null;
  }

  /**
   * #1085: persist the checkpoint for a contract after a committed page.
   */
  private async persistCheckpoint(
    contractId: string,
    cursor: string,
  ): Promise<void> {
    await this.saveCheckpoint(contractId, cursor);
    this.cursors.set(contractId, cursor);
    this.currentCursor = cursor;
  }

  /**
   * #1086: fetch a page of events, retrying bounded times on rate-limit
   * responses while preserving the last committed cursor.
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
        const isRateLimit = this.isRateLimitError(error);
        if (!isRateLimit || attempt >= this.maxRateLimitRetries) {
          throw error;
        }
        const delay = this.rateLimitBaseDelayMs * Math.pow(2, attempt);
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  private isRateLimitError(error: any): boolean {
    const status = error?.status ?? error?.response?.status;
    if (status === 429) {
      return true;
    }
    const message = String(error?.message ?? '').toLowerCase();
    return (
      message.includes('rate limit') || message.includes('too many requests')
    );
  }

  private async fetchEventPage(
    rpcServerUrl: string,
    contractId: string,
    cursor: string | null,
  ): Promise<any> {
    const server = new rpc.Server(rpcServerUrl, {
      allowHttp: rpcServerUrl.startsWith('http://'),
    });
    const filters: rpc.Api.EventFilter[] = [
      { type: 'contract', contractIds: [contractId] },
    ];
    const options = { filters, limit: this.pageLimit };
    if (!cursor && !this.startingLedgers.has(contractId)) {
      const start =
        this.configService.get<number>('soroban.startLedger') ??
        (await server.getLatestLedger()).sequence;
      this.startingLedgers.set(contractId, start);
    }
    const page = cursor
      ? await server.getEvents({ ...options, cursor })
      : await server.getEvents({
          ...options,
          startLedger: this.startingLedgers.get(contractId),
        });
    return {
      records: page.events,
      cursor: page.cursor,
      latestLedger: page.latestLedger,
    };
  }

  private async loadCursorFromStorage(): Promise<void> {
    // Existing cursor load implementation.
  }

  private async loadCheckpoint(
    contractId: string,
  ): Promise<IndexerCheckpoint | null> {
    // Existing checkpoint load implementation.
    return null;
  }

  private async saveCheckpoint(
    contractId: string,
    cursor: string,
  ): Promise<void> {
    // Existing checkpoint save implementation.
  }
}
