"use client";

import type {
  Ack,
  CommandError,
  RoomSnapshot,
  SessionData,
} from "@mafia/contracts";
import { useCallback, useEffect, useState } from "react";
import { createActionId } from "../lib/action-id";
import { getSocket } from "../lib/socket";
import { clearSession, loadSession, saveSession } from "../lib/session";

type Kind = "host" | "player";
type Status = "connecting" | "connected" | "disconnected" | "missing";

export function useRoom(roomCode: string, kind: Kind) {
  const code = roomCode.toUpperCase();
  const [snapshot, setSnapshot] = useState<RoomSnapshot>();
  const [token, setToken] = useState<string>();
  const [status, setStatus] = useState<Status>("connecting");
  const [error, setError] = useState<CommandError>();

  const reconnect = useCallback(() => {
    const stored = loadSession(code, kind);
    if (!stored) {
      setStatus("missing");
      return;
    }
    setToken(stored.token);
    const socket = getSocket();
    if (!socket.connected) socket.connect();
    socket.emit(
      "room:reconnect",
      {
        actionId: createActionId(),
        roomCode: code,
        token: stored.token,
      },
      (result: Ack<SessionData>) => {
        if (!result.ok) {
          setError(result.error);
          if (
            result.error.code === "ROOM_NOT_FOUND" ||
            result.error.code === "UNAUTHORIZED"
          ) {
            clearSession(code, kind);
            setStatus("missing");
          } else {
            setStatus("disconnected");
          }
          return;
        }
        setSnapshot(result.data.snapshot);
        saveSession({ roomCode: code, token: stored.token, kind });
        setStatus("connected");
        setError(undefined);
      },
    );
  }, [code, kind]);

  useEffect(() => {
    const socket = getSocket();
    const onSnapshot = (next: RoomSnapshot) => {
      if (next.roomCode !== code) return;
      setSnapshot((current) =>
        current && current.revision > next.revision ? current : next,
      );
      setStatus("connected");
    };
    const onDisconnect = () => setStatus("disconnected");
    const onConnect = () => reconnect();

    socket.on("room:snapshot", onSnapshot);
    socket.on("disconnect", onDisconnect);
    socket.on("connect", onConnect);
    if (socket.connected) reconnect();
    else socket.connect();

    return () => {
      socket.off("room:snapshot", onSnapshot);
      socket.off("disconnect", onDisconnect);
      socket.off("connect", onConnect);
    };
  }, [code, reconnect]);

  const adoptSession = useCallback(
    (data: SessionData) => {
      saveSession({ roomCode: data.roomCode, token: data.token, kind });
      setToken(data.token);
      setSnapshot(data.snapshot);
      setStatus("connected");
      setError(undefined);
    },
    [kind],
  );

  return {
    snapshot,
    token,
    status,
    error,
    reconnect,
    adoptSession,
  };
}
