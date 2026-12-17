'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import { env } from '@/env';
import type {
  ClientToServerEvents,
  Player,
  PlayerJoinedPayload,
  RoomData,
  RoomState,
  ServerToClientEvents,
  QuestionCard,
  RoundCompletedPayload,
} from '@/types/realtime';

export type { Player, RoomData, RoomState, QuestionCard } from '@/types/realtime';

export type LobbyConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'disconnected';

export interface UseMultiplayerRoomProps {
  roomId: string;
  playerName: string;
  playerId?: string;
  /** Auth token sent in the Socket.IO handshake (LF-093). */
  token?: string | null;
}

type RoomSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const WS_URL = env.NEXT_PUBLIC_WS_URL;

export function useMultiplayerRoom({
  roomId,
  playerName,
  playerId,
  token,
}: UseMultiplayerRoomProps) {
  const [roomData, setRoomData] = useState<RoomState | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] =
    useState<LobbyConnectionStatus>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [roundCompleted, setRoundCompleted] = useState<RoundCompletedPayload | null>(null);
  const socketRef = useRef<RoomSocket | null>(null);
  const hasConnectedRef = useRef(false);
  const activeRoomIdRef = useRef<string>(roomId);
  // Tracks whether the current card identity + deadline have been hydrated from
  // the server. Answers stay disabled until this is true so a returning player
  // cannot answer a stale card after a reconnect (D020).
  const [cardHydrated, setCardHydrated] = useState(false);
  const cardHydratedRef = useRef(false);

  const effectivePlayerId = playerId || playerName;

  useEffect(() => {
    if (!roomId) return;

    // Scope all socket callbacks to the room this effect is bound to so that
    // delayed responses from a previous room cannot mutate the new lobby (D018).
    activeRoomIdRef.current = roomId;
    const isActiveRoom = () => activeRoomIdRef.current === roomId;

    hasConnectedRef.current = false;
    cardHydratedRef.current = false;
    setCardHydrated(false);
    setRoomData(null);
    setRoundCompleted(null);
    setConnectionStatus('connecting');

    const socket: RoomSocket = io(WS_URL, {
      auth: token ? { token } : undefined,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });
    socketRef.current = socket;

    const update = (fn: (prev: RoomState) => RoomState) => {
      if (!isActiveRoom()) return;
      setRoomData((prev) => (prev ? fn(prev) : prev));
    };

    const markCardHydrated = () => {
      if (!isActiveRoom()) return;
      cardHydratedRef.current = true;
      setCardHydrated(true);
    };

    socket.on('connect', () => {
      if (!isActiveRoom()) return;
      const isReconnect = hasConnectedRef.current;
      hasConnectedRef.current = true;
      setIsConnected(true);
      setConnectionStatus('connected');
      setError(null);
      // Re-join on every (re)connect so the server restores room membership.
      socket.emit('room:join', {
        roomId,
        playerId: effectivePlayerId,
        username: playerName,
      });
      socket.emit('join_room', { roomId, playerName });
      // On reconnect, request a fresh roster so stale/simulated membership is
      // reconciled with the server's authoritative state (D017).
      if (isReconnect) {
        // Answers must wait until the live card identity + deadline are restored.
        cardHydratedRef.current = false;
        setCardHydrated(false);
        socket.emit('room:get_state', { roomId });
      }
    });

    socket.on('disconnect', () => {
      if (!isActiveRoom()) return;
      setIsConnected(false);
      // Drop answer eligibility while offline; it is re-established once the
      // current card is hydrated after reconnect.
      cardHydratedRef.current = false;
      setCardHydrated(false);
    });
    socket.on('connect_error', () => {
      if (!isActiveRoom()) return;
      setIsConnected(false);
      setConnectionStatus('disconnected');
    });
    socket.on('connect_error', () => {
      setIsConnected(false);
      setConnectionStatus('disconnected');
      setError('Failed to connect to the game server');
    });

    // Spec server events
    socket.on('room:state', (state) => {
      if (!isActiveRoom()) return;
      setRoomData(state);
      // The authoritative room state carries the live card identity and
      // deadline; only now may the player answer (D020).
      if (state.currentCard) {
        markCardHydrated();
      }
    });
    socket.on('player:joined', (payload: PlayerJoinedPayload) => {
      if (!isActiveRoom()) return;
      const pId = payload.playerId || payload.id || '';
      const uName = payload.username || payload.name || pId;
      const newPlayer: Player = {
        playerId: pId,
        username: uName,
        id: pId,
        name: uName,
        score: payload.score ?? 0,
        isReady: false,
        joinedAt: payload.timestamp || new Date().toISOString(),
      };
      update((prev) => ({
        ...prev,
        players: [
          ...prev.players.filter((p) => (p.playerId || p.id) !== pId),
          newPlayer,
        ],
      }));
    });

    socket.on('player:left', (payload) => {
      if (!isActiveRoom()) return;
      const pId = payload.playerId;
      update((prev) => ({
        ...prev,
        players: prev.players.filter((p) => (p.playerId || p.id) !== pId),
      }));
    });

    socket.on('player:ready', ({ playerId: readyPlayerId }) => {
      if (!isActiveRoom()) return;
      update((prev) => {
        // Coalesce repeated readiness notifications by stable member identity so
        // delivering the same ready event twice only counts once (D019).
        let changed = false;
        const players = prev.players.map((p) => {
          if ((p.playerId || p.id) !== readyPlayerId || p.isReady) return p;
          changed = true;
          return { ...p, isReady: true };
        });
        return changed ? { ...prev, players } : prev;
      });
    });

    socket.on('card:next', ({ question }) => {
      if (!isActiveRoom()) return;
      update((prev) => ({
        ...prev,
        currentCard: question,
        currentLyric: { text: question.lyrics },
        songOptions: question.options.map((opt) => ({
          title: opt,
          artist: '',
        })),
      }));
      // A freshly delivered card is the current card; hydrate identity + deadline
      // before enabling answers (D020).
      markCardHydrated();
    });

    socket.on('timer:tick', ({ remainingMs }) => {
      if (!isActiveRoom()) return;
      const seconds = Math.max(0, Math.floor(remainingMs / 1000));
      const mins = Math.floor(seconds / 60);
      const secs = seconds % 60;
      const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      update((prev) => ({ ...prev, timeLeft: formatted }));
    });

    socket.on('score:update', ({ playerId: sPlayerId, score, totalScore }) => {
      if (!isActiveRoom()) return;
      const resolvedScore = score ?? totalScore ?? 0;
      update((prev) => ({
        ...prev,
        players: prev.players.map((p) =>
          (p.playerId || p.id) === sPlayerId
            ? { ...p, score: resolvedScore }
            : p,
        ),
        scores: totalScore ?? resolvedScore,
      }));
    });

    socket.on('round:completed', (payload) => {
      if (!isActiveRoom()) return;
      setRoundCompleted(payload);
      update((prev) => ({ ...prev, status: 'completed' }));
    });

    socket.on('error', (err) => {
      if (!isActiveRoom()) return;
      setError(typeof err === 'string' ? err : err.message);
    });

    // Legacy listeners for backwards compatibility
    socket.on('room_data', (payload) => {
      if (!isActiveRoom()) return;
      setRoomData(payload);
      if (payload.currentCard) {
        markCardHydrated();
      }
    });
    socket.on('player_joined', (payload) => {
      if (!isActiveRoom()) return;
      const pId = payload.id || payload.playerId || '';
      const uName = payload.name || payload.username || pId;
      const newPlayer: Player = {
        playerId: pId,
        username: uName,
        id: pId,
        name: uName,
        score: payload.score ?? 0,
        isReady: false,
        joinedAt: new Date().toISOString(),
      };
      update((prev) => ({
        ...prev,
        players: [
          ...prev.players.filter((p) => (p.playerId || p.id) !== pId),
          newPlayer,
        ],
      }));
    });
    socket.on('player_left', ({ playerId: lPlayerId }) => {
      if (!isActiveRoom()) return;
      update((prev) => ({
        ...prev,
        players: prev.players.filter((p) => (p.playerId || p.id) !== lPlayerId),
      }));
    });
    socket.on('score_update', ({ playerId: scPlayerId, score, totalScore }) => {
      if (!isActiveRoom()) return;
      update((prev) => ({
        ...prev,
        players: prev.players.map((p) =>
          (p.playerId || p.id) === scPlayerId ? { ...p, score } : p,
        ),
        scores: totalScore,
      }));
    });
    socket.on('time_update', ({ timeLeft }) => {
      if (!isActiveRoom()) return;
      update((prev) => ({ ...prev, timeLeft }));
    });
    socket.on('new_lyric', ({ lyric, songOptions }) => {
      if (!isActiveRoom()) return;
      update((prev) => ({ ...prev, currentLyric: lyric, songOptions }));
    });
    socket.on('room_error', ({ message }) => {
      if (!isActiveRoom()) return;
      setError(message);
    });

    

/* … truncated 367 chars — edit only what you need near the top … */
    socket.on('time_update', ({ timeLeft }) =>
      update((prev) => ({ ...prev, timeLeft })),
    );
    socket.on('new_lyric', ({ lyric, songOptions }) =>
      update((prev) => ({ ...prev, currentLyric: lyric, songOptions })),
    );
    socket.on('room_error', ({ message }) => setError(message));

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [roomId, playerName, effectivePlayerId, token]);

  const ready = useCallback(() => {
    socketRef.current?.emit('room:ready', { roomId });
  }, [roomId]);

  const submitAnswer = useCallback(
    (answer: string, roundIndex?: number) => {
      socketRef.current?.emit('answer:submitted', {
        roomId,
        answer,
        roundIndex,
      });
    },
    [roomId],
  );

  const selectSong = useCallback(
    (songIndex: number) => {
      socketRef.current?.emit('answer:submitted', {
        roomId,
        answer: String(songIndex),
      });
      socketRef.current?.emit('select_song', { roomId, songIndex });
    },
    [roomId],
  );

  const leaveRoom = useCallback(() => {
    const socket = socketRef.current;
    if (!socket) return;
    socket.emit('room:leave', { roomId });
    socket.emit('leave_room', { roomId });
    socket.disconnect();
    socketRef.current = null;
    setIsConnected(false);
    setConnectionStatus('disconnected');
  }, [roomId]);

  return {
    roomData,
    roomState: roomData,
    isConnected,
    connectionStatus,
    error,
    roundCompleted,
    ready,
    submitAnswer,
    selectSong,
    leaveRoom,
  };
}
