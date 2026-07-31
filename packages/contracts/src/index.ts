import { z } from "zod";

export const ROOM_CODE_LENGTH = 6;
export const PLAYER_NAME_MAX_LENGTH = 20;
export const MIN_PLAYERS = 6;
export const MAX_PLAYERS = 20;
export const SPEECH_MIN_SECONDS = 15;
export const SPEECH_MAX_SECONDS = 300;
export const VOTE_MIN_SECONDS = 10;
export const VOTE_MAX_SECONDS = 120;
export const INTER_ROLE_DELAY_MS = 5_000;

export const roomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-HJ-NP-Z2-9]{6}$/, "Некорректный код комнаты");
export const actionIdSchema = z.string().uuid();
export const playerNameSchema = z
  .string()
  .trim()
  .min(1, "Введите имя")
  .max(PLAYER_NAME_MAX_LENGTH, `Не больше ${PLAYER_NAME_MAX_LENGTH} символов`);
export const tokenSchema = z.string().min(24).max(128);

export const roleSchema = z.enum(["citizen", "mafia", "don", "commissioner"]);
export type Role = z.infer<typeof roleSchema>;
export const factionSchema = z.enum(["city", "mafia"]);
export type Faction = z.infer<typeof factionSchema>;
export const winnerSchema = factionSchema;
export type Winner = z.infer<typeof winnerSchema>;

export const eliminationReasonSchema = z.enum([
  "vote",
  "night",
  "disconnected",
]);
export type EliminationReason = z.infer<typeof eliminationReasonSchema>;

export const audioCueSchema = z.enum([
  "city_falls_asleep",
  "city_wakes_up",
  "mafia_wakes_up",
  "mafia_falls_asleep",
  "don_wakes_up",
  "don_falls_asleep",
  "commissioner_wakes_up",
  "commissioner_falls_asleep",
  "voting_started",
  "day_speaker_intro",
  "defense_speaker_intro",
  "last_words_speaker_intro",
  "city_wins",
  "mafia_wins",
]);
export type AudioCueId = z.infer<typeof audioCueSchema>;

export const gameConfigSchema = z.object({
  speechSeconds: z
    .number()
    .int()
    .min(SPEECH_MIN_SECONDS)
    .max(SPEECH_MAX_SECONDS)
    .refine((value) => value % 5 === 0, "Используйте шаг 5 секунд"),
  voteSeconds: z
    .number()
    .int()
    .min(VOTE_MIN_SECONDS)
    .max(VOTE_MAX_SECONDS)
    .refine((value) => value % 5 === 0, "Используйте шаг 5 секунд"),
  playerOrder: z.array(z.string()).min(1).max(MAX_PLAYERS),
});
export type GameConfig = z.infer<typeof gameConfigSchema>;

export const publicPlayerSchema = z.object({
  id: z.string(),
  name: z.string(),
  connected: z.boolean(),
  alive: z.boolean(),
  isHost: z.boolean(),
  orderIndex: z.number().int().nonnegative(),
  eliminationReason: eliminationReasonSchema.optional(),
  addressRecordingReady: z.boolean().default(false),
});
export type PublicPlayer = z.infer<typeof publicPlayerSchema>;

export const investigationSchema = z.object({
  night: z.number().int().positive(),
  targetId: z.string(),
  result: z.enum(["mafia", "citizen", "commissioner", "not_commissioner"]),
});
export type Investigation = z.infer<typeof investigationSchema>;

export const voteResultSchema = z.object({
  voterId: z.string(),
  targetId: z.string(),
  automatic: z.boolean(),
});
export type VoteResult = z.infer<typeof voteResultSchema>;

export const stageTypeSchema = z.enum([
  "lobby",
  "role_reveal",
  "day_speech",
  "defense_speech",
  "voting",
  "last_words",
  "night_audio",
  "inter_role_delay",
  "mafia_action",
  "don_action",
  "don_result",
  "hidden_role_delay",
  "commissioner_action",
  "commissioner_result",
  "paused",
  "finished",
]);
export type GameStageType = z.infer<typeof stageTypeSchema>;

export const publicStageSchema = z.object({
  type: stageTypeSchema,
  day: z.number().int().nonnegative(),
  night: z.number().int().nonnegative(),
  speakerId: z.string().optional(),
  candidateIds: z.array(z.string()).optional(),
  answeredCount: z.number().int().nonnegative().optional(),
  expectedCount: z.number().int().nonnegative().optional(),
  deadlineAt: z.number().int().positive().optional(),
  voteRound: z.union([z.literal(1), z.literal(2)]).optional(),
  pausedReason: z.enum(["disconnect", "manual", "audio"]).optional(),
  disconnectedPlayerIds: z.array(z.string()).optional(),
  winner: winnerSchema.optional(),
});
export type PublicStage = z.infer<typeof publicStageSchema>;

