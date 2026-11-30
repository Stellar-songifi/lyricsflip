import { ExecutionContext, CallHandler } from '@nestjs/common';
import { firstValueFrom, of, throwError } from 'rxjs';
import { LoggingInterceptor } from './logging.interceptor';
import { AppLogger } from '../logger/app-logger.service';
import { runWithRequestContext } from '../logger/request-context';

// ---------------------------------------------------------------------------
// Minimal fakes
// ---------------------------------------------------------------------------

function makeContext(overrides: {
  method?: string;
  url?: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
  statusCode?: number;
  responseHeader?: string | undefined;
} = {}): ExecutionContext {
  const req = {
    method: overrides.method ?? 'GET',
    originalUrl: overrides.url ?? '/api/v1/rounds/123',
    params: overrides.params ?? { roundId: '123' },
    query: overrides.query ?? {},
    ip: '127.0.0.1',
  };
  const res = {
    statusCode: overrides.statusCode ?? 200,
    getHeader: jest.fn().mockReturnValue(overrides.responseHeader),
  };
  return {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
  } as unknown as ExecutionContext;
}

function makeHandler(value: unknown): CallHandler {
  return { handle: () => of(value) };
}

function makeThrowingHandler(err: Error): CallHandler {
  return { handle: () => throwError(() => err) };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('LoggingInterceptor', () => {
  let lines: string[];
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;
  let logger: AppLogger;
  let interceptor: LoggingInterceptor;

  beforeEach(() => {
    lines = [];
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation((c: any) => {
      lines.push(String(c));
      return true;
    });
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation((c: any) => {
      lines.push(String(c));
      return true;
    });
    logger = new AppLogger({ json: true, level: 'debug' });
    interceptor = new LoggingInterceptor(logger);
  });

  afterEach(() => {
    stdoutSpy?.mockRestore();
    stderrSpy?.mockRestore();
  });

  it('emits a request-received debug entry before the handler runs', async () => {
    const ctx = makeContext();
    const handler = makeHandler({ roundId: '123' });

    await firstValueFrom(interceptor.intercept(ctx, handler));
    const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const received = entries.find((e: any) => e.msg === 'request received');
    expect(received).toBeDefined();
    expect(received['method']).toBe('GET');
    expect(received['round_id']).toBe('123');
  });

  it('emits a request-handled entry after the handler resolves', async () => {
    await firstValueFrom(interceptor.intercept(makeContext(), makeHandler({})));
    const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    expect(entries.some((e: any) => e.msg === 'request handled')).toBe(true);
  });

  it('emits a request-errored entry when handler throws', async () => {
    await expect(
      firstValueFrom(interceptor.intercept(makeContext(), makeThrowingHandler(new Error('oops')))),
    ).rejects.toThrow('oops');
    const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    expect(entries.some((e: any) => e.msg === 'request errored')).toBe(true);
  });

  it('stamps requestId on log entries when context is active', async () => {
    await runWithRequestContext({ requestId: 'intercept-rid' }, async () => {
      await firstValueFrom(interceptor.intercept(makeContext(), makeHandler({})));
      const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      expect(entries.every((e: any) => e.requestId === 'intercept-rid')).toBe(true);
    });
  });

  it('extracts address from route params', async () => {
    const ctx = makeContext({ params: { address: 'GABCDE' }, url: '/api/v1/players/GABCDE' });
    await firstValueFrom(interceptor.intercept(ctx, makeHandler({})));
    const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const received = entries.find((e: any) => e.msg === 'request received');
    expect(received?.['address']).toBe('GABCDE');
  });

  it('extracts tx_hash from query string', async () => {
    const ctx = makeContext({ query: { tx_hash: 'abc123' } });
    await firstValueFrom(interceptor.intercept(ctx, makeHandler({})));
    const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const received = entries.find((e: any) => e.msg === 'request received');
    expect(received?.['tx_hash']).toBe('abc123');
  });

  it('is a no-op for non-HTTP contexts (WebSocket)', async () => {
    const wsCtx = { getType: () => 'ws' } as unknown as ExecutionContext;
    const handler = makeHandler('ws-data');
    const res = await firstValueFrom(interceptor.intercept(wsCtx, handler));
    expect(res).toBe('ws-data');
    const entries = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    expect(entries.length).toBe(0);
  });

  it('never includes JWT tokens in log output', async () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc_DEF-123';
    // Simulate a URL that accidentally includes a token query param
    const ctx = makeContext({ url: `/api/v1/auth/verify?token=${jwt}` });
    await firstValueFrom(interceptor.intercept(ctx, makeHandler({})));
    const raw = lines.join('');
    expect(raw).not.toContain(jwt);
  });
});
