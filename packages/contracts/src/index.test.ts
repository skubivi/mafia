import { describe, expect, it } from "vitest";
import {
  configureGameSchema,
  createRoomSchema,
  gameActionSchema,
  hostCommandSchema,
  roomCodeSchema,
  roomSnapshotSchema,
} from "./index.js";

describe("contracts", () => {
  it("normalizes room codes", () => {
    expect(roomCodeSchema.parse(" abc234 ")).toBe("ABC234");
  });

  it("requires a host player name", () => {
    expect(
      createRoomSchema.safeParse({ actionId: crypto.randomUUID() }).success,
    ).toBe(false);
  });

  it("validates five-second configuration steps", () => {
    const base = {
      actionId: crypto.randomUUID(),
      roomCode: "ABC234",
      token: "a".repeat(24),
      config: {
        speechSeconds: 60,
        voteSeconds: 30,
        playerOrder: ["1", "2", "3", "4", "5", "6"],
      },
    };
    expect(configureGameSchema.safeParse(base).success).toBe(true);
    expect(
      configureGameSchema.safeParse({
        ...base,
        config: { ...base.config, speechSeconds: 61 },
      }).success,
    ).toBe(false);
  });

  it("accepts discriminated game actions", () => {
    expect(
      gameActionSchema.safeParse({
        actionId: crypto.randomUUID(),
        roomCode: "ABC234",
        token: "a".repeat(24),
        action: { type: "vote", targetId: "player-1" },
      }).success,
    ).toBe(true);
  });

  it("validates protected host commands used to reset a game", () => {
    const command = {
      actionId: crypto.randomUUID(),
      roomCode: "ABC234",
      token: "a".repeat(24),
    };
    expect(hostCommandSchema.safeParse(command).success).toBe(true);
    expect(hostCommandSchema.safeParse({ ...command, token: "" }).success).toBe(false);
  });

  it("validates a private player snapshot", () => {
    expect(
      roomSnapshotSchema.safeParse({
        roomCode: "ABC234",
        revision: 1,
        config: {
          speechSeconds: 60,
          voteSeconds: 30,
          playerOrder: ["1", "2", "3", "4", "5", "6"],
        },
        stage: { type: "role_reveal", day: 0, night: 0 },
        players: [
          {
            id: "1",
            name: "Хост",
            connected: true,
            alive: true,
            isHost: true,
            orderIndex: 0,
          },
        ],
        viewer: {
          playerId: "1",
          name: "Хост",
          isHost: true,
          alive: true,
          role: "citizen",
          roleReady: false,
          investigations: [],
        },
        availableActions: [{ type: "role_ready" }],
        nominations: [],
        readyCount: 0,
      }).success,
    ).toBe(true);
  });
});
