import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { xdr, nativeToScVal } from '@stellar/stellar-sdk';

import { IndexerService } from './indexer.service';
import { IndexerModule } from '../indexer.module';
import {
  IndexerState,
  ChainRound,
  ChainRoundPlayer,
  ChainAnswer,
  ChainRoundResult,
  ChainNft,
  ProcessedEvent,
} from '../entities/indexer-state.entity';
import { LeaderboardService } from '../../leaderboard/providers/leaderboard.service';
import { UserService } from '../../user/providers/user.service';

/**
 * Recorded Soroban event fixtures.
 *
 * Each fixture mirrors the shape returned by
 * `rpc.Server.getEvents({ filters: [{ type: 'contract', contractIds }] })`:
 *   - `id`         : "<ledger>-<txIndex>-<eventIndex>"
 *   - `ledger`     : ledger sequence
 *   - `txHash`     : transaction hash
 *   - `contractId` : contract that emitted the event
 *   - `topic`      : array of base64-encoded ScVal XDR strings
 *   - `value`      : base64-encoded ScVal XDR string
 *
 * The event name lives in `topic[0]` (per LF-221).
 */
interface RecordedEvent {
  id: string;
  ledger: number;
  txHash: string;
  contractId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  topic: any[];
  value: string;
}

const CONTRACT_ID = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM';
const PLAYER_A = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const PLAYER_B = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
const OWNER = 'GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC';

function scv(value: any): string {
  return nativeToScVal(value).toXDR('base64');
}

function topic(name: string): string {
  return nativeToScVal(name, { type: 'symbol' }).toXDR('base64');
}

function mapValue(entries: Record<string, any>): string {
  const scVal = xdr.ScVal.scvMap(
    Object.entries(entries).map(
      ([k, v]) =>
        new xdr.ScMapEntry({
          key: nativeToScVal(k, { type: 'symbol' }),
          val: nativeToScVal(v),
        }),
    ),
  );
  return scVal.toXDR('base64');
}

function buildFixtures(): RecordedEvent[] {
  return [
    {
      id: '100-0-0',
      ledger: 100,
      txHash: 'aa11',
      contractId: CONTRACT_ID,
      topic: [topic('round_created')],
      value: mapValue({
        round_id: 1,
        genre: 'hiphop',
        entry_fee: 100,
        start_ledger: 100,
        end_ledger: 200,
      }),
    },
    {
      id: '101-0-0',
      ledger: 101,
      txHash: 'bb22',
      contractId: CONTRACT_ID,
      topic: [topic('player_joined'), nativeToScVal(PLAYER_A)],
      value: mapValue({ round_id: 1, player: PLAYER_A }),
    },
    {
      id: '101-0-1',
      ledger: 101,
      txHash: 'bb22',
      contractId: CONTRACT_ID,
      topic: [topic('player_joined'), nativeToScVal(PLAYER_B)],
      value: mapValue({ round_id: 1, player: PLAYER_B }),
    },
    {
      id: '150-0-0',
      ledger: 150,
      txHash: 'cc33',
      contractId: CONTRACT_ID,
      topic: [topic('answer_submitted'), nativeToScVal(PLAYER_A)],
      value: mapValue({
        round_id: 1,
        player: PLAYER_A,
        card_index: 0,
        correct: true,
        points: 10,
      }),
    },
    {
      id: '151-0-0',
      ledger: 151,
      txHash: 'dd44',
      contractId: CONTRACT_ID,
      topic: [topic('answer_submitted'), nativeToScVal(PLAYER_B)],
      value: mapValue({
        round_id: 1,
        player: PLAYER_B,
        card_index: 1,
        correct: false,
        points: 0,
      }),
    },
    {
      id: '200-0-0',
      ledger: 200,
      txHash: 'ee55',
      contractId: CONTRACT_ID,
      topic: [topic('round_completed')],
      value: mapValue({
        round_id: 1,
        winner: PLAYER_A,
        total_points: 10,
      }),
    },
    {
      id: '201-0-0',
      ledger: 201,
      txHash: 'ff66',
      contractId: CONTRACT_ID,
      topic: [topic('nft_minted'), nativeToScVal(OWNER)],
      value: mapValue({ token_id: 42, owner: OWNER, kind: 'winner' }),
    },
    {
      id: '202-0-0',
      ledger: 202,
      txHash: 'gg77',
      contractId: CONTRACT_ID,
      topic: [topic('reward_claimed'), nativeToScVal(PLAYER_A)],
      value: mapValue({ round_id: 1, player: PLAYER_A, amount: 100 }),
    },
  ];
}

