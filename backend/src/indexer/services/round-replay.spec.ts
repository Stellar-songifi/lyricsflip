import { randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { RoundsReadService } from '../../domains/rounds/providers/rounds-read.service';
import {
  ChainRound,
  ChainRoundPlayer,
  ChainRoundResult,
} from '../entities/indexer-state.entity';
import { IndexerService } from './indexer.service';

it('reads the ledger start and tied final scores after reconnecting', async () => {
  const schema = 'replay_' + randomUUID().replace(/-/g, '');
  const db = new DataSource({
    type: 'postgres',
    url:
      process.env.DATABASE_URL ??
      'postgres://postgres:postgres@localhost:5432/lyricsflip',
    schema,
    entities: [ChainRound, ChainRoundPlayer, ChainRoundResult],
  });
  await db.initialize();
  try {
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.synchronize();
    const indexer = new IndexerService(
      new ConfigService(),
      new EventEmitter2(),
      db,
      null!,
      null!,
    );
    const roundId = '42';
    await db.getRepository(ChainRound).insert({ roundId, status: 'open' });
    const start = {
      type: 'RoundStarted',
      data: { roundId, start_time: 1710000000 },
    };
    await indexer['processEvent'](start, 'game');
    await indexer['processEvent'](start, 'game');
    await indexer['processEvent'](
      {
        type: 'RoundCompleted',
        data: {
          roundId,
          scores: { alice: 9, bob: 9, chris: 3 },
          winners: ['alice', 'bob'],
        },
      },
      'game',
    );
    await db.destroy();
    await db.initialize();
    const reader = new RoundsReadService(
      db.getRepository(ChainRound),
      db.getRepository(ChainRoundPlayer),
      db.getRepository(ChainRoundResult),
      { get: jest.fn(), set: jest.fn() } as never,
    );
    const round = await reader.getRoundById(roundId);
    expect(round.startedAt).toBe(new Date(1710000000000).toISOString());
    expect(round.status).toBe('completed');
    expect(
      round.results
        .map(({ address, points, won }) => [address, points, won])
        .sort(),
    ).toEqual([
      ['alice', 9, true],
      ['bob', 9, true],
      ['chris', 3, false],
    ]);
  } finally {
    if (db.isInitialized) {
      await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.destroy();
    }
  }
});
