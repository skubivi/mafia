import { describe, expect, it } from "vitest";
import {
  completeVotes,
  createRoleDeck,
  determineWinner,
  mafiaCountFor,
  resolveMafiaKill,
  voteLeaders,
} from "./game-machine.js";

describe("role distribution", () => {
  it.each([
    [6, 1],
    [7, 2],
    [8, 2],
    [9, 3],
    [10, 3],
    [20, 8],
  ])("assigns %i players %i mafia roles", (players, mafia) => {
    expect(mafiaCountFor(players)).toBe(mafia);
    const deck = createRoleDeck(players);
    expect(deck).toHaveLength(players);
    expect(deck.filter((role) => role === "don")).toHaveLength(1);
    expect(deck.filter((role) => role === "commissioner")).toHaveLength(1);
    expect(deck.filter((role) => role === "mafia" || role === "don")).toHaveLength(
      mafia,
    );
  });
});

describe("winner", () => {
  it("awards the city when no mafia remain", () => {
    expect(
      determineWinner([
        { id: "c1", role: "citizen", alive: true },
        { id: "m1", role: "don", alive: false },
      ]),
    ).toBe("city");
  });

  it("awards mafia at parity", () => {
    expect(
      determineWinner([
        { id: "c1", role: "citizen", alive: true },
        { id: "m1", role: "don", alive: true },
      ]),
    ).toBe("mafia");
  });
});

describe("mafia resolution", () => {
  const players = [
    { id: "don", role: "don" as const, alive: true },
    { id: "m1", role: "mafia" as const, alive: true },
    { id: "m2", role: "mafia" as const, alive: true },
    { id: "c1", role: "citizen" as const, alive: true },
  ];

  it("prioritizes the don", () => {
    expect(
      resolveMafiaKill(
        players,
        new Map([
          ["don", "m1"],
          ["m1", "c1"],
          ["m2", "c1"],
        ]),
      ),
    ).toBe("m1");
  });

  it("uses ordinary-mafia majority without a don choice", () => {
    expect(
      resolveMafiaKill(
        players,
        new Map([
          ["m1", "c1"],
          ["m2", "c1"],
        ]),
      ),
    ).toBe("c1");
  });

  it("returns no kill on a tie", () => {
    expect(
      resolveMafiaKill(
        players,
        new Map([
          ["m1", "don"],
          ["m2", "c1"],
        ]),
      ),
    ).toBeUndefined();
  });
});

describe("voting", () => {
  it("uses the final candidate for missing votes", () => {
    const results = completeVotes(
      ["a", "b", "c"],
      ["x", "y"],
      new Map([["a", "x"]]),
    );
    expect(results).toEqual([
      { voterId: "a", targetId: "x", automatic: false },
      { voterId: "b", targetId: "y", automatic: true },
      { voterId: "c", targetId: "y", automatic: true },
    ]);
    expect(voteLeaders(results)).toEqual(["y"]);
  });

  it("returns every player sharing the maximum", () => {
    expect(
      voteLeaders([
        { voterId: "1", targetId: "x", automatic: false },
        { voterId: "2", targetId: "y", automatic: false },
        { voterId: "3", targetId: "x", automatic: false },
        { voterId: "4", targetId: "y", automatic: false },
        { voterId: "5", targetId: "z", automatic: false },
      ]),
    ).toEqual(["x", "y"]);
  });
});
