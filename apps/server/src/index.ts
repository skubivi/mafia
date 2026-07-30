import { createServer } from "node:http";
import { createSocketServer } from "./socket-server.js";
import { log } from "./logger.js";
import { RoomStore } from "./room-store.js";

const port = Number(process.env.PORT ?? 3001);
const origins = (process.env.CLIENT_ORIGIN ?? "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const store = new RoomStore();
const httpServer = createServer((request, response) => {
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

  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: "Not found" }));
});

createSocketServer(httpServer, store, origins);

const cleanupTimer = setInterval(() => {
  const deleted = store.cleanup();
  if (deleted > 0) log("info", "rooms.cleaned", { deleted });
}, 60_000);
cleanupTimer.unref();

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
