import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AudioStorage } from "./audio-storage.js";

const directories: string[] = [];

function wav(seconds = 0.5): Buffer {
  const samples = Math.round(24_000 * seconds);
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(24_000, 24);
  buffer.writeUInt32LE(48_000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples * 2, 40);
  return buffer;
}

function storage(): AudioStorage {
  const directory = mkdtempSync(join(tmpdir(), "mafia-audio-"));
  directories.push(directory);
  return new AudioStorage(directory);
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("AudioStorage accounts", () => {
  it("creates, authenticates and atomically replaces an address", () => {
    const audio = storage();
    const playerId = "00000000-0000-4000-8000-000000000001";
    const token = "a".repeat(64);
    const first = audio.upsertAddress(playerId, token, wav());
    expect(audio.verifyAccount(playerId, token, first)).toBe(true);
    expect(audio.verifyAccount(playerId, "b".repeat(64), first)).toBe(false);

    const second = audio.upsertAddress(playerId, token, wav(0.6));
    expect(second).not.toBe(first);
    expect(audio.getAddressPath(first)).toBeUndefined();
    expect(audio.getAddressPath(second)).toBeDefined();

    const index = JSON.parse(readFileSync(join(audio.root, "accounts.json"), "utf8"));
    expect(index[playerId].addressId).toBe(second);
    expect(index[playerId].tokenHash).not.toContain(token);
  });

  it("rejects malformed and overlong recordings", () => {
    const audio = storage();
    const id = "00000000-0000-4000-8000-000000000002";
    expect(() => audio.upsertAddress(id, "a".repeat(64), Buffer.from("not wav"))).toThrow();
    expect(() => audio.upsertAddress(id, "a".repeat(64), wav(3.1))).toThrow();
  });

  it("creates and restores a complete backup", async () => {
    const audio = storage();
    const playerId = "00000000-0000-4000-8000-000000000003";
    const token = "c".repeat(64);
    const originalAddress = audio.upsertAddress(playerId, token, wav());
    const archive = await audio.createBackup();

    const replacement = audio.upsertAddress(playerId, token, wav(0.7));
    expect(replacement).not.toBe(originalAddress);
    await audio.restoreBackup(archive);

    expect(audio.verifyAccount(playerId, token, originalAddress)).toBe(true);
    expect(audio.getAddressPath(replacement)).toBeUndefined();
  });

  it("does not replace storage with an unrelated archive", async () => {
    const audio = storage();
    await expect(audio.restoreBackup(Buffer.from("not an archive"))).rejects.toThrow();
  });
});
