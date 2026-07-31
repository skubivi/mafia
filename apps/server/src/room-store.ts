import { randomBytes, randomInt, randomUUID } from "node:crypto";
import {
  INTER_ROLE_DELAY_MS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  type AudioCueId,
  type AvailableAction,
  type EliminationReason,
  type GameActionInput,
  type GameConfig,
  type Investigation,
  type PublicPlayer,
  type PublicStage,
  type Role,
  type RoomSnapshot,
  type VoteResult,
  type Winner,
} from "@mafia/contracts";
import { AppError } from "./errors.js";
import {
  completeVotes,
  createRoleDeck,
  determineWinner,
  resolveMafiaKill,
  secureShuffle,
  voteLeaders,
} from "./game-machine.js";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_PROCESSED_ACTIONS = 1_000;
const HIDDEN_ROLE_MIN_MS = 10_000;
const HIDDEN_ROLE_MAX_MS = 25_000;
export const ROOM_IDLE_TTL_MS = 2 * 60 * 60 * 1000;
export const FINISHED_ROOM_TTL_MS = 30 * 60 * 1000;

type TimerKind =
  | "speech"
  | "vote"
  | "wake_mafia"
  | "wake_don"
  | "wake_commissioner"
  | "wake_city"
  | "hidden_don"
  | "hidden_commissioner";

type AudioNext =
  | "after_city_sleep"
  | "begin_mafia"
  | "after_mafia_sleep"
  | "begin_don"
  | "after_don_sleep"
  | "begin_commissioner"
  | "after_commissioner_sleep"
  | "apply_night"
  | "begin_vote_1"
  | "begin_vote_2"
  | "begin_current_speech"
  | "finish_city"
  | "finish_mafia";

type PendingAudioState = {
  cueId: AudioCueId;
  status: "requested" | "playing" | "failed";
  next: AudioNext;
  dispatched: boolean;
  addressId?: string;
};

type PausedState = {
  stage: PublicStage;
  timerKind?: TimerKind;
  remainingMs?: number;
};

export type PlayerState = {
  id: string;
  name: string;
  token: string;
  connected: boolean;
  socketId?: string;
  alive: boolean;
  roleReady: boolean;
  role?: Role;
  eliminationReason?: EliminationReason;
  investigations: Investigation[];
  accountPlayerId?: string;
  addressId?: string;
};

export type RoomState = {
  code: string;
  hostPlayerId: string;
  revision: number;
  players: Map<string, PlayerState>;
  config: GameConfig;
  voicePackId?: string;
  testMode?: boolean;
  stage: PublicStage;
  pausedState?: PausedState;
  pendingAudio?: PendingAudioState;
  deferredAudioNext?: AudioNext;
  timer?: {
    kind: TimerKind;
    deadlineAt: number;
    handle: ReturnType<typeof setTimeout>;
  };
  dayNumber: number;
  nightNumber: number;
  startPlayerCount: number;
  dayStarterId?: string;
  speechQueue: string[];
  speechIndex: number;
  defenseQueue: string[];
  defenseIndex: number;
  defenseMode: "initial" | "runoff";
  lastWordsQueue: string[];
  lastWordsIndex: number;
  lastWordsNext: "day" | "night";
  nominations: Array<{ nominatorId: string; targetId: string }>;
  votes: Map<string, string>;
  voteCandidates: string[];
  voteRound: 1 | 2;
  lastVoteResults?: VoteResult[];
  mafiaChoices: Map<string, string>;
  scheduledKillId?: string;
  pendingWinner?: Winner;
  processedActions: Set<string>;
  createdAt: number;
  lastActivityAt: number;
  finishedAt?: number;
};

export type Identity = {
  room: RoomState;
  player: PlayerState;
};

function createToken(): string {
  return randomBytes(24).toString("base64url");
}

function createCode(): string {
  return Array.from(
    { length: 6 },
    () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]!,
  ).join("");
}

function defaultConfig(hostId: string): GameConfig {
  return { speechSeconds: 60, voteSeconds: 30, playerOrder: [hostId] };
}

function isMafia(role?: Role): boolean {
  return role === "mafia" || role === "don";
}

export class RoomStore {
  readonly rooms = new Map<string, RoomState>();
  private notifier?: (room: RoomState) => void;

  setNotifier(notifier: (room: RoomState) => void): void {
    this.notifier = notifier;
  }

  create(
    hostName: string,
    socketId: string,
    actionId: string,
    account?: { playerId: string; addressId: string },
  ): Identity {
    let code = createCode();
    while (this.rooms.has(code)) code = createCode();
    const host: PlayerState = {
      id: randomUUID(),
      name: hostName,
      token: createToken(),
      connected: true,
      socketId,
      alive: true,
      roleReady: false,
      investigations: [],
      ...(account ? { accountPlayerId: account.playerId, addressId: account.addressId } : {}),
    };
    const room: RoomState = {
      code,
      hostPlayerId: host.id,
      revision: 0,
      players: new Map([[host.id, host]]),
      config: defaultConfig(host.id),
      stage: { type: "lobby", day: 0, night: 0 },
      dayNumber: 0,
      nightNumber: 0,
      startPlayerCount: 0,
      speechQueue: [],
      speechIndex: 0,
      defenseQueue: [],
      defenseIndex: 0,
      defenseMode: "initial",
      lastWordsQueue: [],
      lastWordsIndex: 0,
      lastWordsNext: "night",
      nominations: [],
      votes: new Map(),
      voteCandidates: [],
      voteRound: 1,
      mafiaChoices: new Map(),
      processedActions: new Set([actionId]),
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
    };
    this.rooms.set(code, room);
    return { room, player: host };
  }

