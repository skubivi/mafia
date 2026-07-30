import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

export const VOICE_CUES = [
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
] as const;

export type VoiceCueId = (typeof VOICE_CUES)[number];
export type VoicePack = {
  id: string;
  name: string;
  status: "draft" | "published";
  cues: Partial<Record<VoiceCueId, true>>;
  createdAt: number;
};
type AccountRecord = {
  tokenHash: string;
  addressId: string;
  lastUsedAt: number;
};

const MAX_ADDRESS_BYTES = 160 * 1024;
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const ADDRESS_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

export class AudioStorage {
  readonly root: string;
  private readonly accountsFile: string;
  private readonly packsFile: string;
  private accounts: Record<string, AccountRecord>;
  private packs: VoicePack[];
  private maintenance = false;
  private activeConversions = new Set<Promise<void>>();

  constructor(root = process.env.AUDIO_DATA_DIR ?? join(process.cwd(), "data")) {
    this.root = root;
    this.accountsFile = join(root, "accounts.json");
    this.packsFile = join(root, "voice-packs.json");
    mkdirSync(join(root, "addresses"), { recursive: true });
    mkdirSync(join(root, "packs"), { recursive: true });
    mkdirSync(join(root, "tmp"), { recursive: true });
    const marker = join(root, "backup-version.json");
    if (!existsSync(marker)) writeFileSync(marker, JSON.stringify({ product: "mafia-host", version: 1 }));
    this.accounts = this.readJson(this.accountsFile, {});
    this.packs = this.readJson(this.packsFile, []);
  }

  listPacks(): VoicePack[] {
    return this.packs
      .filter((pack) => pack.status === "published")
      .map((pack) => ({ ...pack, cues: { ...pack.cues } }));
  }

  getPack(id: string): VoicePack | undefined {
    return this.packs.find((pack) => pack.id === id);
  }

  hasPublishedPack(id: string): boolean {
    return this.packs.some((pack) => pack.id === id && pack.status === "published");
  }

