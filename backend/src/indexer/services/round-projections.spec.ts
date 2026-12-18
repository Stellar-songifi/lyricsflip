import { DataSource } from 'typeorm';
import { nativeToScVal } from '@stellar/stellar-sdk';
import { ChainRound, ChainRoundPlayer } from '../entities/indexer-state.entity';
import { IndexerService } from './indexer.service';

function fixture(database?: DataSource) {
  const insert = {
    insert: jest.fn().mockReturnThis(),
    into: jest.fn().mockReturnThis(),
    values: jest.fn().mockReturnThis(),
    orIgnore: jest.fn().mockReturnThis(),
    execute: jest.fn(),
  };
  const update = jest.fn();
  const service = new IndexerService(
    {
      get: (key: string) =>
        key.endsWith('contractIds') ? ['contract'] : 'https://rpc.test',
    } as never,
    {} as never,
    database ??
      ({ createQueryBuilder: () => insert, manager: { update } } as never),
    {} as never,
    {} as never,
  );
  return {
    service,
    insert,
    update,
    fetch: jest.spyOn(service as any, 'fetchEventPage'),
  };
}

function event(name: string, address: string, ledger: number) {
  return {
    id: String(ledger),
    ledger,
    topic: [name, 42n, address].map((value) => nativeToScVal(value)),
  };
}

it('inserts creation and each membership with conflict-ignore and scopes readiness to one member', async () => {
  const { service, insert, update, fetch } = fixture();
  const records = [
    event('round_created', 'creator', 1),
    event('round_created', 'replay', 2),
    event('round_joined', 'alice', 3),
    event('round_joined', 'bob', 4),
    event('round_joined', 'alice', 5),
    event('player_ready', 'bob', 6),
  ];
  fetch.mockResolvedValue({ records, latestLedger: 6 });
  await service.indexEvents();
  expect(insert.into.mock.calls.flat()).toEqual([
    ChainRound,
    ChainRound,
    ChainRoundPlayer,
    ChainRoundPlayer,
    ChainRoundPlayer,
  ]);
  expect(
    insert.values.mock.calls.map(([row]) => [
      row.roundId,
      row.admin ?? row.player,
      row.createdLedger ?? row.joinedLedger,
    ]),
  ).toEqual([
    ['42', 'creator', 1],
    ['42', 'replay', 2],
    ['42', 'alice', 3],
    ['42', 'bob', 4],
    ['42', 'alice', 5],
  ]);
  expect(insert.orIgnore).toHaveBeenCalledTimes(5);
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith(
    ChainRoundPlayer,
    { roundId: '42', player: 'bob' },
    expect.objectContaining({ ready: true }),
  );
});

it('observes the advancing head during a failed write and clears lag on recovery', async () => {
  const { service, update, fetch } = fixture();
  fetch.mockResolvedValueOnce({ records: [], latestLedger: 10 });
  await service.indexEvents();
  for (const head of [12, 15]) {
    fetch.mockResolvedValueOnce({
      records: [event('player_ready', 'bob', head)],
      latestLedger: head,
    });
    update.mockRejectedValueOnce(new Error('write unavailable'));
    await service.indexEvents();
    expect(service.getMetrics()).toMatchObject({
      lastLedger: 10,
      lag: head - 10,
      lastPollAt: expect.any(Date),
    });
  }
  fetch.mockResolvedValueOnce({
    records: [event('player_ready', 'bob', 15)],
    latestLedger: 15,
  });
  await service.indexEvents();
  expect(service.getMetrics()).toMatchObject({ lastLedger: 15, lag: 0 });
});

// Use a disposable PostgreSQL database. Temporary schema isolates repeated runs.
(process.env.INDEXER_TEST_DATABASE_URL ? it : it.skip)(
  'preserves creation and membership rows when the RPC replays a round',
  async () => {
    const schema = 'indexer_test_' + process.pid + '_' + Date.now();
    const db = new DataSource({
      type: 'postgres',
      url: process.env.INDEXER_TEST_DATABASE_URL,
      entities: [ChainRound, ChainRoundPlayer],
      schema,
    });
    await db.initialize();
    try {
      await db.query(`CREATE SCHEMA "${schema}"`);
      await db.synchronize();
      const { service, fetch } = fixture(db);
      const records = [
        event('round_created', 'creator', 1),
        event('round_joined', 'alice', 2),
        event('round_joined', 'bob', 3),
        event('player_ready', 'alice', 4),
      ];
      fetch.mockResolvedValueOnce({ records }).mockResolvedValueOnce({
        records: [event('round_created', 'other', 5), ...records.slice(1, 3)],
      });
      await service.indexEvents();
      await service.indexEvents();
      expect(await db.manager.find(ChainRound)).toEqual([
        expect.objectContaining({
          roundId: '42',
          admin: 'creator',
          createdLedger: 1,
        }),
      ]);
      expect(
        await db.manager.find(ChainRoundPlayer, { order: { player: 'ASC' } }),
      ).toEqual([
        expect.objectContaining({
          roundId: '42',
          player: 'alice',
          ready: true,
        }),
        expect.objectContaining({ roundId: '42', player: 'bob', ready: false }),
      ]);
    } finally {
      await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.destroy();
    }
  },
);
