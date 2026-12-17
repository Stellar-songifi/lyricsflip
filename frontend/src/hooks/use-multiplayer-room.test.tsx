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

    const socket = sockets[sockets.length - 1];
    expect(socket).toBeDefined();

    // Navigate to a new lobby before the delayed response for room-a arrives.
    rerender({ roomId: 'room-b' });

    await waitFor(() => {
      expect(result.current.roomId).toBe('room-b');
    });

    // Simulate a delayed roster update that belongs to the old room.
    act(() => {
      socket.trigger('room:roster', {
        roomId: 'room-a',
        players: [{ id: 'old-player', name: 'Old Player' }],
      });
    });

    expect(result.current.players).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'old-player' })]),
    );
  });

  it('coalesces repeated readiness events for the same member', async () => {
    const { result } = renderHook(() => useMultiplayerRoom('room-a'));

    const socket = sockets[sockets.length - 1];
    expect(socket).toBeDefined();

    const readyEvent = { roomId: 'room-a', playerId: 'player-1' };

    act(() => {
      socket.trigger('room:ready', readyEvent);
    });

    const readyCountAfterFirst = result.current.readyCount;

    act(() => {
      socket.trigger('room:ready', readyEvent);
    });

    expect(result.current.readyCount).toBe(readyCountAfterFirst);
  });
});