export const availableActionSchema = z.object({
  type: z.enum([
    "role_ready",
    "finish_speech",
    "nominate",
    "vote",
    "mafia_kill",
    "don_check",
    "commissioner_check",
    "ack_result",
  ]),
  allowedTargetIds: z.array(z.string()).optional(),
});
export type AvailableAction = z.infer<typeof availableActionSchema>;

export const pendingAudioSchema = z.object({
  cueId: audioCueSchema,
  status: z.enum(["requested", "playing", "failed"]),
});
export type PendingAudio = z.infer<typeof pendingAudioSchema>;

export const viewerSchema = z.object({
  playerId: z.string(),
  name: z.string(),
  isHost: z.boolean(),
  alive: z.boolean(),
  role: roleSchema.optional(),
  roleReady: z.boolean(),
  mafiaTeam: z
    .array(z.object({ playerId: z.string(), role: roleSchema }))
    .optional(),
  investigations: z.array(investigationSchema),
});
export type Viewer = z.infer<typeof viewerSchema>;

export const roomSnapshotSchema = z.object({
  roomCode: roomCodeSchema,
  revision: z.number().int().nonnegative(),
  config: gameConfigSchema,
  stage: publicStageSchema,
  players: z.array(publicPlayerSchema),
  viewer: viewerSchema,
  availableActions: z.array(availableActionSchema),
  nominations: z.array(z.object({ nominatorId: z.string(), targetId: z.string() })),
  voteResults: z.array(voteResultSchema).optional(),
  mafiaChoices: z
    .array(z.object({ playerId: z.string(), targetId: z.string() }))
    .optional(),
  readyCount: z.number().int().nonnegative(),
  pendingAudio: pendingAudioSchema.optional(),
  voicePackId: z.string().uuid().optional(),
  testMode: z.boolean().optional(),
  testViews: z
    .array(
      z.object({
        viewer: viewerSchema,
        availableActions: z.array(availableActionSchema),
      }),
    )
    .optional(),
  revealedRoles: z
    .array(z.object({ playerId: z.string(), role: roleSchema }))
    .optional(),
});
export type RoomSnapshot = z.infer<typeof roomSnapshotSchema>;

const commandBase = z.object({ actionId: actionIdSchema });
const roomAuthBase = commandBase.extend({
  roomCode: roomCodeSchema,
  token: tokenSchema,
});
export const localAccountSchema = z.object({
  playerId: z.string().uuid(),
  accountToken: z.string().min(32).max(256),
  addressId: z.string().uuid(),
});
export type LocalAccountCredentials = z.infer<typeof localAccountSchema>;

export const createRoomSchema = commandBase.extend({
  hostName: playerNameSchema,
  account: localAccountSchema.optional(),
});
export const joinRoomSchema = commandBase.extend({
  roomCode: roomCodeSchema,
  name: playerNameSchema,
  account: localAccountSchema.optional(),
});
export const reconnectSchema = roomAuthBase;
export const leaveRoomSchema = roomAuthBase;
export const hostCommandSchema = roomAuthBase;
export const configureGameSchema = roomAuthBase.extend({
  config: gameConfigSchema.refine(
    (config) => config.playerOrder.length >= MIN_PLAYERS,
    "Для запуска нужно минимум 6 игроков",
  ),
});
export const excludePlayerSchema = roomAuthBase.extend({
  playerId: z.string(),
});
export const selectVoicePackSchema = roomAuthBase.extend({
  voicePackId: z.string().uuid(),
});
export const adminTestFillSchema = roomAuthBase.extend({
  adminToken: z.string().min(1).max(512),
  playerCount: z.number().int().min(MIN_PLAYERS).max(MAX_PLAYERS),
});

const gameActionDataSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("role_ready") }),
  z.object({ type: z.literal("finish_speech") }),
  z.object({ type: z.literal("nominate"), targetId: z.string() }),
  z.object({ type: z.literal("vote"), targetId: z.string() }),
  z.object({ type: z.literal("mafia_kill"), targetId: z.string() }),
  z.object({ type: z.literal("don_check"), targetId: z.string() }),
  z.object({ type: z.literal("commissioner_check"), targetId: z.string() }),
  z.object({ type: z.literal("ack_result") }),
]);
export const gameActionSchema = roomAuthBase.extend({
  action: gameActionDataSchema,
});
export const adminTestActionSchema = roomAuthBase.extend({
  adminToken: z.string().min(1).max(512),
  playerId: z.string(),
  action: gameActionDataSchema,
});
export type GameAction = z.infer<typeof gameActionDataSchema>;

