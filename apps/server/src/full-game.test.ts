import type { GameActionInput, Role } from "@mafia/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RoomStore,
  type Identity,
  type PlayerState,
  type RoomState,
} from "./room-store.js";

const actionId = () => crypto.randomUUID();
const socketId = () => crypto.randomUUID();
const TEST_VOICE_PACK_ID = "00000000-0000-4000-8000-000000000001";

type Scenario = {
  store: RoomStore;
  room: RoomState;
  host: Identity;
  identities: Identity[];
};

function createScenario(roles: Role[]): Scenario {
  const store = new RoomStore();
  const host = store.create("Хост", socketId(), actionId());
  const identities = [host];

  for (let index = 1; index < roles.length; index += 1) {
    identities.push(
      store.join(
        host.room.code,
        `Игрок ${index + 1}`,
        socketId(),
        actionId(),
      ),
    );
  }

  store.configure(host.room.code, host.player.token, actionId(), {
    speechSeconds: 15,
    voteSeconds: 10,
    playerOrder: identities.map(({ player }) => player.id),
  });
  host.room.voicePackId = TEST_VOICE_PACK_ID;
  store.deal(host.room.code, host.player.token, actionId());

  identities.forEach((identity, index) => {
    identity.player.role = roles[index]!;
  });

  store.begin(host.room.code, host.player.token, actionId());
  return { store, room: host.room, host, identities };
}

function act(
  scenario: Scenario,
  identity: Identity,
  action: GameActionInput["action"],
): void {
  scenario.store.acceptAction({
    actionId: actionId(),
    roomCode: scenario.room.code,
    token: identity.player.token,
    action,
  });
}

function finishCurrentSpeech(scenario: Scenario): void {
  act(scenario, scenario.host, { type: "finish_speech" });
}

function finishSpeechBlock(
  scenario: Scenario,
  stageType: "day_speech" | "defense_speech" | "last_words",
): void {
  let guard = 0;
  while (scenario.room.stage.type === stageType) {
    finishCurrentSpeech(scenario);
    guard += 1;
    if (guard > 30) throw new Error(`Speech loop is stuck at ${stageType}`);
  }
}

function completeAudio(scenario: Scenario, cueId: Parameters<RoomStore["audioCompleted"]>[2]): void {
  expect(scenario.room.pendingAudio?.cueId).toBe(cueId);
  scenario.store.audioCompleted(
    scenario.room.code,
    scenario.host.player.token,
    cueId,
    actionId(),
  );
}

function completeVictoryAudio(scenario: Scenario): void {
  const cueId = scenario.room.pendingAudio?.cueId;
  expect(["city_wins", "mafia_wins"]).toContain(cueId);
  completeAudio(scenario, cueId as "city_wins" | "mafia_wins");
}

function finishSleepAndWait(
  scenario: Scenario,
  cueId:
    | "city_falls_asleep"
    | "mafia_falls_asleep"
    | "don_falls_asleep"
    | "commissioner_falls_asleep",
): void {
  completeAudio(scenario, cueId);
  expect(scenario.room.stage.type).toBe("inter_role_delay");
  vi.advanceTimersByTime(5_000);
}

function byRole(scenario: Scenario, role: Role): Identity {
  const identity = scenario.identities.find(
    ({ player }) => player.role === role,
  );
  if (!identity) throw new Error(`Role ${role} is missing`);
  return identity;
}

