import { randomInt } from "node:crypto";
import type { Role, VoteResult, Winner } from "@mafia/contracts";
import { MIN_PLAYERS } from "@mafia/contracts";
import { AppError } from "./errors.js";

export type RolePlayer = {
  id: string;
  role?: Role;
  alive: boolean;
};

export function mafiaCountFor(playerCount: number): number {
  if (playerCount < MIN_PLAYERS) {
    throw new AppError("INVALID_STATE", "Для запуска нужно минимум 6 игроков");
  }
  return Math.floor((playerCount - 3) / 2);
}

export function createRoleDeck(playerCount: number): Role[] {
  const mafiaCount = mafiaCountFor(playerCount);
  const deck: Role[] = ["don", "commissioner"];
  for (let index = 1; index < mafiaCount; index += 1) deck.push("mafia");
  while (deck.length < playerCount) deck.push("citizen");
  return deck;
}

export function secureShuffle<T>(values: readonly T[]): T[] {
  const shuffled = [...values];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1);
    [shuffled[index], shuffled[swapIndex]] = [
      shuffled[swapIndex]!,
      shuffled[index]!,
    ];
  }
  return shuffled;
}

export function determineWinner(players: readonly RolePlayer[]): Winner | undefined {
  const alive = players.filter((player) => player.alive);
  const mafia = alive.filter(
    (player) => player.role === "mafia" || player.role === "don",
  ).length;
  const city = alive.length - mafia;
  if (mafia === 0) return "city";
  if (mafia >= city) return "mafia";
  return undefined;
}

export function resolveMafiaKill(
  players: readonly RolePlayer[],
  choices: ReadonlyMap<string, string>,
): string | undefined {
  const livingDon = players.find(
    (player) => player.alive && player.role === "don",
  );
  if (livingDon) {
    const donChoice = choices.get(livingDon.id);
    if (donChoice) return donChoice;
  }

  const counts = new Map<string, number>();
  for (const player of players) {
    if (!player.alive || player.role !== "mafia") continue;
    const target = choices.get(player.id);
    if (target) counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  if (counts.size === 0) return undefined;
  const maximum = Math.max(...counts.values());
  const leaders = [...counts]
    .filter(([, count]) => count === maximum)
    .map(([target]) => target);
  return leaders.length === 1 ? leaders[0] : undefined;
}

export function completeVotes(
  voterIds: readonly string[],
  candidates: readonly string[],
  submitted: ReadonlyMap<string, string>,
): VoteResult[] {
  const fallback = candidates.at(-1);
  if (!fallback) return [];
  return voterIds.map((voterId) => ({
    voterId,
    targetId: submitted.get(voterId) ?? fallback,
    automatic: !submitted.has(voterId),
  }));
}

export function voteLeaders(results: readonly VoteResult[]): string[] {
  const counts = new Map<string, number>();
  for (const result of results) {
    counts.set(result.targetId, (counts.get(result.targetId) ?? 0) + 1);
  }
  if (counts.size === 0) return [];
  const maximum = Math.max(...counts.values());
  return [...counts]
    .filter(([, count]) => count === maximum)
    .map(([target]) => target);
}