export const audioCommandSchema = roomAuthBase.extend({
  cueId: audioCueSchema,
});
export const audioFailedSchema = audioCommandSchema.extend({
  reason: z.string().max(200).optional(),
});

export type CreateRoomInput = z.input<typeof createRoomSchema>;
export type JoinRoomInput = z.input<typeof joinRoomSchema>;
export type ReconnectInput = z.input<typeof reconnectSchema>;
export type LeaveRoomInput = z.input<typeof leaveRoomSchema>;
export type HostCommandInput = z.input<typeof hostCommandSchema>;
export type ConfigureGameInput = z.input<typeof configureGameSchema>;
export type ExcludePlayerInput = z.input<typeof excludePlayerSchema>;
export type SelectVoicePackInput = z.input<typeof selectVoicePackSchema>;
export type AdminTestFillInput = z.input<typeof adminTestFillSchema>;
export type AdminTestActionInput = z.input<typeof adminTestActionSchema>;
export type GameActionInput = z.input<typeof gameActionSchema>;
export type AudioCommandInput = z.input<typeof audioCommandSchema>;
export type AudioFailedInput = z.input<typeof audioFailedSchema>;

export type ErrorCode =
  | "INVALID_INPUT"
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "NAME_TAKEN"
  | "UNAUTHORIZED"
  | "INVALID_STATE"
  | "ACTION_ALREADY_PROCESSED"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";
export type CommandError = { code: ErrorCode; message: string };
export type Ack<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : { data: T }))
  | { ok: false; error: CommandError };
export type SessionData = {
  roomCode: string;
  token: string;
  snapshot: RoomSnapshot;
};
export type PlayerEvent = { roomCode: string; player: PublicPlayer };

export interface ClientToServerEvents {
  "room:create": (input: CreateRoomInput, ack: (result: Ack<SessionData>) => void) => void;
  "room:join": (input: JoinRoomInput, ack: (result: Ack<SessionData>) => void) => void;
  "room:reconnect": (input: ReconnectInput, ack: (result: Ack<SessionData>) => void) => void;
  "room:leave": (input: LeaveRoomInput, ack: (result: Ack) => void) => void;
  "game:configure": (input: ConfigureGameInput, ack: (result: Ack) => void) => void;
  "game:select_voice_pack": (input: SelectVoicePackInput, ack: (result: Ack) => void) => void;
  "admin:test_fill": (input: AdminTestFillInput, ack: (result: Ack) => void) => void;
  "admin:test_action": (input: AdminTestActionInput, ack: (result: Ack) => void) => void;
  "game:deal": (input: HostCommandInput, ack: (result: Ack) => void) => void;
  "game:begin": (input: HostCommandInput, ack: (result: Ack) => void) => void;
  "game:pause": (input: HostCommandInput, ack: (result: Ack) => void) => void;
  "game:resume": (input: HostCommandInput, ack: (result: Ack) => void) => void;
  "game:reset": (input: HostCommandInput, ack: (result: Ack) => void) => void;
  "game:exclude": (input: ExcludePlayerInput, ack: (result: Ack) => void) => void;
  "game:stop": (input: HostCommandInput, ack: (result: Ack) => void) => void;
  "game:action": (input: GameActionInput, ack: (result: Ack) => void) => void;
  "audio:started": (input: AudioCommandInput, ack: (result: Ack) => void) => void;
  "audio:completed": (input: AudioCommandInput, ack: (result: Ack) => void) => void;
  "audio:failed": (input: AudioFailedInput, ack: (result: Ack) => void) => void;
}

export interface ServerToClientEvents {
  "room:snapshot": (snapshot: RoomSnapshot) => void;
  "player:joined": (event: PlayerEvent) => void;
  "player:left": (event: PlayerEvent) => void;
  "player:connection_changed": (event: PlayerEvent) => void;
  "game:stage_changed": (event: { roomCode: string; stage: PublicStage; revision: number }) => void;
  "game:action_accepted": (event: { actionId: string }) => void;
  "audio:play": (event: {
    cueId: AudioCueId;
    revision: number;
    sources?: { ogg: string; mp3: string };
    addressSource?: string;
  }) => void;
  "server:error": (error: CommandError) => void;
}

export interface InterServerEvents {}
export interface SocketData {
  roomCode?: string;
  token?: string;
}
