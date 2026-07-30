import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { AudioStorage, readBody, VOICE_CUES } from "./audio-storage.js";
import { createSocketServer } from "./socket-server.js";
import { log } from "./logger.js";
import { RoomStore } from "./room-store.js";

const port = Number(process.env.PORT ?? 3001);
const origins = (process.env.CLIENT_ORIGIN ?? "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const store = new RoomStore();
const audioStorage = new AudioStorage();
const adminToken = process.env.VOICE_PACK_ADMIN_TOKEN ?? "";
const failedAdminAttempts = new Map<string, { count: number; resetAt: number }>();
const httpServer = createServer(async (request, response) => {
  const origin = request.headers.origin;
  if (origin && origins.includes(origin)) {
    response.setHeader("access-control-allow-origin", origin);
    response.setHeader("vary", "Origin");
    response.setHeader("access-control-allow-headers", "authorization, content-type, x-player-id, x-account-token, x-address-id");
    response.setHeader("access-control-allow-methods", "GET, PUT, POST, DELETE, OPTIONS");
  }
  if (request.method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }
  if (request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        status: "ok",
        rooms: store.rooms.size,
        uptimeSeconds: Math.round(process.uptime()),
      }),
    );
    return;
  }

  try {
    if (await handleAudioApi(request, response)) return;
  } catch (error) {
    response.writeHead(400, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ error: error instanceof Error ? error.message : "Ошибка запроса" }));
    return;
  }
  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: "Not found" }));
});

createSocketServer(httpServer, store, origins, audioStorage, adminToken);

const cleanupTimer = setInterval(() => {
  const deleted = store.cleanup();
  if (deleted > 0) log("info", "rooms.cleaned", { deleted });
}, 60_000);
cleanupTimer.unref();
const audioCleanupTimer = setInterval(() => audioStorage.cleanup(), 24 * 60 * 60 * 1000);
audioCleanupTimer.unref();

httpServer.listen(port, () => {
  log("info", "server.started", { port, origins });
});

