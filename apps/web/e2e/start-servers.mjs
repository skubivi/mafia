import { spawn } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");
const sharedEnvironment = {
  ...process.env,
  CLIENT_ORIGIN: "http://127.0.0.1:3000",
  NEXT_PUBLIC_SOCKET_URL: "http://127.0.0.1:3001",
  NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000",
};

const server = spawn(
  process.execPath,
  [resolve(root, "apps/server/dist/index.js")],
  {
    cwd: root,
    env: sharedEnvironment,
    stdio: "inherit",
  },
);

const web = spawn(
  process.execPath,
  [
    resolve(root, "node_modules/next/dist/bin/next"),
    "start",
    resolve(root, "apps/web"),
    "-p",
    "3000",
  ],
  {
    cwd: root,
    env: sharedEnvironment,
    stdio: "inherit",
  },
);

let stopping = false;
function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  server.kill("SIGTERM");
  web.kill("SIGTERM");
  setTimeout(() => process.exit(exitCode), 1_000).unref();
}

server.on("exit", (code) => {
  if (!stopping) stop(code ?? 1);
});
web.on("exit", (code) => {
  if (!stopping) stop(code ?? 1);
});
process.on("SIGTERM", () => stop(0));
process.on("SIGINT", () => stop(0));
