import type { Server as HttpServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import {
  adminTestActionSchema,
  adminTestFillSchema,
  audioCommandSchema,
  audioFailedSchema,
  configureGameSchema,
  createRoomSchema,
  excludePlayerSchema,
  gameActionSchema,
  hostCommandSchema,
  joinRoomSchema,
  leaveRoomSchema,
  reconnectSchema,
  selectVoicePackSchema,
  type Ack,
  type ClientToServerEvents,
  type InterServerEvents,
  type ServerToClientEvents,
  type SessionData,
  type SocketData,
} from "@mafia/contracts";
import { Server, type Socket } from "socket.io";
import type { ZodType } from "zod";
import { AppError, toCommandError } from "./errors.js";
import { log } from "./logger.js";
import { RoomStore, type Identity, type RoomState } from "./room-store.js";
import type { AudioStorage } from "./audio-storage.js";

type MafiaServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;
type MafiaSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

const RATE_WINDOW_MS = 10_000;
const RATE_LIMIT = 60;

export function createSocketServer(
  httpServer: HttpServer,
  store: RoomStore,
  allowedOrigins: string[],
  audioStorage?: AudioStorage,
  adminToken = "",
): MafiaServer {
  const io: MafiaServer = new Server(httpServer, {
    cors: { origin: allowedOrigins, methods: ["GET", "POST"] },
    transports: ["websocket", "polling"],
  });
  store.setNotifier((room) => broadcastRoom(io, store, room));
  io.on("connection", (socket) => bindSocket(io, socket, store, audioStorage, adminToken));
  return io;
}

function bindSocket(
  io: MafiaServer,
  socket: MafiaSocket,
  store: RoomStore,
  audioStorage?: AudioStorage,
  adminToken = "",
): void {
  let rate = { startedAt: Date.now(), count: 0 };
  const checkRate = () => {
    const now = Date.now();
    if (now - rate.startedAt > RATE_WINDOW_MS) {
      rate = { startedAt: now, count: 0 };
    }
    rate.count += 1;
    if (rate.count > RATE_LIMIT) {
      throw new AppError("RATE_LIMITED", "Слишком много команд. Попробуйте позже");
    }
  };
  const run = <T>(
    schema: ZodType<T>,
    input: unknown,
    ack: (result: Ack) => void,
    operation: (parsed: T) => RoomState | void,
  ) => {
    try {
      checkRate();
      const parsed = schema.parse(input);
      const room = operation(parsed);
      if (room) broadcastRoom(io, store, room);
      ack({ ok: true });
    } catch (error) {
      ack({ ok: false, error: inputError(error) });
    }
  };

  socket.on("room:create", (input, ack) => {
    try {
      checkRate();
      const parsed = createRoomSchema.parse(input);
      if (parsed.account && !audioStorage?.verifyAccount(
        parsed.account.playerId, parsed.account.accountToken, parsed.account.addressId,
      )) throw new AppError("UNAUTHORIZED", "Сохранённое обращение не найдено. Запишите его заново");
      const identity = store.create(
        parsed.hostName, socket.id, parsed.actionId,
        parsed.account ? { playerId: parsed.account.playerId, addressId: parsed.account.addressId } : undefined,
      );
      attachSocket(socket, identity);
      log("info", "room.created", {
        roomCode: identity.room.code,
        hostPlayerId: identity.player.id,
      });
      ack({ ok: true, data: sessionData(store, identity) });
    } catch (error) {
      ack({ ok: false, error: inputError(error) });
    }
  });

  socket.on("room:join", (input, ack) => {
    try {
      checkRate();
      const parsed = joinRoomSchema.parse(input);
      if (parsed.account && !audioStorage?.verifyAccount(
        parsed.account.playerId, parsed.account.accountToken, parsed.account.addressId,
      )) throw new AppError("UNAUTHORIZED", "Сохранённое обращение не найдено. Запишите его заново");
      const identity = store.join(
        parsed.roomCode,
        parsed.name,
        socket.id,
        parsed.actionId,
        parsed.account ? { playerId: parsed.account.playerId, addressId: parsed.account.addressId } : undefined,
      );
      attachSocket(socket, identity);
      broadcastRoom(io, store, identity.room);
      const player = store
        .snapshot(identity.room, identity)
        .players.find((item) => item.id === identity.player.id)!;
      io.to(identity.room.code).emit("player:joined", {
        roomCode: identity.room.code,
        player,
      });
      log("info", "player.joined", {
        roomCode: identity.room.code,
        playerId: identity.player.id,
      });
      ack({ ok: true, data: sessionData(store, identity) });
    } catch (error) {
      ack({ ok: false, error: inputError(error) });
    }
  });

  socket.on("room:reconnect", (input, ack) => {
    try {
      checkRate();
      const parsed = reconnectSchema.parse(input);
      const identity = store.reconnect(
        parsed.roomCode,
        parsed.token,
        socket.id,
        parsed.actionId,
      );
      attachSocket(socket, identity);
      broadcastRoom(io, store, identity.room);
      const player = store
        .snapshot(identity.room, identity)
        .players.find((item) => item.id === identity.player.id)!;
      io.to(identity.room.code).emit("player:connection_changed", {
        roomCode: identity.room.code,
        player,
      });
      ack({ ok: true, data: sessionData(store, identity) });
    } catch (error) {
      ack({ ok: false, error: inputError(error) });
    }
  });

  socket.on("room:leave", (input, ack) => {
    run(leaveRoomSchema, input, ack, (parsed) => {
      const identity = store.leave(
        parsed.roomCode,
        parsed.token,
        parsed.actionId,
      );
      socket.leave(parsed.roomCode);
      socket.data = {};
      return identity.room;
    });
  });

  socket.on("game:configure", (input, ack) => {
    run(configureGameSchema, input, ack, (parsed) =>
      store.configure(
        parsed.roomCode,
        parsed.token,
        parsed.actionId,
        parsed.config,
      ),
    );
  });
  socket.on("game:select_voice_pack", (input, ack) => {
    run(selectVoicePackSchema, input, ack, (parsed) => {
      if (!audioStorage?.hasPublishedPack(parsed.voicePackId)) {
        throw new AppError("INVALID_INPUT", "Голосовой пак не найден");
      }
      return store.selectVoicePack(
        parsed.roomCode, parsed.token, parsed.actionId, parsed.voicePackId,
      );
    });
  });
  const requireAdmin = (supplied: string) => {
    if (
      !adminToken ||
      supplied.length !== adminToken.length ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(adminToken))
    ) {
      throw new AppError("UNAUTHORIZED", "Неверный ключ администратора");
    }
  };
  socket.on("admin:test_fill", (input, ack) => {
    run(adminTestFillSchema, input, ack, (parsed) => {
      requireAdmin(parsed.adminToken);
      return store.fillTestPlayers(
        parsed.roomCode, parsed.token, parsed.actionId, parsed.playerCount,
      );
    });
  });
  socket.on("admin:test_action", (input, ack) => {
    run(adminTestActionSchema, input, ack, (parsed) => {
      requireAdmin(parsed.adminToken);
      return store.acceptTestAction(
        parsed.roomCode,
        parsed.token,
        parsed.playerId,
        parsed.actionId,
        parsed.action,
      );
    });
  });
  socket.on("game:deal", (input, ack) => {
    run(hostCommandSchema, input, ack, (parsed) => {
      const identity = store.authenticate(parsed.roomCode, parsed.token);
      if (identity.room.hostPlayerId !== identity.player.id) {
        throw new AppError("UNAUTHORIZED", "Команда доступна только хосту");
      }
      if (
        !identity.room.voicePackId ||
        !audioStorage?.hasPublishedPack(identity.room.voicePackId)
      ) {
        throw new AppError(
          "INVALID_STATE",
          "Выбранный голосовой пак недоступен",
        );
      }
      return store.deal(parsed.roomCode, parsed.token, parsed.actionId);
    });
  });
  socket.on("game:begin", (input, ack) => {
    run(hostCommandSchema, input, ack, (parsed) =>
      store.begin(parsed.roomCode, parsed.token, parsed.actionId),
    );
  });
  socket.on("game:pause", (input, ack) => {
    run(hostCommandSchema, input, ack, (parsed) =>
      store.pause(parsed.roomCode, parsed.token, parsed.actionId),
    );
  });
  socket.on("game:resume", (input, ack) => {
    run(hostCommandSchema, input, ack, (parsed) =>
      store.resume(parsed.roomCode, parsed.token, parsed.actionId),
    );
  });
  socket.on("game:reset", (input, ack) => {
    run(hostCommandSchema, input, ack, (parsed) =>
      store.reset(parsed.roomCode, parsed.token, parsed.actionId),
    );
  });
  socket.on("game:exclude", (input, ack) => {
    run(excludePlayerSchema, input, ack, (parsed) =>
      store.exclude(
        parsed.roomCode,
        parsed.token,
        parsed.actionId,
        parsed.playerId,
      ),
    );
  });
  socket.on("game:stop", (input, ack) => {
    run(hostCommandSchema, input, ack, (parsed) =>
      store.stop(parsed.roomCode, parsed.token, parsed.actionId),
    );
  });
  socket.on("game:action", (input, ack) => {
    run(gameActionSchema, input, ack, (parsed) => {
      const result = store.acceptAction(parsed);
      socket.emit("game:action_accepted", { actionId: parsed.actionId });
      return result.room;
    });
  });
  socket.on("audio:started", (input, ack) => {
    run(audioCommandSchema, input, ack, (parsed) =>
      store.audioStarted(
        parsed.roomCode,
        parsed.token,
        parsed.cueId,
        parsed.actionId,
      ),
    );
  });
  socket.on("audio:completed", (input, ack) => {
    run(audioCommandSchema, input, ack, (parsed) =>
      store.audioCompleted(
        parsed.roomCode,
        parsed.token,
        parsed.cueId,
        parsed.actionId,
      ),
    );
  });
  socket.on("audio:failed", (input, ack) => {
    run(audioFailedSchema, input, ack, (parsed) => {
      log("warn", "audio.failed", {
        roomCode: parsed.roomCode,
        cueId: parsed.cueId,
      });
      return store.audioFailed(
        parsed.roomCode,
        parsed.token,
        parsed.cueId,
        parsed.actionId,
      );
    });
  });

  socket.on("disconnect", () => {
    const identity = store.disconnect(socket.id);
    if (!identity) return;
    broadcastRoom(io, store, identity.room);
    const player = store
      .snapshot(identity.room, identity)
      .players.find((item) => item.id === identity.player.id)!;
    io.to(identity.room.code).emit("player:connection_changed", {
      roomCode: identity.room.code,
      player,
    });
    log("info", "player.disconnected", {
      roomCode: identity.room.code,
      playerId: identity.player.id,
    });
  });
}

