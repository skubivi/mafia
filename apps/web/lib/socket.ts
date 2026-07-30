"use client";

import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from "@mafia/contracts";
import { io, type Socket } from "socket.io-client";

let socket: Socket<ServerToClientEvents, ClientToServerEvents> | undefined;

export function getSocket(): Socket<ServerToClientEvents, ClientToServerEvents> {
  if (!socket) {
    socket = io(
      process.env.NEXT_PUBLIC_SOCKET_URL ?? "http://localhost:3001",
      {
        autoConnect: false,
        reconnection: true,
        reconnectionDelayMax: 5_000,
      },
    );
  }
  return socket;
}

export function connectSocket(): Promise<
  Socket<ServerToClientEvents, ClientToServerEvents>
> {
  const client = getSocket();
  if (client.connected) return Promise.resolve(client);

  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("Сервер не отвечает"));
    }, 8_000);
    const cleanup = () => {
      window.clearTimeout(timeout);
      client.off("connect", onConnect);
      client.off("connect_error", onError);
    };
    const onConnect = () => {
      cleanup();
      resolve(client);
    };
    const onError = () => {
      cleanup();
      reject(new Error("Не удалось подключиться к игровому серверу"));
    };

    client.once("connect", onConnect);
    client.once("connect_error", onError);
    client.connect();
  });
}
