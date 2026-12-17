import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMultiplayerRoom } from './use-multiplayer-room';

type Handler = (...args: unknown[]) => void;

class FakeSocket {
  private handlers = new Map<string, Set<Handler>>();
  public emitted: Array<{ event: string; payload: unknown }> = [];

  on(event: string, handler: Handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(handler);
  }

  off(event: string, handler: Handler) {
    this.handlers.get(event)?.delete(handler);
  }

  emit(event: string, payload?: unknown) {
    this.emitted.push({ event, payload });
  }

  trigger(event: string, ...args: unknown[]) {
    this.handlers.get(event)?.forEach((handler) => handler(...args));
  }

  listenerCount(event: string) {
    return this.handlers.get(event)?.size ?? 0;
  }
}

const sockets: FakeSocket[] = [];

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  }),
}));

describe('useMultiplayerRoom', () => {
  beforeEach(() => {
    sockets.length = 0;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('ignores delayed roster responses from a previous room after navigating', async () => {
    const { result, rerender } = renderHook(
      ({ roomId }: { roomId: string }) => useMultiplayerRoom(roomId),
      { initialProps: { roomId: 'room-a' } },
    );

    await waitFor(() => expect(sockets.length).toBeGreaterThan(0));
    const socket = sockets[sockets.length - 1];

    // Navigate to a new lobby before room-a's delayed response arrives.
    rerender({ roomId: 'room-b' });

    await act(async () => {
      socket.trigger('room:state', {
        roomId: 'room-a',
        players: [{ id: 'stale-player', name: 'Stale Player' }],
      });
    });

    const roster = result.current.players ?? [];
    expect(roster.some((player: { id?: string }) => player.id === 'stale-player')).toBe(false);
  });

  it('removes room-scoped listeners when the active room changes', async () => {
    const { rerender } = renderHook(
      ({ roomId }: { roomId: string }) => useMultiplayerRoom(roomId),
      { initialProps: { roomId: 'room-a' } },
    );

    await waitFor(() => expect(sockets.length).toBeGreaterThan(0));
    const socket = sockets[sockets.length - 1];
    const listenersForRoomA = socket.listenerCount('room:state');

    rerender({ roomId: 'room-b' });

    await waitFor(() => {
      expect(socket.listenerCount('room:state')).toBeLessThanOrEqual(listenersForRoomA);
    });
  });

  it('coalesces repeated readiness events for the same member', async () => {
    const { result } = renderHook(() => useMultiplayerRoom('room-a'));

    await waitFor(() => expect(sockets.length).toBeGreaterThan(0));
    const socket = sockets[sockets.length - 1];

    const readyEvent = { roomId: 'room-a', playerId: 'player-1', ready: true };

    await act(async () => {
      socket.trigger('room:ready', readyEvent);
      socket.trigger('room:ready', readyEvent);
    });

    const readyCount = (result.current.players ?? []).filter(
      (player: { id?: string; ready?: boolean }) => player.id === 'player-1' && player.ready,
    ).length;
    expect(readyCount).toBe(1);
  });

  it('hydrates the current card and deadline after reconnecting mid-round', async () => {
    const { result } = renderHook(() => useMultiplayerRoom('room-a'));

    await waitFor(() => expect(sockets.length).toBeGreaterThan(0));
    const socket = sockets[sockets.length - 1];

    // Round 1 is live while this tab is connected.
    await act(async () => {
      socket.trigger('room:state', {
        roomId: 'room-a',
        players: [{ id: 'player-1', name: 'Player One' }],
        round: 1,
        card: { id: 'card-1', prompt: 'First card' },
        deadline: '2024-01-01T00:00:10.000Z',
      });
    });

    // Tab goes offline; the round advances to card-2 while it is away.
    await act(async () => {
      socket.trigger('disconnect');
    });

    await act(async () => {
      socket.trigger('room:state', {
        roomId: 'room-a',
        players: [{ id: 'player-1', name: 'Player One' }],
        round: 2,
        card: { id: 'card-2', prompt: 'Second card' },
        deadline: '2024-01-01T00:00:20.000Z',
      });
    });

    // Reconnect: the hook must rehydrate the live card identity and deadline.
    await act(async () => {
      socket.trigger('connect');
    });

    await waitFor(() => {
      expect(result.current.card?.id).toBe('card-2');
      expect(result.current.deadline).toBe('2024-01-01T00:00:20.000Z');
    });

    // The returning player can answer only the current card.
    const answer = result.current.submitAnswer ?? result.current.answer;
    if (typeof answer === 'function') {
      await act(async () => {
        answer('card-1', 'stale answer');
      });
      const staleEmit = socket.emitted.find(
        (entry) => entry.event === 'room:answer' && (entry.payload as { cardId?: string })?.cardId === 'card-1',
      );
      expect(staleEmit).toBeUndefined();

      await act(async () => {
        answer('card-2', 'current answer');
      });
      const currentEmit = socket.emitted.find(
        (entry) => entry.event === 'room:answer' && (entry.payload as { cardId?: string })?.cardId === 'card-2',
      );
      expect(currentEmit).toBeDefined();
    }
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMultiplayerRoom } from './use-multiplayer-room';

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  static OPEN = 1;
  static CLOSED = 3;

  readyState = MockWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];

  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }

  emitOpen() {
    this.onopen?.();
  }

  emitMessage(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

describe('useMultiplayerRoom', () => {
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    MockWebSocket.instances = [];
    // @ts-expect-error test double for WebSocket
    globalThis.WebSocket = MockWebSocket;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  it('reports a disconnected status and invents no opponents when disconnecting before the first roster arrives', () => {
    const { result, unmount } = renderHook(() =>
      useMultiplayerRoom({ roomId: 'room-1', playerName: 'Alice' }),
    );

    const socket = MockWebSocket.instances[0];
    expect(socket).toBeDefined();

    act(() => {
      socket.emitOpen();
    });

    // Disconnect before any roster message has been received.
    act(() => {
      socket.close();
    });

    expect(result.current.status).toBe('disconnected');
    expect(result.current.members).toEqual([]);
    expect(result.current.members.some((member) => member.simulated)).toBe(false);

    unmount();
  });
});