function sessionData(store: RoomStore, identity: Identity): SessionData {
  return {
    roomCode: identity.room.code,
    token: identity.player.token,
    snapshot: store.snapshot(identity.room, identity),
  };
}

function attachSocket(socket: MafiaSocket, identity: Identity): void {
  socket.join(identity.room.code);
  socket.data.roomCode = identity.room.code;
  socket.data.token = identity.player.token;
}

function broadcastRoom(
  io: MafiaServer,
  store: RoomStore,
  room: RoomState,
): void {
  for (const identity of store.identities(room)) {
    const socketId = store.socketId(identity);
    if (socketId) {
      io.to(socketId).emit("room:snapshot", store.snapshot(room, identity));
    }
  }
  io.to(room.code).emit("game:stage_changed", {
    roomCode: room.code,
    stage: store.snapshot(
      room,
      store.identities(room)[0]!,
    ).stage,
    revision: room.revision,
  });
  const audioRequest = store.takeAudioRequest(room);
  const hostSocketId = room.players.get(room.hostPlayerId)?.socketId;
  if (audioRequest && hostSocketId) {
    const base = room.voicePackId
      ? `/api/voice-packs/${room.voicePackId}/${audioRequest.cueId}`
      : undefined;
    io.to(hostSocketId).emit("audio:play", {
      cueId: audioRequest.cueId,
      revision: room.revision,
      ...(base ? { sources: { ogg: `${base}.ogg`, mp3: `${base}.mp3` } } : {}),
      ...(audioRequest.addressId
        ? { addressSource: `/api/addresses/${audioRequest.addressId}.wav` }
        : {}),
    });
  }
}

function inputError(error: unknown) {
  return toCommandError(
    error instanceof AppError
      ? error
      : new AppError("INVALID_INPUT", "Проверьте введённые данные"),
  );
}