  createPack(name: string): VoicePack {
    if (this.maintenance) throw new Error("Хранилище занято резервным копированием");
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80) throw new Error("Некорректное название пака");
    if (this.packs.some((pack) => pack.name.toLocaleLowerCase("ru") === trimmed.toLocaleLowerCase("ru"))) {
      throw new Error("Пак с таким названием уже существует");
    }
    const pack: VoicePack = {
      id: randomUUID(),
      name: trimmed,
      status: "draft",
      cues: {},
      createdAt: Date.now(),
    };
    mkdirSync(join(this.root, "packs", pack.id), { recursive: true });
    this.packs.push(pack);
    this.savePacks();
    return pack;
  }

  async uploadCue(packId: string, cueId: string, bytes: Buffer): Promise<void> {
    if (this.maintenance) throw new Error("Хранилище занято резервным копированием");
    const job = this.uploadCueInternal(packId, cueId, bytes);
    this.activeConversions.add(job);
    try {
      await job;
    } finally {
      this.activeConversions.delete(job);
    }
  }

  private async uploadCueInternal(packId: string, cueId: string, bytes: Buffer): Promise<void> {
    const pack = this.packs.find((item) => item.id === packId && item.status === "draft");
    if (!pack || !VOICE_CUES.includes(cueId as VoiceCueId)) throw new Error("Черновик или реплика не найдены");
    if (!bytes.length || bytes.length > MAX_SOURCE_BYTES) throw new Error("Файл должен быть не больше 10 МБ");
    const cue = cueId as VoiceCueId;
    const temp = join(this.root, "tmp", `${randomUUID()}.source`);
    const outputDir = join(this.root, "packs", packId);
    writeFileSync(temp, bytes);
    try {
      await this.probe(temp);
      await this.convert(temp, join(outputDir, `${cue}.ogg`), "ogg");
      await this.convert(temp, join(outputDir, `${cue}.mp3`), "mp3");
      pack.cues[cue] = true;
      this.savePacks();
    } catch (error) {
      rmSync(join(outputDir, `${cue}.ogg`), { force: true });
      rmSync(join(outputDir, `${cue}.mp3`), { force: true });
      delete pack.cues[cue];
      this.savePacks();
      throw error;
    } finally {
      rmSync(temp, { force: true });
    }
  }

  publishPack(packId: string): VoicePack {
    if (this.maintenance) throw new Error("Хранилище занято резервным копированием");
    const pack = this.packs.find((item) => item.id === packId && item.status === "draft");
    if (!pack || VOICE_CUES.some((cue) => !pack.cues[cue])) throw new Error("Загрузите все 14 реплик");
    pack.status = "published";
    this.savePacks();
    return pack;
  }

  deletePack(packId: string): void {
    if (this.maintenance) throw new Error("Хранилище занято резервным копированием");
    const index = this.packs.findIndex((pack) => pack.id === packId);
    if (index < 0) throw new Error("Пак не найден");
    this.packs.splice(index, 1);
    rmSync(join(this.root, "packs", packId), { recursive: true, force: true });
    this.savePacks();
  }

  upsertAddress(playerId: string, token: string, wav: Buffer): string {
    if (this.maintenance) throw new Error("Хранилище занято резервным копированием");
    if (!/^[0-9a-f-]{36}$/i.test(playerId) || token.length < 32) throw new Error("Некорректный аккаунт");
    this.validateWav(wav);
    const current = this.accounts[playerId];
    if (current && !this.matchesToken(current.tokenHash, token)) throw new Error("Неверный секрет аккаунта");
    const addressId = randomUUID();
    const path = join(this.root, "addresses", `${addressId}.wav`);
    writeFileSync(path, wav);
    this.accounts[playerId] = {
      tokenHash: current?.tokenHash ?? this.hashToken(token),
      addressId,
      lastUsedAt: Date.now(),
    };
    this.atomicJson(this.accountsFile, this.accounts);
    if (current) rmSync(join(this.root, "addresses", `${current.addressId}.wav`), { force: true });
    return addressId;
  }

  verifyAccount(playerId: string, token: string, addressId: string): boolean {
    const account = this.accounts[playerId];
    if (!account || account.addressId !== addressId || !this.matchesToken(account.tokenHash, token)) return false;
    if (!existsSync(join(this.root, "addresses", `${addressId}.wav`))) return false;
    if (!this.maintenance) {
      account.lastUsedAt = Date.now();
      this.atomicJson(this.accountsFile, this.accounts);
    }
    return true;
  }

  addressExists(playerId: string, token: string, addressId: string): boolean {
    return this.verifyAccount(playerId, token, addressId);
  }

  getAddressPath(addressId: string): string | undefined {
    const path = join(this.root, "addresses", `${addressId}.wav`);
    return existsSync(path) ? path : undefined;
  }

  cleanup(now = Date.now()): void {
    if (this.maintenance) return;
    for (const [playerId, account] of Object.entries(this.accounts)) {
      if (now - account.lastUsedAt <= ADDRESS_TTL_MS) continue;
      rmSync(join(this.root, "addresses", `${account.addressId}.wav`), { force: true });
      delete this.accounts[playerId];
    }
    this.atomicJson(this.accountsFile, this.accounts);
    for (const pack of [...this.packs]) {
      if (pack.status === "draft" && now - pack.createdAt > DRAFT_TTL_MS) this.deletePack(pack.id);
    }
  }

  async createBackup(): Promise<Buffer> {
    if (this.maintenance) throw new Error("Другая операция с архивом уже выполняется");
    this.maintenance = true;
    try {
      await Promise.allSettled([...this.activeConversions]);
      return await this.runCapture("tar", ["-czf", "-", "-C", this.root, "."]);
    } finally {
      this.maintenance = false;
    }
  }

  async restoreBackup(archive: Buffer): Promise<void> {
    if (this.maintenance) throw new Error("Другая операция с архивом уже выполняется");
    if (!archive.length || archive.length > 250 * 1024 * 1024) {
      throw new Error("Архив должен быть не больше 250 МБ");
    }
    this.maintenance = true;
    await Promise.allSettled([...this.activeConversions]);
    const parent = dirname(this.root);
    const id = randomUUID();
    const archivePath = join(parent, `.mafia-backup-${id}.tar.gz`);
    const staging = join(parent, `.mafia-restore-${id}`);
    const previous = join(parent, `.mafia-previous-${id}`);
    try {
      writeFileSync(archivePath, archive);
      mkdirSync(staging, { recursive: true });
      const listing = (await this.runCapture("tar", ["-tzf", archivePath])).toString("utf8");
      for (const rawName of listing.split(/\r?\n/).filter(Boolean)) {
        const name = rawName.replaceAll("\\", "/").replace(/^\.\/+/, "");
        if (name.startsWith("/") || name.split("/").includes("..")) {
          throw new Error("Архив содержит небезопасный путь");
        }
      }
      await this.run("tar", ["-xzf", archivePath, "-C", staging]);
      this.rejectLinks(staging);
      const marker = this.readJson<{ product?: string; version?: number }>(
        join(staging, "backup-version.json"),
        {},
      );
      if (marker.product !== "mafia-host" || marker.version !== 1) {
        throw new Error("Архив не является резервной копией Mafia Host");
      }
      const nextAccounts = this.readJson<Record<string, AccountRecord>>(
        join(staging, "accounts.json"),
        {},
      );
      const nextPacks = this.readJson<VoicePack[]>(join(staging, "voice-packs.json"), []);
      if (!nextAccounts || typeof nextAccounts !== "object" || !Array.isArray(nextPacks)) {
        throw new Error("Архив не является резервной копией Mafia Host");
      }
      renameSync(this.root, previous);
      try {
        renameSync(staging, this.root);
      } catch (error) {
        renameSync(previous, this.root);
        throw error;
      }
      rmSync(previous, { recursive: true, force: true });
      mkdirSync(join(this.root, "addresses"), { recursive: true });
      mkdirSync(join(this.root, "packs"), { recursive: true });
      mkdirSync(join(this.root, "tmp"), { recursive: true });
      this.accounts = nextAccounts;
      this.packs = nextPacks;
    } finally {
      rmSync(archivePath, { force: true });
      rmSync(staging, { recursive: true, force: true });
      rmSync(previous, { recursive: true, force: true });
      this.maintenance = false;
    }
  }

  streamFile(path: string, response: ServerResponse, contentType: string): void {
    response.writeHead(200, {
      "content-type": contentType,
      "content-length": statSync(path).size,
      "cache-control": "public, max-age=31536000, immutable",
    });
    createReadStream(path).pipe(response);
  }

  private validateWav(bytes: Buffer): void {
    if (bytes.length > MAX_ADDRESS_BYTES || bytes.length < 44) throw new Error("Некорректный размер записи");
    if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") {
      throw new Error("Ожидается WAV");
    }
    const channels = bytes.readUInt16LE(22);
    const sampleRate = bytes.readUInt32LE(24);
    const bits = bytes.readUInt16LE(34);
    const seconds = (bytes.length - 44) / (sampleRate * channels * (bits / 8));
    if (channels !== 1 || sampleRate !== 24_000 || bits !== 16 || seconds < 0.3 || seconds > 3.05) {
      throw new Error("Запись должна быть PCM16 mono 24 кГц длительностью 0,3–3 секунды");
    }
  }

  private probe(path: string): Promise<void> {
    return this.run("ffprobe", [
      "-v", "error", "-show_entries", "format=duration:stream=codec_type",
      "-of", "json", path,
    ], (output) => {
      const result = JSON.parse(output) as { format?: { duration?: string }; streams?: { codec_type: string }[] };
      const duration = Number(result.format?.duration);
      if (!result.streams?.some((stream) => stream.codec_type === "audio") ||
          result.streams.some((stream) => stream.codec_type === "video") ||
          !Number.isFinite(duration) || duration <= 0 || duration > 60) {
        throw new Error("Файл должен содержать только аудио длительностью до 60 секунд");
      }
    });
  }

  private convert(input: string, output: string, format: "ogg" | "mp3"): Promise<void> {
    const codec = format === "ogg"
      ? ["-c:a", "libopus", "-ar", "48000", "-b:a", "96k"]
      : ["-c:a", "libmp3lame", "-ar", "44100", "-b:a", "128k"];
    return this.run("ffmpeg", [
      "-y", "-v", "error", "-i", input, "-vn", "-ac", "1",
      "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-map_metadata", "-1",
      ...codec, output,
    ]);
  }

  private run(command: string, args: string[], inspect?: (output: string) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, { windowsHide: true });
      let output = "";
      let error = "";
      child.stdout.on("data", (chunk) => { output += String(chunk); });
      child.stderr.on("data", (chunk) => { error += String(chunk); });
      child.once("error", reject);
      child.once("close", (code) => {
        if (code !== 0) reject(new Error(error || `${command} завершился с кодом ${code}`));
        else {
          try {
            inspect?.(output);
            resolve();
          } catch (reason) {
            reject(reason);
          }
        }
      });
    });
  }

  private runCapture(command: string, args: string[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, { windowsHide: true });
      const output: Buffer[] = [];
      let error = "";
      child.stdout.on("data", (chunk: Buffer) => output.push(Buffer.from(chunk)));
      child.stderr.on("data", (chunk) => { error += String(chunk); });
      child.once("error", reject);
      child.once("close", (code) => {
        if (code === 0) resolve(Buffer.concat(output));
        else reject(new Error(error || `${command} завершился с кодом ${code}`));
      });
    });
  }

  private rejectLinks(directory: string): void {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const stats = lstatSync(path);
      if (stats.isSymbolicLink()) throw new Error("Архив не должен содержать символические ссылки");
      if (stats.isDirectory()) this.rejectLinks(path);
    }
  }

  private hashToken(token: string): string {
    const salt = randomBytes(16).toString("hex");
    return `${salt}:${createHash("sha256").update(`${salt}:${token}`).digest("hex")}`;
  }

  private matchesToken(stored: string, token: string): boolean {
    const [salt, expected] = stored.split(":");
    if (!salt || !expected) return false;
    const actual = createHash("sha256").update(`${salt}:${token}`).digest("hex");
    return actual.length === expected.length && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
  }

  private readJson<T>(path: string, fallback: T): T {
    try {
      return JSON.parse(readFileSync(path, "utf8")) as T;
    } catch {
      return fallback;
    }
  }

  private savePacks(): void {
    this.atomicJson(this.packsFile, this.packs);
  }

  private atomicJson(path: string, value: unknown): void {
    const temp = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temp, JSON.stringify(value, null, 2));
    renameSync(temp, path);
  }
}

export async function readBody(request: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) throw new Error("Файл слишком большой");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}