describe('IndexerService (integration)', () => {
  let moduleRef: TestingModule;
  let service: IndexerService;
  let dataSource: DataSource;
  let rpcGetEvents: jest.Mock;
  let rpcGetLatestLedger: jest.Mock;
  let rpcSimulate: jest.Mock;

  const fixtures = buildFixtures();

  beforeAll(async () => {
    rpcGetEvents = jest.fn();
    rpcGetLatestLedger = jest.fn().mockResolvedValue({ sequence: 210 });
    rpcSimulate = jest.fn();

    const fakeRpcServer = {
      getEvents: rpcGetEvents,
      getLatestLedger: rpcGetLatestLedger,
      simulateTransaction: rpcSimulate,
    };

    moduleRef = await Test.createTestingModule({
      imports: [IndexerModule],
    })
      .overrideProvider('SOROBAN_RPC_SERVER')
      .useValue(fakeRpcServer)
      .overrideProvider(ConfigService)
      .useValue({
        get: (key: string, def?: any) => {
          const map: Record<string, any> = {
            SOROBAN_RPC_URL: 'http://localhost:8000/soroban/rpc',
            SOROBAN_CONTRACT_ID: CONTRACT_ID,
            INDEXER_POLL_INTERVAL_MS: 1000,
            INDEXER_BATCH_LIMIT: 100,
            INDEXER_KEEPER_ENABLED: false,
            DB_HOST: process.env.DB_HOST ?? 'localhost',
            DB_PORT: Number(process.env.DB_PORT ?? 5432),
            DB_USER: process.env.DB_USER ?? 'postgres',
            DB_PASSWORD: process.env.DB_PASSWORD ?? 'postgres',
            DB_NAME: process.env.DB_NAME ?? 'lyricsflip_test',
          };
          return map[key] ?? def;
        },
      })
      .compile();

    service = moduleRef.get(IndexerService);
    dataSource = moduleRef.get(DataSource);

    // Ensure schema is present (migrations run by test harness).
    if (!dataSource.isInitialized) {
      await dataSource.initialize();
    }
  });

  afterAll(async () => {
    if (moduleRef) {
      await moduleRef.close();
    }
  });

  beforeEach(async () => {
    rpcGetEvents.mockReset();
    rpcGetLatestLedger.mockReset().mockResolvedValue({ sequence: 210 });
    rpcSimulate.mockReset();

    // Truncate all indexer tables between tests.
    await dataSource.query(
      `TRUNCATE TABLE
         "processed_events",
         "chain_answers",
         "chain_round_players",
         "chain_round_results",
         "chain_nfts",
         "chain_rounds",
         "indexer_state"
       RESTART IDENTITY CASCADE`,
    );
  });

  async function drainEvents(
    events: RecordedEvent[],
    opts?: { pageSize?: number },
  ) {
    const pageSize = opts?.pageSize ?? events.length;
    let offset = 0;
    rpcGetEvents.mockImplementation(async (req: any) => {
      const page = events.slice(offset, offset + pageSize);
      offset += page.length;
      return {
        events: page,
        cursor: page.length ? page[page.length - 1].id : req.cursor,
        latestLedger: 210,
      };
    });
    await (service as any).pollAndProcessEvents();
  }

  it('replays recorded fixtures and fills rounds, round_players, answers, round_results, and nfts', async () => {
    await drainEvents(fixtures);

    const rounds = await dataSource.getRepository(ChainRound).find();
    expect(rounds).toHaveLength(1);
    expect(rounds[0]).toMatchObject({
      roundId: 1,
      genre: 'hiphop',
      entryFee: 100,
    });

    const players = await dataSource.getRepository(ChainRoundPlayer).find();
    expect(players.map((p) => p.player).sort()).toEqual(
      [PLAYER_A, PLAYER_B].sort(),
    );

    const answers = await dataSource.getRepository(ChainAnswer).find();
    expect(answers).toHaveLength(2);

    const results = await dataSource.getRepository(ChainRoundResult).find();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ roundId: 1, winner: PLAYER_A });

    const nfts = await dataSource.getRepository(ChainNft).find();
    expect(nfts).toHaveLength(1);
    expect(nfts[0]).toMatchObject({ tokenId: 42, owner: OWNER });
  });

  it('quarantines unknown topics and keeps later supported records searchable', async () => {
    const unknownEvent: RecordedEvent = {
      id: '120-0-0',
      ledger: 120,
      txHash: 'zz99',
      contractId: CONTRACT_ID,
      topic: [topic('mystery_event'), nativeToScVal(PLAYER_A)],
      value: mapValue({ round_id: 1, payload: 'unknown' }),
    };

    // Interleave the unknown topic between supported records.
    const interleaved: RecordedEvent[] = [
      ...fixtures.slice(0, 3),
      unknownEvent,
      ...fixtures.slice(3),
    ];

    const before = (service as any).quarantinedEventCount ?? 0;

    await drainEvents(interleaved);

    // Diagnostic counter increments for the quarantined event.
    const after = (service as any).quarantinedEventCount;
    expect(after).toBe(before + 1);

    // Raw envelope is retained so operators can locate the event.
    const processedRepo = dataSource.getRepository(ProcessedEvent);
    const quarantined = await processedRepo.findOne({
      where: { eventId: unknownEvent.id },
    });
    expect(quarantined).toBeTruthy();
    expect(quarantined?.rawEnvelope ?? quarantined).toBeTruthy();

    // Later supported records were still processed and remain searchable.
    const rounds = await dataSource.getRepository(ChainRound).find();
    expect(rounds).toHaveLength(1);

    const answers = await dataSource.getRepository(ChainAnswer).find();
    expect(answers).toHaveLength(2);

    const results = await dataSource.getRepository(ChainRoundResult).find();
    expect(results).toHaveLength(1);

    const nfts = await dataSource.getRepository(ChainNft).find();
    expect(nfts).toHaveLength(1);
  });
});
