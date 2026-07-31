import { afterEach, describe, expect, it, vi } from "vitest";
import { FINISHED_ROOM_TTL_MS, RoomStore, type RoomState } from "./room-store.js";

const actionId = () => crypto.randomUUID();
const socketId = () => crypto.randomUUID();
const TEST_VOICE_PACK_ID = "00000000-0000-4000-8000-000000000001";

function setupRoom(store = new RoomStore()) {
  const host = store.create("Хост", socketId(), actionId());
  const identities = [host];
  for (const name of ["Анна", "Борис", "Вера", "Глеб", "Даша"]) {
    identities.push(store.join(host.room.code, name, socketId(), actionId()));
  }
  store.configure(
    host.room.code,
    host.player.token,
    actionId(),
    {
      speechSeconds: 60,
      voteSeconds: 30,
      playerOrder: identities.map((identity) => identity.player.id),
    },
  );
  host.room.voicePackId = TEST_VOICE_PACK_ID;
  return { store, room: host.room, host, identities };
}

function dealAndBegin() {
  const setup = setupRoom();
  setup.store.deal(
    setup.room.code,
    setup.host.player.token,
    actionId(),
  );
  setup.store.begin(
    setup.room.code,
    setup.host.player.token,
    actionId(),
  );
  return setup;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("admin test game", () => {
  it("fills an empty room and exposes private actions only to the host", () => {
    const store = new RoomStore();
    const host = store.create("Администратор", socketId(), actionId());

    store.fillTestPlayers(host.room.code, host.player.token, actionId(), 6);
    host.room.voicePackId = TEST_VOICE_PACK_ID;
    expect(host.room.players.size).toBe(6);
    expect(host.room.testMode).toBe(true);

    store.deal(host.room.code, host.player.token, actionId());
    const hostSnapshot = store.snapshot(host.room, host);
    expect(hostSnapshot.testViews).toHaveLength(6);
    expect(hostSnapshot.testViews?.every((view) =>
      view.availableActions.some((action) => action.type === "role_ready"),
    )).toBe(true);
    expect(hostSnapshot.testViews?.every((view) => view.viewer.role)).toBe(true);

    const virtual = store.identities(host.room)[1]!;
    expect(store.snapshot(host.room, virtual).testViews).toBeUndefined();
    store.acceptTestAction(
      host.room.code,
      host.player.token,
      virtual.player.id,
      actionId(),
      { type: "role_ready" },
    );
    expect(virtual.player.roleReady).toBe(true);
  });
});

describe("RoomStore identities", () => {
  it("does not deal roles until a voice pack is selected", () => {
    const store = new RoomStore();
    const host = store.create("Host", socketId(), actionId());
    store.fillTestPlayers(host.room.code, host.player.token, actionId(), 6);

    expect(() =>
      store.deal(host.room.code, host.player.token, actionId()),
    ).toThrow("Сначала выберите голосовой пак");
  });

  it("creates the host as the first ordinary player", () => {
    const store = new RoomStore();
    const host = store.create("Хост", socketId(), actionId());
    expect(host.room.players.size).toBe(1);
    expect(host.room.hostPlayerId).toBe(host.player.id);
    expect(host.player.alive).toBe(true);
    expect(host.room.config.playerOrder).toEqual([host.player.id]);
  });

  it("reconnects without duplicating a player", () => {
    const store = new RoomStore();
    const host = store.create("Хост", socketId(), actionId());
    const player = store.join(host.room.code, "Анна", socketId(), actionId());
    const originalSize = host.room.players.size;
    store.disconnect(player.player.socketId!);
    store.reconnect(
      host.room.code,
      player.player.token,
      socketId(),
      actionId(),
    );
    expect(host.room.players.size).toBe(originalSize);
    expect(player.player.connected).toBe(true);
  });

  it("never exposes another player's role in a snapshot", () => {
    const { store, room, host, identities } = setupRoom();
    room.stage = { type: "role_reveal", day: 0, night: 0 };
    host.player.role = "citizen";
    identities[1]!.player.role = "mafia";
    const snapshot = store.snapshot(room, host);
    expect(snapshot.viewer.role).toBe("citizen");
    expect(snapshot.players.every((player) => !("role" in player))).toBe(true);
    expect(snapshot.revealedRoles).toBeUndefined();
    expect(snapshot.viewer.mafiaTeam).toBeUndefined();
  });
});

describe("day flow", () => {
  it("does not offer nominations on the first day", () => {
    const { store, room, host } = dealAndBegin();
    expect(room.stage).toMatchObject({
      type: "day_speech",
      day: 1,
      speakerId: host.player.id,
    });
    const actions = store.snapshot(room, host).availableActions;
    expect(actions.map((action) => action.type)).toContain("finish_speech");
    expect(actions.map((action) => action.type)).not.toContain("nominate");
  });

  it("moves from the first day directly to city sleep", () => {
    const { store, room, host } = dealAndBegin();
    for (let index = 0; index < 6; index += 1) {
      store.acceptAction({
        actionId: actionId(),
        roomCode: room.code,
        token: host.player.token,
        action: { type: "finish_speech" },
      });
    }
    expect(room.pendingAudio?.cueId).toBe("city_falls_asleep");
    expect(room.nightNumber).toBe(1);
  });
});

describe("night flow", () => {
  it("waits five seconds between city sleep and the next role", () => {
    vi.useFakeTimers();
    const { store, room, host } = dealAndBegin();
    for (let index = 0; index < 6; index += 1) {
      store.acceptAction({
        actionId: actionId(),
        roomCode: room.code,
        token: host.player.token,
        action: { type: "finish_speech" },
      });
    }
    store.audioCompleted(
      room.code,
      host.player.token,
      "city_falls_asleep",
      actionId(),
    );
    expect(room.stage.type).toBe("inter_role_delay");
    vi.advanceTimersByTime(4_999);
    expect(room.pendingAudio).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(room.pendingAudio?.cueId).toBe("mafia_wakes_up");
  });

  it("skips the mafia phase on the first night of an odd game", () => {
    vi.useFakeTimers();
    const setup = setupRoom();
    const seventh = setup.store.join(
      setup.room.code,
      "Егор",
      socketId(),
      actionId(),
    );
    setup.store.configure(
      setup.room.code,
      setup.host.player.token,
      actionId(),
      {
        speechSeconds: 60,
        voteSeconds: 30,
        playerOrder: setup.room.config.playerOrder,
      },
    );
    setup.store.deal(
      setup.room.code,
      setup.host.player.token,
      actionId(),
    );
    setup.store.begin(
      setup.room.code,
      setup.host.player.token,
      actionId(),
    );
    for (let index = 0; index < 7; index += 1) {
      setup.store.acceptAction({
        actionId: actionId(),
        roomCode: setup.room.code,
        token: setup.host.player.token,
        action: { type: "finish_speech" },
      });
    }
    setup.store.audioCompleted(
      setup.room.code,
      setup.host.player.token,
      "city_falls_asleep",
      actionId(),
    );
    vi.advanceTimersByTime(5_000);
    expect(setup.room.pendingAudio?.cueId).toBe("don_wakes_up");
  });

  it("masks an eliminated don with a private 10–25 second delay", () => {
    vi.useFakeTimers();
    const { store, room, host, identities } = setupRoom();
    room.stage = { type: "night_audio", day: 2, night: 1 };
    room.dayNumber = 2;
    room.nightNumber = 1;
    for (const identity of identities) {
      identity.player.role = "citizen";
    }
    identities[1]!.player.role = "don";
    identities[1]!.player.alive = false;
    room.pendingAudio = {
      cueId: "don_wakes_up",
      status: "playing",
      next: "begin_don",
      dispatched: true,
    };

    store.audioCompleted(
      room.code,
      host.player.token,
      "don_wakes_up",
      actionId(),
    );
    expect(room.stage.type).toBe("hidden_role_delay");
    expect(store.snapshot(room, host).stage.type).toBe("don_action");
    vi.advanceTimersByTime(9_999);
    expect(room.pendingAudio).toBeUndefined();
    vi.advanceTimersByTime(15_001);
    expect(room.pendingAudio?.cueId).toBe("don_falls_asleep");
  });

  it("keeps commissioner results private", () => {
    const { store, room, identities } = setupRoom();
    const commissioner = identities[1]!;
    const don = identities[2]!;
    commissioner.player.role = "commissioner";
    don.player.role = "don";
    room.dayNumber = 2;
    room.nightNumber = 1;
    room.stage = { type: "commissioner_action", day: 2, night: 1 };

    store.acceptAction({
      actionId: actionId(),
      roomCode: room.code,
      token: commissioner.player.token,
      action: { type: "commissioner_check", targetId: don.player.id },
    });

    expect(
      store.snapshot(room, commissioner).viewer.investigations.at(-1),
    ).toMatchObject({ targetId: don.player.id, result: "mafia" });
    expect(store.snapshot(room, identities[3]!).viewer.investigations).toEqual([]);
    expect(store.snapshot(room, commissioner).stage.type).toBe(
      "commissioner_action",
    );
  });
});

describe("pause and cleanup", () => {
  it("pauses for a disconnected living player and resumes on reconnect", () => {
    vi.useFakeTimers();
    const { store, room, identities } = dealAndBegin();
    const player = identities[1]!.player;
    const originalStage = room.stage.type;
    store.disconnect(player.socketId!);
    expect(room.stage).toMatchObject({
      type: "paused",
      pausedReason: "disconnect",
    });
    store.reconnect(room.code, player.token, socketId(), actionId());
    expect(room.stage.type).toBe(originalStage);
    expect(room.timer).toBeDefined();
  });

  it("pauses when the eliminated host disconnects and restores admin control", () => {
    vi.useFakeTimers();
    const { store, room, host } = dealAndBegin();
    host.player.alive = false;
    host.player.eliminationReason = "vote";
    const originalStage = room.stage.type;

    store.disconnect(host.player.socketId!);

    expect(room.stage).toMatchObject({
      type: "paused",
      pausedReason: "disconnect",
      disconnectedPlayerIds: [host.player.id],
    });

    const reconnected = store.reconnect(
      room.code,
      host.player.token,
      socketId(),
      actionId(),
    );

    expect(room.stage.type).toBe(originalStage);
    expect(store.snapshot(room, reconnected).viewer.isHost).toBe(true);
  });

  it("removes a finished room after its TTL", () => {
    const store = new RoomStore();
    const host = store.create("Хост", socketId(), actionId());
    store.stop(host.room.code, host.player.token, actionId());
    const finishedAt = host.room.finishedAt!;
    expect(store.cleanup(finishedAt + FINISHED_ROOM_TTL_MS + 1)).toBe(1);
  });

  it("resets a finished room while preserving its real players and settings", () => {
    const { store, room, host, identities } = setupRoom();
    store.deal(room.code, host.player.token, actionId());
    const originalTokens = identities.map(({ player }) => player.token);
    room.nominations.push({ nominatorId: identities[0]!.player.id, targetId: identities[1]!.player.id });
    room.votes.set(identities[0]!.player.id, identities[1]!.player.id);
    store.stop(room.code, host.player.token, actionId());
    expect(() =>
      store.reset(room.code, identities[1]!.player.token, actionId()),
    ).toThrow("Команда доступна только хосту");

    store.reset(room.code, host.player.token, actionId());

    expect(room.stage.type).toBe("lobby");
    expect(room.voicePackId).toBe(TEST_VOICE_PACK_ID);
    expect([...room.players.values()].map((player) => player.token)).toEqual(originalTokens);
    expect([...room.players.values()].every((player) =>
      player.alive && !player.role && !player.roleReady && player.investigations.length === 0
    )).toBe(true);
    expect(room.nominations).toEqual([]);
    expect(room.votes.size).toBe(0);
    expect(room.finishedAt).toBeUndefined();
    expect(() => store.deal(room.code, host.player.token, actionId())).not.toThrow();
  });

  it("rejects reset before finish and keeps a dead mafia player's team private", () => {
    const { store, room, host, identities } = setupRoom();
    expect(() => store.reset(room.code, host.player.token, actionId())).toThrow(
      "Команда недоступна на текущем этапе",
    );
    identities.forEach(({ player }) => {
      player.role = "citizen";
    });
    identities[1]!.player.role = "don";
    identities[2]!.player.role = "mafia";
    identities[1]!.player.alive = false;
    room.stage = { type: "day_speech", day: 2, night: 1, speakerId: host.player.id };

    const mafiaView = store.snapshot(room, identities[1]!);
    const citizenView = store.snapshot(room, identities[3]!);
    expect(mafiaView.viewer.mafiaTeam).toHaveLength(2);
    expect(citizenView.viewer.mafiaTeam).toBeUndefined();
    expect(citizenView.players.every((player) => !("role" in player))).toBe(true);
  });

  it("lets the host eliminate a disconnected player and checks victory", () => {
    const { store, room, host, identities } = setupRoom();
    for (const identity of identities) {
      identity.player.role = "citizen";
    }
    const don = identities[1]!.player;
    don.role = "don";
    room.stage = { type: "day_speech", day: 2, night: 1, speakerId: host.player.id };
    room.dayNumber = 2;
    room.nightNumber = 1;
    store.disconnect(don.socketId!);

    store.exclude(room.code, host.player.token, actionId(), don.id);

    expect(don).toMatchObject({
      alive: false,
      eliminationReason: "disconnected",
    });
    expect(room.pendingAudio?.cueId).toBe("city_wins");
    store.audioCompleted(
      room.code,
      host.player.token,
      "city_wins",
      actionId(),
    );
    expect(room.stage).toMatchObject({ type: "finished", winner: "city" });
    expect(store.snapshot(room, host).revealedRoles).toHaveLength(6);
  });
});
