"use client";

import { useEffect, useState } from "react";
import { useMultiplayerRoom } from "@/hooks/use-multiplayer-room";

type LobbyProps = {
  roomId: string;
  playerName: string;
};

export default function Lobby({ roomId, playerName }: LobbyProps) {
  const { members, status, error, connect, disconnect } = useMultiplayerRoom({
    roomId,
    playerName,
  });
  const [hasRoster, setHasRoster] = useState(false);

  useEffect(() => {
    if (members.length > 0) {
      setHasRoster(true);
    }
  }, [members.length]);

  const isDisconnected = status === "disconnected" || status === "error";
  const showEmptyRoster = isDisconnected && !hasRoster;

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Lobby</h1>
        <span
          className={
            isDisconnected
              ? "rounded-full bg-red-100 px-3 py-1 text-sm text-red-700"
              : "rounded-full bg-green-100 px-3 py-1 text-sm text-green-700"
          }
          role="status"
          aria-live="polite"
        >
          {isDisconnected ? "Disconnected" : "Connected"}
        </span>
      </header>

      {error ? (
        <p className="rounded-md bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}

      {showEmptyRoster ? (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
          Connection lost before the player roster arrived. No opponents are shown.
        </p>
      ) : null}

      <ul className="flex flex-col gap-2" aria-label="Players">
        {members.map((member) => (
          <li
            key={member.id}
            className="flex items-center justify-between rounded-md border px-3 py-2"
          >
            <span>{member.name}</span>
            <span className="text-sm text-muted-foreground">{member.status}</span>
          </li>
        ))}
      </ul>

      {members.length === 0 && !showEmptyRoster ? (
        <p className="text-sm text-muted-foreground">Waiting for players…</p>
      ) : null}

      <div className="flex gap-2">
        {isDisconnected ? (
          <button
            type="button"
            className="rounded-md bg-primary px-4 py-2 text-primary-foreground"
            onClick={() => connect()}
          >
            Reconnect
          </button>
        ) : (
          <button
            type="button"
            className="rounded-md border px-4 py-2"
            onClick={() => disconnect()}
          >
            Leave lobby
          </button>
        )}
      </div>
    </section>
  );
}