  join(
    roomCode: string,
    name: string,
    socketId: string,
    actionId: string,
    account?: { playerId: string; addressId: string },
  ): Identity {
    const room = this.get(roomCode);
    this.ensureFreshAction(room, actionId);
    this.assertStage(room, "lobby");
    if (room.players.size >= MAX_PLAYERS) {
      throw new AppError("ROOM_FULL", "В комнате нет свободных мест");
    }
    const normalized = name.toLocaleLowerCase("ru");
    if (
      [...room.players.values()].some(
        (player) => player.name.toLocaleLowerCase("ru") === normalized,
      )
    ) {
      throw new AppError("NAME_TAKEN", "Игрок с таким именем уже в комнате");
    }
    const player: PlayerState = {
      id: randomUUID(),
      name,
      token: createToken(),
      connected: true,
      socketId,
      alive: true,
      roleReady: false,
      investigations: [],
      ...(account ? { accountPlayerId: account.playerId, addressId: account.addressId } : {}),
    };
    room.players.set(player.id, player);
    room.config.playerOrder.push(player.id);
    this.touch(room);
    return { room, player };
  }

  authenticate(roomCode: string, token: string): Identity {
    const room = this.get(roomCode);
    const player = [...room.players.values()].find((item) => item.token === token);
    if (!player) throw new AppError("UNAUTHORIZED", "Сессия не найдена");
    return { room, player };
  }

  reconnect(
    roomCode: string,
    token: string,
    socketId: string,
    actionId: string,
  ): Identity {
    const identity = this.authenticate(roomCode, token);
    this.ensureFreshAction(identity.room, actionId);
    identity.player.connected = true;
    identity.player.socketId = socketId;
    if (
      identity.player.id === identity.room.hostPlayerId &&
      identity.room.pendingAudio
    ) {
      identity.room.pendingAudio.status = "requested";
      identity.room.pendingAudio.dispatched = false;
    }
    this.touch(identity.room);
    if (
      identity.room.stage.type === "paused" &&
      identity.room.stage.pausedReason === "disconnect" &&
      this.blockingDisconnected(identity.room).length === 0
    ) {
      this.resumeInternal(identity.room);
    }
    return identity;
  }

  leave(roomCode: string, token: string, actionId: string): Identity {
    const identity = this.authenticate(roomCode, token);
    this.ensureFreshAction(identity.room, actionId);
    if (
      identity.room.stage.type === "lobby" &&
      identity.player.id !== identity.room.hostPlayerId
    ) {
      identity.room.players.delete(identity.player.id);
      identity.room.config.playerOrder = identity.room.config.playerOrder.filter(
        (id) => id !== identity.player.id,
      );
    } else {
      this.markDisconnected(identity);
    }
    this.touch(identity.room);
    return identity;
  }

  disconnect(socketId: string): Identity | undefined {
    for (const room of this.rooms.values()) {
      const player = [...room.players.values()].find(
        (candidate) => candidate.socketId === socketId,
      );
      if (!player) continue;
      const identity = { room, player };
      this.markDisconnected(identity);
      this.touch(room);
      return identity;
    }
    return undefined;
  }