function livingPlayers(scenario: Scenario): PlayerState[] {
  return scenario.identities
    .map(({ player }) => player)
    .filter((player) => player.alive);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("complete game scenarios", () => {
  it("plays a six-player game where the scheduled victim still checks and the city wins after the Don's last word", () => {
    vi.useFakeTimers();
    const scenario = createScenario([
      "citizen",
      "don",
      "citizen",
      "citizen",
      "citizen",
      "commissioner",
    ]);
    const don = byRole(scenario, "don");
    const commissioner = byRole(scenario, "commissioner");

    expect(scenario.room.stage).toMatchObject({
      type: "day_speech",
      day: 1,
    });
    finishSpeechBlock(scenario, "day_speech");

    finishSleepAndWait(scenario, "city_falls_asleep");
    expect(scenario.room.pendingAudio?.cueId).toBe("mafia_wakes_up");
    completeAudio(scenario, "mafia_wakes_up");
    act(scenario, don, {
      type: "mafia_kill",
      targetId: commissioner.player.id,
    });

    finishSleepAndWait(scenario, "mafia_falls_asleep");
    completeAudio(scenario, "don_wakes_up");
    act(scenario, don, {
      type: "don_check",
      targetId: commissioner.player.id,
    });
    expect(don.player.investigations.at(-1)?.result).toBe("commissioner");
    act(scenario, don, { type: "ack_result" });

    finishSleepAndWait(scenario, "don_falls_asleep");
    completeAudio(scenario, "commissioner_wakes_up");
    expect(commissioner.player.alive).toBe(true);
    act(scenario, commissioner, {
      type: "commissioner_check",
      targetId: don.player.id,
    });
    expect(commissioner.player.investigations.at(-1)?.result).toBe("mafia");
    act(scenario, commissioner, { type: "ack_result" });

    finishSleepAndWait(scenario, "commissioner_falls_asleep");
    completeAudio(scenario, "city_wakes_up");
    expect(commissioner.player).toMatchObject({
      alive: false,
      eliminationReason: "night",
    });
    expect(scenario.room.stage).toMatchObject({
      type: "last_words",
      speakerId: commissioner.player.id,
    });

    finishCurrentSpeech(scenario);
    expect(scenario.room.stage).toMatchObject({
      type: "day_speech",
      day: 2,
    });

    let nominated = false;
    while (scenario.room.stage.type === "day_speech") {
      const speaker = scenario.identities.find(
        ({ player }) => player.id === scenario.room.stage.speakerId,
      )!;
      if (!nominated && speaker.player.id !== don.player.id) {
        act(scenario, speaker, {
          type: "nominate",
          targetId: don.player.id,
        });
        nominated = true;
      }
      finishCurrentSpeech(scenario);
    }

    expect(scenario.room.stage).toMatchObject({
      type: "defense_speech",
      speakerId: don.player.id,
    });
    finishCurrentSpeech(scenario);
    expect(don.player.alive).toBe(false);
    expect(scenario.room.stage.type).toBe("last_words");
    expect(scenario.store.snapshot(scenario.room, scenario.host).revealedRoles)
      .toBeUndefined();

    finishCurrentSpeech(scenario);
    completeVictoryAudio(scenario);
    expect(scenario.room.stage).toMatchObject({
      type: "finished",
      winner: "city",
    });
    expect(
      scenario.store.snapshot(scenario.room, scenario.host).revealedRoles,
    ).toHaveLength(6);
  });

  it("plays a seven-player game with an odd first night, automatic votes, a second tie and a mafia victory", () => {
    vi.useFakeTimers();
    const scenario = createScenario([
      "citizen",
      "don",
      "mafia",
      "commissioner",
      "citizen",
      "citizen",
      "citizen",
    ]);
    const don = byRole(scenario, "don");
    const mafia = byRole(scenario, "mafia");
    const commissioner = byRole(scenario, "commissioner");

    finishSpeechBlock(scenario, "day_speech");
    finishSleepAndWait(scenario, "city_falls_asleep");
    expect(scenario.room.pendingAudio?.cueId).toBe("don_wakes_up");

    completeAudio(scenario, "don_wakes_up");
    act(scenario, don, {
      type: "don_check",
      targetId: commissioner.player.id,
    });
    act(scenario, don, { type: "ack_result" });
    finishSleepAndWait(scenario, "don_falls_asleep");

    completeAudio(scenario, "commissioner_wakes_up");
    act(scenario, commissioner, {
      type: "commissioner_check",
      targetId: don.player.id,
    });
    act(scenario, commissioner, { type: "ack_result" });
    finishSleepAndWait(scenario, "commissioner_falls_asleep");
    completeAudio(scenario, "city_wakes_up");
    expect(scenario.room.stage).toMatchObject({ type: "day_speech", day: 2 });
    expect(livingPlayers(scenario)).toHaveLength(7);

    finishSpeechBlock(scenario, "day_speech");
    finishSleepAndWait(scenario, "city_falls_asleep");
    completeAudio(scenario, "mafia_wakes_up");
    const firstVictim = scenario.identities[4]!;
    act(scenario, mafia, {
      type: "mafia_kill",
      targetId: scenario.identities[5]!.player.id,
    });
    act(scenario, don, {
      type: "mafia_kill",
      targetId: firstVictim.player.id,
    });

    finishSleepAndWait(scenario, "mafia_falls_asleep");
    completeAudio(scenario, "don_wakes_up");
    act(scenario, don, {
      type: "don_check",
      targetId: commissioner.player.id,
    });
    act(scenario, don, { type: "ack_result" });
    finishSleepAndWait(scenario, "don_falls_asleep");
    completeAudio(scenario, "commissioner_wakes_up");
    act(scenario, commissioner, {
      type: "commissioner_check",
      targetId: mafia.player.id,
    });
    act(scenario, commissioner, { type: "ack_result" });
    finishSleepAndWait(scenario, "commissioner_falls_asleep");
    completeAudio(scenario, "city_wakes_up");
    expect(firstVictim.player.alive).toBe(false);
    expect(scenario.identities[5]!.player.alive).toBe(true);
    finishCurrentSpeech(scenario);

    const candidates = [
      scenario.host,
      don,
      scenario.identities[5]!,
    ];
    let candidateIndex = 0;
    while (scenario.room.stage.type === "day_speech") {
      const speaker = scenario.identities.find(
        ({ player }) => player.id === scenario.room.stage.speakerId,
      )!;
      if (candidateIndex < candidates.length) {
        act(scenario, speaker, {
          type: "nominate",
          targetId: candidates[candidateIndex]!.player.id,
        });
        candidateIndex += 1;
      }
      finishCurrentSpeech(scenario);
    }

    expect(
      scenario.room.nominations.map(({ targetId }) => targetId),
    ).toEqual(candidates.map(({ player }) => player.id));
    finishSpeechBlock(scenario, "defense_speech");
    completeAudio(scenario, "voting_started");

    const voters = livingPlayers(scenario);
    act(scenario, { room: scenario.room, player: voters[0]! }, {
      type: "vote",
      targetId: candidates[0]!.player.id,
    });
    act(scenario, { room: scenario.room, player: voters[1]! }, {
      type: "vote",
      targetId: candidates[0]!.player.id,
    });
    act(scenario, { room: scenario.room, player: voters[2]! }, {
      type: "vote",
      targetId: candidates[1]!.player.id,
    });
    act(scenario, { room: scenario.room, player: voters[3]! }, {
      type: "vote",
      targetId: candidates[1]!.player.id,
    });
    vi.advanceTimersByTime(10_000);

    const firstVoteResults = scenario.room.lastVoteResults!;
    expect(
      candidates.map(
        ({ player }) =>
          firstVoteResults.filter(({ targetId }) => targetId === player.id)
            .length,
      ),
    ).toEqual([2, 2, 2]);
    expect(firstVoteResults.filter(({ automatic }) => automatic)).toHaveLength(
      2,
    );
    expect(
      firstVoteResults
        .filter(({ automatic }) => automatic)
        .every(({ targetId }) => targetId === candidates[2]!.player.id),
    ).toBe(true);
    expect(scenario.room.stage).toMatchObject({
      type: "defense_speech",
      voteRound: 2,
    });

    finishSpeechBlock(scenario, "defense_speech");
    completeAudio(scenario, "voting_started");
    const runoffTargets = [
      candidates[0]!.player.id,
      candidates[0]!.player.id,
      candidates[1]!.player.id,
      candidates[1]!.player.id,
      candidates[2]!.player.id,
      candidates[2]!.player.id,
    ];
    livingPlayers(scenario).forEach((player, index) => {
      act(
        scenario,
        { room: scenario.room, player },
        { type: "vote", targetId: runoffTargets[index]! },
      );
    });

    expect(scenario.room.stage.type).toBe("last_words");
    expect(scenario.room.lastWordsQueue).toEqual(
      candidates.map(({ player }) => player.id),
    );
    finishSpeechBlock(scenario, "last_words");

    expect(scenario.room.pendingAudio?.cueId).toBe("city_falls_asleep");
    finishSleepAndWait(scenario, "city_falls_asleep");
    completeAudio(scenario, "mafia_wakes_up");
    act(scenario, mafia, {
      type: "mafia_kill",
      targetId: commissioner.player.id,
    });
    finishSleepAndWait(scenario, "mafia_falls_asleep");

    completeAudio(scenario, "don_wakes_up");
    expect(scenario.room.stage.type).toBe("hidden_role_delay");
    expect(
      scenario.store.snapshot(scenario.room, scenario.host).stage.type,
    ).toBe("don_action");
    vi.advanceTimersByTime(25_000);
    finishSleepAndWait(scenario, "don_falls_asleep");

    completeAudio(scenario, "commissioner_wakes_up");
    expect(commissioner.player.alive).toBe(true);
    act(scenario, commissioner, {
      type: "commissioner_check",
      targetId: mafia.player.id,
    });
    act(scenario, commissioner, { type: "ack_result" });
    finishSleepAndWait(scenario, "commissioner_falls_asleep");
    completeAudio(scenario, "city_wakes_up");

    expect(scenario.room.stage).toMatchObject({
      type: "last_words",
      speakerId: commissioner.player.id,
    });
    expect(scenario.room.pendingWinner).toBe("mafia");
    finishCurrentSpeech(scenario);
    completeVictoryAudio(scenario);
    expect(scenario.room.stage).toMatchObject({
      type: "finished",
      winner: "mafia",
    });
  });

  it("recovers from audio and connection pauses, freezes the delay and lets the host exclude a disconnected Don", () => {
    vi.useFakeTimers();
    const scenario = createScenario([
      "citizen",
      "don",
      "commissioner",
      "citizen",
      "citizen",
      "citizen",
    ]);
    const don = byRole(scenario, "don");
    const disconnected = scenario.identities[3]!;

    scenario.store.disconnect(disconnected.player.socketId!);
    expect(scenario.room.stage).toMatchObject({
      type: "paused",
      pausedReason: "disconnect",
    });
    vi.advanceTimersByTime(60_000);
    expect(scenario.room.stage.type).toBe("paused");

    scenario.store.reconnect(
      scenario.room.code,
      disconnected.player.token,
      socketId(),
      actionId(),
    );
    expect(scenario.room.stage.type).toBe("day_speech");
    finishSpeechBlock(scenario, "day_speech");

    scenario.store.audioFailed(
      scenario.room.code,
      scenario.host.player.token,
      "city_falls_asleep",
      actionId(),
    );
    expect(scenario.room.stage).toMatchObject({
      type: "paused",
      pausedReason: "audio",
    });
    scenario.store.resume(
      scenario.room.code,
      scenario.host.player.token,
      actionId(),
    );
    expect(scenario.room.stage.type).toBe("inter_role_delay");

    vi.advanceTimersByTime(2_000);
    scenario.store.disconnect(disconnected.player.socketId!);
    vi.advanceTimersByTime(20_000);
    expect(scenario.room.stage.type).toBe("paused");
    expect(scenario.room.pendingAudio).toBeUndefined();

    scenario.store.reconnect(
      scenario.room.code,
      disconnected.player.token,
      socketId(),
      actionId(),
    );
    vi.advanceTimersByTime(2_999);
    expect(scenario.room.pendingAudio).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(scenario.room.pendingAudio?.cueId).toBe("mafia_wakes_up");

    completeAudio(scenario, "mafia_wakes_up");
    scenario.store.disconnect(don.player.socketId!);
    expect(scenario.room.stage).toMatchObject({
      type: "paused",
      pausedReason: "disconnect",
    });
    scenario.store.exclude(
      scenario.room.code,
      scenario.host.player.token,
      actionId(),
      don.player.id,
    );

    expect(don.player).toMatchObject({
      alive: false,
      eliminationReason: "disconnected",
    });
    completeVictoryAudio(scenario);
    expect(scenario.room.stage).toMatchObject({
      type: "finished",
      winner: "city",
    });
    expect(
      scenario.store.snapshot(scenario.room, scenario.host).revealedRoles,
    ).toHaveLength(6);
  });

  it("keeps an eliminated host in control and masks both dead special roles during a complete eight-player game", () => {
    vi.useFakeTimers();
    const scenario = createScenario([
      "commissioner",
      "don",
      "mafia",
      "citizen",
      "citizen",
      "citizen",
      "citizen",
      "citizen",
    ]);
    const commissionerHost = scenario.host;
    const don = byRole(scenario, "don");
    const mafia = byRole(scenario, "mafia");
    const excludedCitizen = scenario.identities[4]!;

    finishSpeechBlock(scenario, "day_speech");
    finishSleepAndWait(scenario, "city_falls_asleep");
    completeAudio(scenario, "mafia_wakes_up");
    act(scenario, mafia, {
      type: "mafia_kill",
      targetId: scenario.identities[5]!.player.id,
    });
    act(scenario, don, {
      type: "mafia_kill",
      targetId: commissionerHost.player.id,
    });
    finishSleepAndWait(scenario, "mafia_falls_asleep");

    completeAudio(scenario, "don_wakes_up");
    act(scenario, don, {
      type: "don_check",
      targetId: commissionerHost.player.id,
    });
    act(scenario, don, { type: "ack_result" });
    finishSleepAndWait(scenario, "don_falls_asleep");
    completeAudio(scenario, "commissioner_wakes_up");
    act(scenario, commissionerHost, {
      type: "commissioner_check",
      targetId: don.player.id,
    });
    act(scenario, commissionerHost, { type: "ack_result" });
    finishSleepAndWait(scenario, "commissioner_falls_asleep");
    completeAudio(scenario, "city_wakes_up");

    expect(commissionerHost.player.alive).toBe(false);
    expect(commissionerHost.player.investigations.at(-1)?.result).toBe("mafia");
    finishCurrentSpeech(scenario);
    expect(scenario.store.snapshot(scenario.room, commissionerHost).viewer)
      .toMatchObject({ isHost: true, alive: false });

    let donNominated = false;
    while (scenario.room.stage.type === "day_speech") {
      const speaker = scenario.identities.find(
        ({ player }) => player.id === scenario.room.stage.speakerId,
      )!;
      if (!donNominated && speaker.player.id !== don.player.id) {
        act(scenario, speaker, {
          type: "nominate",
          targetId: don.player.id,
        });
        donNominated = true;
      }
      if (speaker.player.id === excludedCitizen.player.id) {
        scenario.store.disconnect(excludedCitizen.player.socketId!);
        expect(scenario.room.stage.type).toBe("paused");
        scenario.store.exclude(
          scenario.room.code,
          commissionerHost.player.token,
          actionId(),
          excludedCitizen.player.id,
        );
        expect(excludedCitizen.player).toMatchObject({
          alive: false,
          eliminationReason: "disconnected",
        });
      } else {
        finishCurrentSpeech(scenario);
      }
    }

    expect(scenario.room.stage).toMatchObject({
      type: "defense_speech",
      speakerId: don.player.id,
    });
    finishCurrentSpeech(scenario);
    expect(don.player.alive).toBe(false);
    finishCurrentSpeech(scenario);

    finishSleepAndWait(scenario, "city_falls_asleep");
    completeAudio(scenario, "mafia_wakes_up");
    const secondVictim = scenario.identities[6]!;
    act(scenario, mafia, {
      type: "mafia_kill",
      targetId: secondVictim.player.id,
    });
    finishSleepAndWait(scenario, "mafia_falls_asleep");

    completeAudio(scenario, "don_wakes_up");
    expect(scenario.room.stage.type).toBe("hidden_role_delay");
    expect(
      scenario.store.snapshot(scenario.room, commissionerHost).stage.type,
    ).toBe("don_action");
    vi.advanceTimersByTime(25_000);
    expect(scenario.room.pendingAudio?.cueId).toBe("don_falls_asleep");
    completeAudio(scenario, "don_falls_asleep");

    vi.advanceTimersByTime(2_000);
    scenario.store.disconnect(commissionerHost.player.socketId!);
    expect(scenario.room.stage.type).toBe("paused");
    vi.advanceTimersByTime(20_000);
    expect(scenario.room.pendingAudio).toBeUndefined();
    scenario.store.reconnect(
      scenario.room.code,
      commissionerHost.player.token,
      socketId(),
      actionId(),
    );
    vi.advanceTimersByTime(2_999);
    expect(scenario.room.pendingAudio).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(scenario.room.pendingAudio?.cueId).toBe("commissioner_wakes_up");

    completeAudio(scenario, "commissioner_wakes_up");
    expect(scenario.room.stage.type).toBe("hidden_role_delay");
    expect(
      scenario.store.snapshot(scenario.room, commissionerHost).stage.type,
    ).toBe("commissioner_action");
    expect(
      scenario.store.snapshot(scenario.room, mafia).stage.type,
    ).toBe("commissioner_action");
    vi.advanceTimersByTime(25_000);
    finishSleepAndWait(scenario, "commissioner_falls_asleep");
    completeAudio(scenario, "city_wakes_up");
    expect(secondVictim.player.alive).toBe(false);
    finishCurrentSpeech(scenario);

    let mafiaNominated = false;
    while (scenario.room.stage.type === "day_speech") {
      const speaker = scenario.identities.find(
        ({ player }) => player.id === scenario.room.stage.speakerId,
      )!;
      if (!mafiaNominated && speaker.player.id !== mafia.player.id) {
        act(scenario, speaker, {
          type: "nominate",
          targetId: mafia.player.id,
        });
        mafiaNominated = true;
      }
      finishCurrentSpeech(scenario);
    }
    finishCurrentSpeech(scenario);
    expect(scenario.room.stage.type).toBe("last_words");
    finishCurrentSpeech(scenario);
    completeVictoryAudio(scenario);

    expect(scenario.room.stage).toMatchObject({
      type: "finished",
      winner: "city",
    });
    expect(
      scenario.store.snapshot(scenario.room, commissionerHost).revealedRoles,
    ).toHaveLength(8);
  });
});
