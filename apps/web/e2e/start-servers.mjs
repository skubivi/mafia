import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");
const audioDataDir = resolve(root, "apps/web/test-results/e2e-audio-data");
const testVoicePackId = "00000000-0000-4000-8000-000000000001";
const voiceCues = [
  "city_falls_asleep", "city_wakes_up", "mafia_wakes_up",
  "mafia_falls_asleep", "don_wakes_up", "don_falls_asleep",
  "commissioner_wakes_up", "commissioner_falls_asleep", "voting_started",
  "day_speaker_intro", "defense_speaker_intro", "last_words_speaker_intro",
  "city_wins", "mafia_wins",
];

rmSync(audioDataDir, { recursive: true, force: true });
mkdirSync(resolve(audioDataDir, "packs", testVoicePackId), { recursive: true });
mkdirSync(resolve(audioDataDir, "addresses"), { recursive: true });
mkdirSync(resolve(audioDataDir, "tmp"), { recursive: true });
writeFileSync(
  resolve(audioDataDir, "voice-packs.json"),
  JSON.stringify([{
    id: testVoicePackId,
    name: "E2E voice pack",
    status: "published",
    cues: Object.fromEntries(voiceCues.map((cue) => [cue, true])),
    createdAt: Date.now(),
  }]),
);
writeFileSync(
  resolve(audioDataDir, "backup-version.json"),
  JSON.stringify({ product: "mafia-host", version: 1 }),
);

const sharedEnvironment = {
  ...process.env,
  CLIENT_ORIGIN: "http://127.0.0.1:3000",
  NEXT_PUBLIC_SOCKET_URL: "http://127.0.0.1:3001",
  NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000",
  VOICE_PACK_ADMIN_TOKEN: "e2e-admin-secret",
  AUDIO_DATA_DIR: audioDataDir,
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
  rmSync(audioDataDir, { recursive: true, force: true });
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
