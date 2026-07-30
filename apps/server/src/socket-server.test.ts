import { createServer, type Server as HttpServer } from "node:http";
import type {
  Ack,
  ClientToServerEvents,
  ServerToClientEvents,
  SessionData,
} from "@mafia/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { io as createClient, type Socket as ClientSocket } from "socket.io-client";
import type { Server as SocketServer } from "socket.io";
import { RoomStore } from "./room-store.js";
import { createSocketServer } from "./socket-server.js";

type TestClient = ClientSocket<ServerToClientEvents, ClientToServerEvents>;

describe("Socket.IO room flow", () => {
  let httpServer: HttpServer;
  let io: SocketServer;
  let url: string;
  const clients: TestClient[] = [];

  beforeEach(async () => {
    httpServer = createServer();
    io = createSocketServer(httpServer, new RoomStore(), ["http://localhost"]);
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const address = httpServer.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    url = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    for (const client of clients) client.disconnect();
    clients.length = 0;
    await new Promise<void>((resolve) => io.close(() => resolve()));
  });

  async function connect(): Promise<TestClient> {
    const client: TestClient = createClient(url, {
      transports: ["websocket"],
      extraHeaders: { Origin: "http://localhost" },
    });
    clients.push(client);
    await new Promise<void>((resolve, reject) => {
      client.once("connect", resolve);
      client.once("connect_error", reject);
    });
    return client;
  }

  it("creates a room, joins and restores the same player session", async () => {
    const host = await connect();
    const created = await new Promise<Ack<SessionData>>((resolve) => {
      host.emit(
        "room:create",
        { actionId: crypto.randomUUID(), hostName: "Ведущий" },
        resolve,
      );
    });
    if (!created.ok) throw new Error(created.error.message);

    const hostSnapshot = new Promise<string>((resolve) => {
      host.once("room:snapshot", (snapshot) => {
        resolve(JSON.stringify(snapshot));
      });
    });
    const player = await connect();
    const joined = await new Promise<Ack<SessionData>>((resolve) => {
      player.emit(
        "room:join",
        {
          actionId: crypto.randomUUID(),
          roomCode: created.data.roomCode,
          name: "Анна",
        },
        resolve,
      );
    });
    if (!joined.ok) throw new Error(joined.error.message);

    expect(await hostSnapshot).not.toContain('"role"');
    expect(joined.data.snapshot.players).toHaveLength(2);
    const originalPlayerId = joined.data.snapshot.viewer.playerId;

    player.disconnect();
    const replacement = await connect();
    const reconnected = await new Promise<Ack<SessionData>>((resolve) => {
      replacement.emit(
        "room:reconnect",
        {
          actionId: crypto.randomUUID(),
          roomCode: joined.data.roomCode,
          token: joined.data.token,
        },
        resolve,
      );
    });
    if (!reconnected.ok) throw new Error(reconnected.error.message);

    expect(reconnected.data.snapshot.players).toHaveLength(2);
    expect(reconnected.data.snapshot.viewer).toMatchObject({
      playerId: originalPlayerId,
    });
  });

  it("rejects a player trying to deal roles", async () => {
    const host = await connect();
    const created = await new Promise<Ack<SessionData>>((resolve) => {
      host.emit(
        "room:create",
        { actionId: crypto.randomUUID(), hostName: "Ведущий" },
        resolve,
      );
    });
    if (!created.ok) throw new Error(created.error.message);

    const player = await connect();
    const joined = await new Promise<Ack<SessionData>>((resolve) => {
      player.emit(
        "room:join",
        {
          actionId: crypto.randomUUID(),
          roomCode: created.data.roomCode,
          name: "Борис",
        },
        resolve,
      );
    });
    if (!joined.ok) throw new Error(joined.error.message);

    const result = await new Promise<Ack>((resolve) => {
      player.emit(
        "game:deal",
        {
          actionId: crypto.randomUUID(),
          roomCode: created.data.roomCode,
          token: joined.data.token,
        },
        resolve,
      );
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: "UNAUTHORIZED",
        message: "Команда доступна только хосту",
      },
    });
  });
});