function shutdown(signal: string): void {
  log("info", "server.stopping", { signal });
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

async function handleAudioApi(
  request: import("node:http").IncomingMessage,
  response: import("node:http").ServerResponse,
): Promise<boolean> {
  const url = new URL(request.url ?? "/", "http://localhost");
  const json = (status: number, value: unknown) => {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(value));
  };
  const isAdmin = () => {
    const address = request.socket.remoteAddress ?? "unknown";
    const attempt = failedAdminAttempts.get(address);
    const now = Date.now();
    if (attempt && attempt.resetAt > now && attempt.count >= 10) return false;
    const supplied = request.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
    const valid = Boolean(adminToken) && supplied.length === adminToken.length &&
      timingSafeEqual(Buffer.from(supplied), Buffer.from(adminToken));
    if (valid) failedAdminAttempts.delete(address);
    else if (!attempt || attempt.resetAt <= now) {
      failedAdminAttempts.set(address, { count: 1, resetAt: now + 10 * 60 * 1000 });
    } else {
      attempt.count += 1;
    }
    return valid;
  };

  if (url.pathname === "/api/account/address" && request.method === "PUT") {
    const playerId = String(request.headers["x-player-id"] ?? "");
    const token = String(request.headers["x-account-token"] ?? "");
    const addressId = audioStorage.upsertAddress(playerId, token, await readBody(request, 161 * 1024));
    json(200, { addressId });
    return true;
  }
  if (url.pathname === "/api/account/address" && request.method === "GET") {
    const valid = audioStorage.addressExists(
      String(request.headers["x-player-id"] ?? ""),
      String(request.headers["x-account-token"] ?? ""),
      String(request.headers["x-address-id"] ?? ""),
    );
    json(valid ? 200 : 404, { valid });
    return true;
  }
  if (url.pathname === "/api/voice-packs" && request.method === "GET") {
    json(200, { packs: audioStorage.listPacks() });
    return true;
  }
  if (url.pathname === "/api/admin/verify" && request.method === "POST") {
    const valid = isAdmin();
    json(valid ? 200 : 401, { ok: valid });
    return true;
  }
  if (url.pathname === "/api/admin/backup" && request.method === "GET") {
    if (!isAdmin()) { json(401, { error: "Неверный ключ" }); return true; }
    const archive = await audioStorage.createBackup();
    const stamp = new Date().toISOString().replaceAll(":", "-").replace(/\.\d{3}Z$/, "Z");
    response.writeHead(200, {
      "content-type": "application/gzip",
      "content-disposition": `attachment; filename="mafia-backup-${stamp}.tar.gz"`,
      "content-length": archive.length,
      "cache-control": "no-store",
    });
    response.end(archive);
    return true;
  }
  if (url.pathname === "/api/admin/backup" && request.method === "PUT") {
    if (!isAdmin()) { json(401, { error: "Неверный ключ" }); return true; }
    await audioStorage.restoreBackup(await readBody(request, 250 * 1024 * 1024 + 1));
    json(200, { ok: true, packs: audioStorage.listPacks().length });
    return true;
  }
  if (url.pathname === "/api/admin/voice-packs" && request.method === "POST") {
    if (!isAdmin()) { json(401, { error: "Неверный ключ" }); return true; }
    const body = JSON.parse((await readBody(request, 4096)).toString("utf8")) as { name?: string };
    json(201, { pack: audioStorage.createPack(body.name ?? "") });
    return true;
  }
  const cueUpload = url.pathname.match(/^\/api\/admin\/voice-packs\/([^/]+)\/cues\/([^/]+)$/);
  if (cueUpload && request.method === "PUT") {
    if (!isAdmin()) { json(401, { error: "Неверный ключ" }); return true; }
    await audioStorage.uploadCue(cueUpload[1]!, cueUpload[2]!, await readBody(request, 10 * 1024 * 1024 + 1));
    json(200, { ok: true });
    return true;
  }
  const publish = url.pathname.match(/^\/api\/admin\/voice-packs\/([^/]+)\/publish$/);
  if (publish && request.method === "POST") {
    if (!isAdmin()) { json(401, { error: "Неверный ключ" }); return true; }
    json(200, { pack: audioStorage.publishPack(publish[1]!) });
    return true;
  }
  const deletePack = url.pathname.match(/^\/api\/admin\/voice-packs\/([^/]+)$/);
  if (deletePack && request.method === "DELETE") {
    if (!isAdmin()) { json(401, { error: "Неверный ключ" }); return true; }
    if ([...store.rooms.values()].some((room) => room.voicePackId === deletePack[1])) {
      json(409, { error: "Пак используется активной комнатой" });
      return true;
    }
    audioStorage.deletePack(deletePack[1]!);
    json(200, { ok: true });
    return true;
  }
  const packFile = url.pathname.match(/^\/api\/voice-packs\/([^/]+)\/([^/.]+)\.(ogg|mp3)$/);
  if (packFile && request.method === "GET" && VOICE_CUES.includes(packFile[2] as never)) {
    const path = join(audioStorage.root, "packs", packFile[1]!, `${packFile[2]}.${packFile[3]}`);
    if (!audioStorage.hasPublishedPack(packFile[1]!)) { json(404, { error: "Пак не найден" }); return true; }
    audioStorage.streamFile(path, response, packFile[3] === "ogg" ? "audio/ogg; codecs=opus" : "audio/mpeg");
    return true;
  }
  const addressFile = url.pathname.match(/^\/api\/addresses\/([0-9a-f-]{36})\.wav$/i);
  if (addressFile && request.method === "GET") {
    const path = audioStorage.getAddressPath(addressFile[1]!);
    if (!path) { json(404, { error: "Обращение не найдено" }); return true; }
    audioStorage.streamFile(path, response, "audio/wav");
    return true;
  }
  return false;
}