  configure(
    roomCode: string,
    token: string,
    actionId: string,
    config: GameConfig,
  ): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    this.assertStage(room, "lobby");
    const actualIds = [...room.players.keys()].sort();
    const orderedIds = [...config.playerOrder].sort();
    if (
      actualIds.length !== orderedIds.length ||
      actualIds.some((id, index) => id !== orderedIds[index])
    ) {
      throw new AppError("INVALID_INPUT", "Очередь должна содержать всех игроков");
    }
    room.config = {
      speechSeconds: config.speechSeconds,
      voteSeconds: config.voteSeconds,
      playerOrder: [...config.playerOrder],
    };
    this.touch(room);
    return room;
  }

  selectVoicePack(
    roomCode: string,
    token: string,
    actionId: string,
    voicePackId: string,
  ): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    this.assertStage(room, "lobby");
    room.voicePackId = voicePackId;
    this.touch(room);
    return room;
  }

  fillTestPlayers(
    roomCode: string,
    token: string,
    actionId: string,
    playerCount: number,
  ): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    this.assertStage(room, "lobby");
    if (room.players.size > 1) {
      throw new AppError("INVALID_STATE", "Тестовый режим запускается в пустой комнате");
    }
    room.testMode = true;
    for (let index = 2; index <= playerCount; index += 1) {
      const player: PlayerState = {
        id: randomUUID(),
        name: `Игрок ${index}`,
        token: createToken(),
        connected: true,
        alive: true,
        roleReady: false,
        investigations: [],
      };
      room.players.set(player.id, player);
      room.config.playerOrder.push(player.id);
    }
    this.touch(room);
    return room;
  }

  acceptTestAction(
    roomCode: string,
    hostToken: string,
    playerId: string,
    actionId: string,
    action: GameActionInput["action"],
  ): RoomState {
    const { room } = this.requireHost(roomCode, hostToken);
    if (!room.testMode) throw new AppError("INVALID_STATE", "Это не тестовая комната");
    const player = room.players.get(playerId);
    if (!player) throw new AppError("INVALID_INPUT", "Игрок не найден");
    return this.acceptAction({
      roomCode,
      token: player.token,
      actionId,
      action,
    }).room;
  }

  deal(roomCode: string, token: string, actionId: string): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    this.assertStage(room, "lobby");
    if (!room.voicePackId) {
      throw new AppError("INVALID_STATE", "Сначала выберите голосовой пак");
    }
    if (room.players.size < MIN_PLAYERS) {
      throw new AppError("INVALID_STATE", "Для запуска нужно минимум 6 игроков");
    }
    if ([...room.players.values()].some((player) => !player.connected)) {
      throw new AppError("INVALID_STATE", "Все игроки должны быть подключены");
    }
    if (room.config.playerOrder.length !== room.players.size) {
      throw new AppError("INVALID_STATE", "Настройте очередь всех игроков");
    }
    const deck = secureShuffle(createRoleDeck(room.players.size));
    room.config.playerOrder.forEach((playerId, index) => {
      const player = room.players.get(playerId)!;
      player.role = deck[index]!;
      player.alive = true;
      player.roleReady = false;
      player.investigations = [];
      delete player.eliminationReason;
    });
    room.startPlayerCount = room.players.size;
    room.dayNumber = 0;
    room.nightNumber = 0;
    room.stage = { type: "role_reveal", day: 0, night: 0 };
    this.touch(room);
    return room;
  }

  begin(roomCode: string, token: string, actionId: string): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    this.assertStage(room, "role_reveal");
    this.startDay(room);
    return room;
  }

  pause(roomCode: string, token: string, actionId: string): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    if (["lobby", "role_reveal", "paused", "finished"].includes(room.stage.type)) {
      throw new AppError("INVALID_STATE", "Сейчас игру нельзя поставить на паузу");
    }
    this.pauseInternal(room, "manual");
    this.touch(room);
    return room;
  }

  resume(roomCode: string, token: string, actionId: string): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    this.assertStage(room, "paused");
    if (this.blockingDisconnected(room).length > 0) {
      throw new AppError("INVALID_STATE", "Дождитесь отключившихся игроков");
    }
    if (room.stage.pausedReason === "audio" && room.pendingAudio?.status === "failed") {
      const next = room.pendingAudio.next;
      delete room.pendingAudio;
      delete room.pausedState;
      this.handleAudioNext(room, next);
    } else {
      this.resumeInternal(room);
    }
    return room;
  }

  reset(roomCode: string, token: string, actionId: string): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    this.assertStage(room, "finished");
    this.clearTimer(room);

    if (room.testMode) {
      for (const [playerId, player] of room.players) {
        if (playerId !== room.hostPlayerId && !player.socketId) room.players.delete(playerId);
      }
    }
    for (const player of room.players.values()) {
      player.alive = true;
      player.roleReady = false;
      player.investigations = [];
      delete player.role;
      delete player.eliminationReason;
    }
    room.config.playerOrder = room.config.playerOrder.filter((id) => room.players.has(id));
    room.stage = { type: "lobby", day: 0, night: 0 };
    room.dayNumber = 0;
    room.nightNumber = 0;
    room.startPlayerCount = 0;
    delete room.dayStarterId;
    room.speechQueue = [];
    room.speechIndex = 0;
    room.defenseQueue = [];
    room.defenseIndex = 0;
    room.defenseMode = "initial";
    room.lastWordsQueue = [];
    room.lastWordsIndex = 0;
    room.lastWordsNext = "night";
    room.nominations = [];
    room.votes.clear();
    room.voteCandidates = [];
    room.voteRound = 1;
    delete room.lastVoteResults;
    room.mafiaChoices.clear();
    delete room.scheduledKillId;
    delete room.pendingWinner;
    delete room.pendingAudio;
    delete room.deferredAudioNext;
    delete room.pausedState;
    delete room.finishedAt;
    delete room.testMode;
    this.touch(room);
    return room;
  }

  exclude(
    roomCode: string,
    token: string,
    actionId: string,
    playerId: string,
  ): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    const player = room.players.get(playerId);
    if (!player || !player.alive || player.connected) {
      throw new AppError(
        "INVALID_STATE",
        "Исключить можно только отключившегося живого игрока",
      );
    }
    this.eliminate(player, "disconnected");
    const winner = determineWinner([...room.players.values()]);
    if (winner) {
      this.finish(room, winner);
      return room;
    }
    if (
      room.stage.type === "paused" &&
      room.stage.pausedReason === "disconnect" &&
      this.blockingDisconnected(room).length === 0
    ) {
      this.resumeInternal(room);
      this.reconcileAfterExclusion(room, playerId);
    }
    this.touch(room);
    return room;
  }

  stop(roomCode: string, token: string, actionId: string): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    this.finish(room);
    return room;
  }

  acceptAction(input: GameActionInput): { room: RoomState; player: PlayerState } {
    const { room, player } = this.authenticate(input.roomCode, input.token);
    this.ensureFreshAction(room, input.actionId);
    if (room.stage.type === "paused") {
      throw new AppError("INVALID_STATE", "Игра находится на паузе");
    }
    const allowed = this.availableActions(room, player);
    const descriptor = allowed.find((item) => item.type === input.action.type);
    if (!descriptor) {
      throw new AppError("INVALID_STATE", "Это действие сейчас недоступно");
    }
    const targetId = "targetId" in input.action ? input.action.targetId : undefined;
    if (
      targetId &&
      (!descriptor.allowedTargetIds ||
        !descriptor.allowedTargetIds.includes(targetId))
    ) {
      throw new AppError("INVALID_INPUT", "Недоступная цель");
    }

    switch (input.action.type) {
      case "role_ready":
        player.roleReady = true;
        break;
      case "finish_speech":
        this.finishCurrentSpeech(room);
        break;
      case "nominate":
        room.nominations.push({
          nominatorId: player.id,
          targetId: input.action.targetId,
        });
        break;
      case "vote":
        room.votes.set(player.id, input.action.targetId);
        if (this.allLivingVoted(room)) this.finalizeVote(room);
        break;
      case "mafia_kill":
        room.mafiaChoices.set(player.id, input.action.targetId);
        if (this.allLivingMafiaActed(room)) this.finishMafiaAction(room);
        break;
      case "don_check":
        player.investigations.push({
          night: room.nightNumber,
          targetId: input.action.targetId,
          result:
            room.players.get(input.action.targetId)?.role === "commissioner"
              ? "commissioner"
              : "not_commissioner",
        });
        room.stage = this.baseStage(room, "don_result");
        break;
      case "commissioner_check": {
        const targetRole = room.players.get(input.action.targetId)?.role;
        player.investigations.push({
          night: room.nightNumber,
          targetId: input.action.targetId,
          result: isMafia(targetRole) ? "mafia" : "citizen",
        });
        room.stage = this.baseStage(room, "commissioner_result");
        break;
      }
      case "ack_result":
        if (room.stage.type === "don_result") {
          this.requestAudio(room, "don_falls_asleep", "after_don_sleep");
        } else {
          this.requestAudio(
            room,
            "commissioner_falls_asleep",
            "after_commissioner_sleep",
          );
        }
        break;
    }
    this.touch(room);
    return { room, player };
  }

  audioStarted(
    roomCode: string,
    token: string,
    cueId: AudioCueId,
    actionId: string,
  ): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    this.assertCue(room, cueId);
    room.pendingAudio!.status = "playing";
    this.touch(room);
    return room;
  }

  audioCompleted(
    roomCode: string,
    token: string,
    cueId: AudioCueId,
    actionId: string,
  ): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    this.assertCue(room, cueId);
    const next = room.pendingAudio!.next;
    delete room.pendingAudio;
    if (room.stage.type === "paused") room.deferredAudioNext = next;
    else this.handleAudioNext(room, next);
    this.touch(room);
    return room;
  }

  audioFailed(
    roomCode: string,
    token: string,
    cueId: AudioCueId,
    actionId: string,
  ): RoomState {
    const { room } = this.requireHost(roomCode, token);
    this.ensureFreshAction(room, actionId);
    this.assertCue(room, cueId);
    room.pendingAudio!.status = "failed";
    this.pauseInternal(room, "audio");
    this.touch(room);
    return room;
  }

  takeAudioRequest(room: RoomState): { cueId: AudioCueId; addressId?: string } | undefined {
    const audio = room.pendingAudio;
    const host = room.players.get(room.hostPlayerId);
    if (
      !audio ||
      audio.status !== "requested" ||
      audio.dispatched ||
      !host?.connected
    ) {
      return undefined;
    }
    audio.dispatched = true;
    return { cueId: audio.cueId, ...(audio.addressId ? { addressId: audio.addressId } : {}) };
  }

  snapshot(room: RoomState, identity: Identity): RoomSnapshot {
    const player = identity.player;
    const players = room.config.playerOrder
      .map((id, orderIndex) => {
        const item = room.players.get(id);
        return item ? this.publicPlayer(room, item, orderIndex) : undefined;
      })
      .filter((item): item is PublicPlayer => Boolean(item));
    const viewer = {
      playerId: player.id,
      name: player.name,
      isHost: player.id === room.hostPlayerId,
      alive: player.alive,
      ...(player.role ? { role: player.role } : {}),
      roleReady: player.roleReady,
      ...(isMafia(player.role)
        ? {
            mafiaTeam: [...room.players.values()]
              .filter((item) => item.role && isMafia(item.role))
              .map((item) => ({ playerId: item.id, role: item.role! })),
          }
        : {}),
      investigations: [...player.investigations],
    };
    const isHost = player.id === room.hostPlayerId;
    const showMafiaChoices =
      player.alive && isMafia(player.role) && room.stage.type === "mafia_action";
    return {
      roomCode: room.code,
      revision: room.revision,
      config: {
        ...room.config,
        playerOrder: [...room.config.playerOrder],
      },
      stage: this.publicStage(room),
      players,
      viewer,
      availableActions: this.availableActions(room, player),
      nominations: [...room.nominations],
      ...(room.lastVoteResults
        ? { voteResults: [...room.lastVoteResults] }
        : {}),
      ...(showMafiaChoices
        ? {
            mafiaChoices: [...room.mafiaChoices].map(
              ([playerId, targetId]) => ({ playerId, targetId }),
            ),
          }
        : {}),
      readyCount: [...room.players.values()].filter((item) => item.roleReady)
        .length,
      ...(room.voicePackId ? { voicePackId: room.voicePackId } : {}),
      ...(room.testMode
        ? {
            testMode: true,
            ...(isHost
              ? {
                  testViews: [...room.players.values()].map((testPlayer) => ({
                    viewer: {
                      playerId: testPlayer.id,
                      name: testPlayer.name,
                      isHost: testPlayer.id === room.hostPlayerId,
                      alive: testPlayer.alive,
                      ...(testPlayer.role ? { role: testPlayer.role } : {}),
                      roleReady: testPlayer.roleReady,
                      ...(testPlayer.alive && isMafia(testPlayer.role)
                        ? {
                            mafiaTeam: [...room.players.values()]
                              .filter((item) => item.role && isMafia(item.role))
                              .map((item) => ({ playerId: item.id, role: item.role! })),
                          }
                        : {}),
                      investigations: [...testPlayer.investigations],
                    },
                    availableActions: this.availableActions(room, testPlayer),
                  })),
                }
              : {}),
          }
        : {}),
      ...(isHost && room.pendingAudio
        ? {
            pendingAudio: {
              cueId: room.pendingAudio.cueId,
              status: room.pendingAudio.status,
            },
          }
        : {}),
      ...(room.stage.type === "finished"
        ? {
            revealedRoles: [...room.players.values()]
              .filter((item) => item.role)
              .map((item) => ({ playerId: item.id, role: item.role! })),
          }
        : {}),
    };
  }

  identities(room: RoomState): Identity[] {
    return [...room.players.values()].map((player) => ({ room, player }));
  }

  socketId(identity: Identity): string | undefined {
    return identity.player.socketId;
  }

  cleanup(now = Date.now()): number {
    let deleted = 0;
    for (const [code, room] of this.rooms) {
      const allDisconnected = [...room.players.values()].every(
        (player) => !player.connected,
      );
      const expiredFinished =
        room.finishedAt !== undefined &&
        now - room.finishedAt > FINISHED_ROOM_TTL_MS;
      const expiredIdle =
        allDisconnected && now - room.lastActivityAt > ROOM_IDLE_TTL_MS;
      if (expiredFinished || expiredIdle) {
        this.clearTimer(room);
        this.rooms.delete(code);
        deleted += 1;
      }
    }
    return deleted;
  }

  private startDay(room: RoomState): void {
    room.dayNumber += 1;
    room.nominations = [];
    room.votes.clear();
    delete room.lastVoteResults;
    const order = room.config.playerOrder;
    let startIndex = 0;
    if (room.dayStarterId) {
      const prior = order.indexOf(room.dayStarterId);
      for (let offset = 1; offset <= order.length; offset += 1) {
        const index = (prior + offset) % order.length;
        if (room.players.get(order[index]!)?.alive) {
          startIndex = index;
          break;
        }
      }
    } else {
      startIndex = order.findIndex((id) => room.players.get(id)?.alive);
    }
    room.dayStarterId = order[startIndex]!;
    room.speechQueue = [
      ...order.slice(startIndex),
      ...order.slice(0, startIndex),
    ].filter((id) => room.players.get(id)?.alive);
    room.speechIndex = 0;
    this.startSpeech(room);
  }

  private startSpeech(room: RoomState): void {
    const speakerId = room.speechQueue[room.speechIndex];
    if (!speakerId) {
      this.finishDaySpeeches(room);
      return;
    }
    room.stage = {
      ...this.baseStage(room, "day_speech"),
      speakerId,
    };
    const addressId = room.players.get(speakerId)?.addressId;
    if (addressId && room.voicePackId) this.requestAudio(room, "day_speaker_intro", "begin_current_speech", addressId);
    else this.schedule(room, "speech", room.config.speechSeconds * 1_000);
  }

  private finishCurrentSpeech(room: RoomState): void {
    this.clearTimer(room);
    if (room.stage.type === "day_speech") {
      room.speechIndex += 1;
      this.startSpeech(room);
      return;
    }
    if (room.stage.type === "defense_speech") {
      room.defenseIndex += 1;
      this.startDefenseSpeech(room);
      return;
    }
    if (room.stage.type === "last_words") {
      room.lastWordsIndex += 1;
      this.startLastWord(room);
    }
  }

  private finishDaySpeeches(room: RoomState): void {
    if (room.dayNumber === 1 || room.nominations.length === 0) {
      this.startNight(room);
      return;
    }
    room.defenseQueue = room.nominations
      .map((item) => item.targetId)
      .filter(
        (id, index, values) =>
          values.indexOf(id) === index && room.players.get(id)?.alive,
      );
    room.defenseIndex = 0;
    room.defenseMode = "initial";
    this.startDefenseSpeech(room);
  }

  private startDefenseSpeech(room: RoomState): void {
    const speakerId = room.defenseQueue[room.defenseIndex];
    if (speakerId) {
      room.stage = {
        ...this.baseStage(room, "defense_speech"),
        speakerId,
        candidateIds: [...room.defenseQueue],
        voteRound: room.defenseMode === "runoff" ? 2 : 1,
      };
      const addressId = room.players.get(speakerId)?.addressId;
      if (addressId && room.voicePackId) this.requestAudio(room, "defense_speaker_intro", "begin_current_speech", addressId);
      else this.schedule(room, "speech", room.config.speechSeconds * 1_000);
      return;
    }
    if (room.defenseMode === "initial" && room.defenseQueue.length === 1) {
      const target = room.players.get(room.defenseQueue[0]!);
      if (target) this.eliminate(target, "vote");
      this.startLastWords(room, room.defenseQueue, "night");
      return;
    }
    this.requestAudio(
      room,
      "voting_started",
      room.defenseMode === "runoff" ? "begin_vote_2" : "begin_vote_1",
    );
  }

  private beginVote(room: RoomState, round: 1 | 2): void {
    room.voteRound = round;
    room.voteCandidates =
      round === 1 ? [...room.defenseQueue] : [...room.defenseQueue];
    room.votes.clear();
    delete room.lastVoteResults;
    room.stage = {
      ...this.baseStage(room, "voting"),
      candidateIds: [...room.voteCandidates],
      voteRound: round,
      answeredCount: 0,
      expectedCount: this.livingPlayers(room).length,
    };
    this.schedule(room, "vote", room.config.voteSeconds * 1_000);
  }

  private finalizeVote(room: RoomState): void {
    this.clearTimer(room);
    const livingIds = this.livingPlayers(room).map((player) => player.id);
    const results = completeVotes(livingIds, room.voteCandidates, room.votes);
    room.lastVoteResults = results;
    const leaderSet = new Set(voteLeaders(results));
    const leaders = room.nominations
      .map((item) => item.targetId)
      .filter(
        (id, index, values) =>
          leaderSet.has(id) && values.indexOf(id) === index,
      );
    if (room.voteRound === 1 && leaders.length > 1) {
      room.defenseQueue = leaders;
      room.defenseIndex = 0;
      room.defenseMode = "runoff";
      this.startDefenseSpeech(room);
      return;
    }
    for (const id of leaders) {
      const player = room.players.get(id);
      if (player) this.eliminate(player, "vote");
    }
    this.startLastWords(room, leaders, "night");
  }

  private startLastWords(
    room: RoomState,
    playerIds: string[],
    next: "day" | "night",
  ): void {
    const winner = determineWinner([...room.players.values()]);
    if (winner) room.pendingWinner = winner;
    else delete room.pendingWinner;
    room.lastWordsQueue = playerIds;
    room.lastWordsIndex = 0;
    room.lastWordsNext = next;
    this.startLastWord(room);
  }

  private startLastWord(room: RoomState): void {
    const speakerId = room.lastWordsQueue[room.lastWordsIndex];
    if (!speakerId) {
      if (room.pendingWinner) this.finish(room, room.pendingWinner);
      else if (room.lastWordsNext === "day") this.startDay(room);
      else this.startNight(room);
      return;
    }
    room.stage = {
      ...this.baseStage(room, "last_words"),
      speakerId,
    };
    const addressId = room.players.get(speakerId)?.addressId;
    if (addressId && room.voicePackId) this.requestAudio(room, "last_words_speaker_intro", "begin_current_speech", addressId);
    else this.schedule(room, "speech", room.config.speechSeconds * 1_000);
  }

  private startNight(room: RoomState): void {
    room.nightNumber += 1;
    room.mafiaChoices.clear();
    delete room.scheduledKillId;
    room.stage = this.baseStage(room, "night_audio");
    this.requestAudio(room, "city_falls_asleep", "after_city_sleep");
  }

  private beginMafiaAction(room: RoomState): void {
    room.mafiaChoices.clear();
    room.stage = {
      ...this.baseStage(room, "mafia_action"),
      answeredCount: 0,
      expectedCount: this.livingPlayers(room).filter((player) =>
        isMafia(player.role),
      ).length,
    };
    if (this.allLivingMafiaActed(room)) this.finishMafiaAction(room);
  }

  private finishMafiaAction(room: RoomState): void {
    const targetId = resolveMafiaKill(
      [...room.players.values()],
      room.mafiaChoices,
    );
    if (targetId) room.scheduledKillId = targetId;
    else delete room.scheduledKillId;
    this.requestAudio(room, "mafia_falls_asleep", "after_mafia_sleep");
  }

  private beginDonAction(room: RoomState): void {
    const don = [...room.players.values()].find(
      (player) => player.alive && player.role === "don",
    );
    if (!don) {
      room.stage = this.baseStage(room, "hidden_role_delay");
      this.schedule(room, "hidden_don", this.randomHiddenDelay());
      return;
    }
    room.stage = this.baseStage(room, "don_action");
  }

  private beginCommissionerAction(room: RoomState): void {
    const commissioner = [...room.players.values()].find(
      (player) => player.alive && player.role === "commissioner",
    );
    if (!commissioner) {
      room.stage = this.baseStage(room, "hidden_role_delay");
      this.schedule(room, "hidden_commissioner", this.randomHiddenDelay());
      return;
    }
    room.stage = this.baseStage(room, "commissioner_action");
  }

  private applyNight(room: RoomState): void {
    const victim = room.scheduledKillId
      ? room.players.get(room.scheduledKillId)
      : undefined;
    if (victim?.alive) {
      this.eliminate(victim, "night");
      this.startLastWords(room, [victim.id], "day");
    } else {
      this.startDay(room);
    }
  }

  private requestAudio(
    room: RoomState,
    cueId: AudioCueId,
    next: AudioNext,
    addressId?: string,
  ): void {
    const isSpeakerIntro = ["day_speaker_intro", "defense_speaker_intro", "last_words_speaker_intro"].includes(cueId);
    if (!isSpeakerIntro) room.stage =
      cueId === "voting_started"
        ? {
            ...this.baseStage(room, "voting"),
            candidateIds: [...room.defenseQueue],
            voteRound: room.defenseMode === "runoff" ? 2 : 1,
            answeredCount: 0,
            expectedCount: this.livingPlayers(room).length,
          }
        : this.baseStage(room, "night_audio");
    room.pendingAudio = {
      cueId,
      status: "requested",
      next,
      dispatched: false,
      ...(addressId ? { addressId } : {}),
    };
  }

  private handleAudioNext(room: RoomState, next: AudioNext): void {
    switch (next) {
      case "after_city_sleep":
        this.startDelay(
          room,
          room.nightNumber === 1 && room.startPlayerCount % 2 === 1
            ? "wake_don"
            : "wake_mafia",
        );
        break;
      case "begin_mafia":
        this.beginMafiaAction(room);
        break;
      case "after_mafia_sleep":
        this.startDelay(room, "wake_don");
        break;
      case "begin_don":
        this.beginDonAction(room);
        break;
      case "after_don_sleep":
        this.startDelay(room, "wake_commissioner");
        break;
      case "begin_commissioner":
        this.beginCommissionerAction(room);
        break;
      case "after_commissioner_sleep":
        this.startDelay(room, "wake_city");
        break;
      case "apply_night":
        this.applyNight(room);
        break;
      case "begin_vote_1":
        this.beginVote(room, 1);
        break;
      case "begin_vote_2":
        this.beginVote(room, 2);
        break;
      case "begin_current_speech":
        this.schedule(room, "speech", room.config.speechSeconds * 1_000);
        break;
      case "finish_city":
        this.finishDirect(room, "city");
        break;
      case "finish_mafia":
        this.finishDirect(room, "mafia");
        break;
    }
  }

  private startDelay(room: RoomState, kind: TimerKind): void {
    room.stage = this.baseStage(room, "inter_role_delay");
    this.schedule(room, kind, INTER_ROLE_DELAY_MS);
  }

  private onTimer(room: RoomState, kind: TimerKind): void {
    delete room.timer;
    switch (kind) {
      case "speech":
        this.finishCurrentSpeech(room);
        break;
      case "vote":
        this.finalizeVote(room);
        break;
      case "wake_mafia":
        this.requestAudio(room, "mafia_wakes_up", "begin_mafia");
        break;
      case "wake_don":
        this.requestAudio(room, "don_wakes_up", "begin_don");
        break;
      case "wake_commissioner":
        this.requestAudio(
          room,
          "commissioner_wakes_up",
          "begin_commissioner",
        );
        break;
      case "wake_city":
        this.requestAudio(room, "city_wakes_up", "apply_night");
        break;
      case "hidden_don":
        this.requestAudio(room, "don_falls_asleep", "after_don_sleep");
        break;
      case "hidden_commissioner":
        this.requestAudio(
          room,
          "commissioner_falls_asleep",
          "after_commissioner_sleep",
        );
        break;
    }
    this.touch(room);
    this.notifier?.(room);
  }

  private availableActions(
    room: RoomState,
    player: PlayerState,
  ): AvailableAction[] {
    const actions: AvailableAction[] = [];
    if (room.stage.type === "role_reveal" && !player.roleReady) {
      actions.push({ type: "role_ready" });
    }
    if (
      ["day_speech", "defense_speech", "last_words"].includes(room.stage.type) &&
      (room.stage.speakerId === player.id || player.id === room.hostPlayerId)
    ) {
      actions.push({ type: "finish_speech" });
    }
    if (
      room.stage.type === "day_speech" &&
      room.dayNumber > 1 &&
      room.stage.speakerId === player.id &&
      !room.nominations.some((item) => item.nominatorId === player.id)
    ) {
      actions.push({
        type: "nominate",
        allowedTargetIds: this.livingPlayers(room).map((item) => item.id),
      });
    }
    if (
      room.stage.type === "voting" &&
      !room.pendingAudio &&
      player.alive &&
      !room.votes.has(player.id)
    ) {
      actions.push({
        type: "vote",
        allowedTargetIds: [...room.voteCandidates],
      });
    }
    if (
      room.stage.type === "mafia_action" &&
      player.alive &&
      isMafia(player.role) &&
      !room.mafiaChoices.has(player.id)
    ) {
      actions.push({
        type: "mafia_kill",
        allowedTargetIds: this.livingPlayers(room).map((item) => item.id),
      });
    }
    if (
      room.stage.type === "don_action" &&
      player.alive &&
      player.role === "don"
    ) {
      actions.push({
        type: "don_check",
        allowedTargetIds: this.livingPlayers(room)
          .filter((item) => item.id !== player.id)
          .map((item) => item.id),
      });
    }
    if (
      room.stage.type === "commissioner_action" &&
      player.alive &&
      player.role === "commissioner"
    ) {
      actions.push({
        type: "commissioner_check",
        allowedTargetIds: this.livingPlayers(room)
          .filter((item) => item.id !== player.id)
          .map((item) => item.id),
      });
    }
    if (
      (room.stage.type === "don_result" && player.role === "don") ||
      (room.stage.type === "commissioner_result" &&
        player.role === "commissioner")
    ) {
      actions.push({ type: "ack_result" });
    }
    return actions;
  }

  private publicStage(room: RoomState): PublicStage {
    const stage = { ...room.stage };
    if (stage.type === "hidden_role_delay") {
      const timerKind = room.timer?.kind ?? room.pausedState?.timerKind;
      stage.type =
        timerKind === "hidden_don" ? "don_action" : "commissioner_action";
    }
    if (stage.type === "don_result") stage.type = "don_action";
    if (stage.type === "commissioner_result") stage.type = "commissioner_action";
    if (room.timer && stage.type !== "paused") {
      stage.deadlineAt = room.timer.deadlineAt;
    }
    if (stage.type === "voting") {
      stage.answeredCount = room.votes.size;
      stage.expectedCount = this.livingPlayers(room).length;
    }
    if (stage.type === "mafia_action") {
      stage.answeredCount = room.mafiaChoices.size;
    }
    return stage;
  }

  private publicPlayer(
    room: RoomState,
    player: PlayerState,
    orderIndex: number,
  ): PublicPlayer {
    return {
      id: player.id,
      name: player.name,
      connected: player.connected,
      alive: player.alive,
      isHost: player.id === room.hostPlayerId,
      orderIndex,
      addressRecordingReady: Boolean(player.addressId),
      ...(player.eliminationReason
        ? { eliminationReason: player.eliminationReason }
        : {}),
    };
  }

  private baseStage(room: RoomState, type: PublicStage["type"]): PublicStage {
    return { type, day: room.dayNumber, night: room.nightNumber };
  }

  private schedule(room: RoomState, kind: TimerKind, durationMs: number): void {
    this.clearTimer(room);
    const deadlineAt = Date.now() + durationMs;
    room.timer = {
      kind,
      deadlineAt,
      handle: setTimeout(() => this.onTimer(room, kind), durationMs),
    };
    room.timer.handle.unref?.();
    room.stage.deadlineAt = deadlineAt;
  }

  private clearTimer(room: RoomState): void {
    if (room.timer) clearTimeout(room.timer.handle);
    delete room.timer;
    delete room.stage.deadlineAt;
  }

  private pauseInternal(
    room: RoomState,
    reason: "disconnect" | "manual" | "audio",
  ): void {
    if (room.stage.type === "paused") {
      room.stage = {
        ...room.stage,
        pausedReason: reason === "disconnect" ? "disconnect" : room.stage.pausedReason,
        disconnectedPlayerIds: this.blockingDisconnected(room).map(
          (player) => player.id,
        ),
      };
      return;
    }
    const remainingMs = room.timer
      ? Math.max(0, room.timer.deadlineAt - Date.now())
      : undefined;
    room.pausedState = {
      stage: { ...room.stage },
      ...(room.timer ? { timerKind: room.timer.kind } : {}),
      ...(remainingMs !== undefined ? { remainingMs } : {}),
    };
    this.clearTimer(room);
    room.stage = {
      ...this.baseStage(room, "paused"),
      pausedReason: reason,
      disconnectedPlayerIds: this.blockingDisconnected(room).map(
        (player) => player.id,
      ),
    };
  }

  private resumeInternal(room: RoomState): void {
    const paused = room.pausedState;
    if (!paused) throw new AppError("INVALID_STATE", "Нет сохранённого состояния");
    room.stage = paused.stage;
    delete room.pausedState;
    if (paused.timerKind && paused.remainingMs !== undefined) {
      this.schedule(room, paused.timerKind, paused.remainingMs);
    }
    if (room.deferredAudioNext) {
      const next = room.deferredAudioNext;
      delete room.deferredAudioNext;
      this.handleAudioNext(room, next);
    }
    this.touch(room);
  }

  private reconcileAfterExclusion(room: RoomState, playerId: string): void {
    if (
      ["day_speech", "defense_speech", "last_words"].includes(room.stage.type) &&
      room.stage.speakerId === playerId
    ) {
      this.finishCurrentSpeech(room);
    } else if (room.stage.type === "voting" && this.allLivingVoted(room)) {
      this.finalizeVote(room);
    } else if (
      room.stage.type === "mafia_action" &&
      this.allLivingMafiaActed(room)
    ) {
      this.finishMafiaAction(room);
    } else if (
      room.stage.type === "don_action" ||
      room.stage.type === "don_result"
    ) {
      this.beginDonAction(room);
    } else if (
      room.stage.type === "commissioner_action" ||
      room.stage.type === "commissioner_result"
    ) {
      this.beginCommissionerAction(room);
    }
  }

  private markDisconnected(identity: Identity): void {
    identity.player.connected = false;
    delete identity.player.socketId;
    if (identity.player.id === identity.room.hostPlayerId && identity.room.pendingAudio) {
      identity.room.pendingAudio.status = "requested";
      identity.room.pendingAudio.dispatched = false;
    }
    if (
      (identity.player.alive ||
        identity.player.id === identity.room.hostPlayerId) &&
      !["lobby", "finished"].includes(identity.room.stage.type)
    ) {
      this.pauseInternal(identity.room, "disconnect");
    }
  }

  private eliminate(player: PlayerState, reason: EliminationReason): void {
    player.alive = false;
    player.eliminationReason = reason;
  }

  private finish(room: RoomState, winner?: Winner): void {
    if (winner && room.voicePackId) {
      this.clearTimer(room);
      room.pendingWinner = winner;
      this.requestAudio(
        room,
        winner === "city" ? "city_wins" : "mafia_wins",
        winner === "city" ? "finish_city" : "finish_mafia",
      );
      return;
    }
    this.finishDirect(room, winner);
  }

  private finishDirect(room: RoomState, winner?: Winner): void {
    this.clearTimer(room);
    delete room.pendingAudio;
    delete room.pausedState;
    delete room.pendingWinner;
    room.stage = {
      ...this.baseStage(room, "finished"),
      ...(winner ? { winner } : {}),
    };
    room.finishedAt = Date.now();
    this.touch(room);
  }

  private livingPlayers(room: RoomState): PlayerState[] {
    return [...room.players.values()].filter((player) => player.alive);
  }

  private blockingDisconnected(room: RoomState): PlayerState[] {
    return [...room.players.values()].filter(
      (player) =>
        !player.connected &&
        (player.alive || player.id === room.hostPlayerId),
    );
  }

  private allLivingVoted(room: RoomState): boolean {
    return this.livingPlayers(room).every((player) => room.votes.has(player.id));
  }

  private allLivingMafiaActed(room: RoomState): boolean {
    return this.livingPlayers(room)
      .filter((player) => isMafia(player.role))
      .every((player) => room.mafiaChoices.has(player.id));
  }

  private requireHost(roomCode: string, token: string): Identity {
    const identity = this.authenticate(roomCode, token);
    if (identity.player.id !== identity.room.hostPlayerId) {
      throw new AppError("UNAUTHORIZED", "Команда доступна только хосту");
    }
    return identity;
  }

  private get(code: string): RoomState {
    const room = this.rooms.get(code);
    if (!room) throw new AppError("ROOM_NOT_FOUND", "Комната не найдена");
    return room;
  }

  private assertStage(room: RoomState, type: PublicStage["type"]): void {
    if (room.stage.type !== type) {
      throw new AppError("INVALID_STATE", "Команда недоступна на текущем этапе");
    }
  }

  private assertCue(room: RoomState, cueId: AudioCueId): void {
    if (!room.pendingAudio || room.pendingAudio.cueId !== cueId) {
      throw new AppError("INVALID_STATE", "Эта реплика больше не ожидается");
    }
  }

  private ensureFreshAction(room: RoomState, actionId: string): void {
    if (room.processedActions.has(actionId)) {
      throw new AppError(
        "ACTION_ALREADY_PROCESSED",
        "Эта команда уже была обработана",
      );
    }
    if (room.processedActions.size >= MAX_PROCESSED_ACTIONS) {
      const first = room.processedActions.values().next().value as
        | string
        | undefined;
      if (first) room.processedActions.delete(first);
    }
    room.processedActions.add(actionId);
  }

  private randomHiddenDelay(): number {
    return randomInt(HIDDEN_ROLE_MIN_MS, HIDDEN_ROLE_MAX_MS + 1);
  }

  private touch(room: RoomState): void {
    room.lastActivityAt = Date.now();
    room.revision += 1;
  }
}
