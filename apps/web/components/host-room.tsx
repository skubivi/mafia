"use client";

import type {
  Ack,
  AudioCueId,
  GameAction,
  GameConfig,
} from "@mafia/contracts";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRoom } from "../hooks/use-room";
import { useWakeLock } from "../hooks/use-wake-lock";
import { cueFiles, cueLabels, stageLabels } from "../lib/presentation";
import { createActionId } from "../lib/action-id";
import { getSocket } from "../lib/socket";
import { GameExperience } from "./game-experience";
import { PlayerList } from "./player-list";
import { RoomShell } from "./room-shell";
import { Button, ErrorNotice, LoadingStage } from "./ui";

export function HostRoom({ roomCode }: { roomCode: string }) {
  const { snapshot, token, status, error, reconnect } = useRoom(roomCode, "host");
  const wakeLock = useWakeLock();
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [commandError, setCommandError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [speechSeconds, setSpeechSeconds] = useState(60);
  const [voteSeconds, setVoteSeconds] = useState(30);
  const [order, setOrder] = useState<string[]>([]);
  const handledAudio = useRef(new Set<number>());

  useEffect(() => {
    if (!snapshot || snapshot.stage.type !== "lobby") return;
    setOrder(snapshot.config.playerOrder);
    setSpeechSeconds(snapshot.config.speechSeconds);
    setVoteSeconds(snapshot.config.voteSeconds);
  }, [snapshot?.revision, snapshot?.stage.type]);

  const inviteUrl =
    typeof window === "undefined"
      ? ""
      : `${process.env.NEXT_PUBLIC_APP_URL ?? window.location.origin}/room/${roomCode}`;

  const reportAudio = useCallback(
    (
      event: "audio:started" | "audio:completed" | "audio:failed",
      cueId: AudioCueId,
      reason?: string,
    ) => {
      if (!token) return;
      const input = {
        actionId: createActionId(),
        roomCode,
        token,
        cueId,
        ...(reason ? { reason } : {}),
      };
      if (event === "audio:failed") {
        getSocket().emit(event, input, () => undefined);
      } else {
        getSocket().emit(event, input, () => undefined);
      }
    },
    [roomCode, token],
  );

  useEffect(() => {
    const socket = getSocket();
    const playCue = ({
      cueId,
      revision,
    }: {
      cueId: AudioCueId;
      revision: number;
    }) => {
      if (handledAudio.current.has(revision)) return;
      handledAudio.current.add(revision);
      if (!audioEnabled) {
        reportAudio("audio:failed", cueId, "Звук не был разрешён");
        return;
      }
      reportAudio("audio:started", cueId);
      const audio = new Audio(cueFiles[cueId]);
      let settled = false;
      const fail = (reason: string) => {
        if (settled) return;
        settled = true;
        setCommandError(
          `Не удалось воспроизвести «${cueLabels[cueId]}». Проверьте аудиофайл.`,
        );
        reportAudio("audio:failed", cueId, reason);
      };
      audio.addEventListener(
        "ended",
        () => {
          if (settled) return;
          settled = true;
          reportAudio("audio:completed", cueId);
        },
        { once: true },
      );
      audio.addEventListener("error", () => fail("Файл недоступен"), {
        once: true,
      });
      void audio.play().catch(() => fail("Браузер заблокировал звук"));
    };
    socket.on("audio:play", playCue);
    return () => {
      socket.off("audio:play", playCue);
    };
  }, [audioEnabled, reportAudio]);

  const enableAudio = async () => {
    try {
      const AudioContextClass =
        window.AudioContext ??
        (
          window as typeof window & {
            webkitAudioContext?: typeof AudioContext;
          }
        ).webkitAudioContext;
      if (AudioContextClass) {
        const context = new AudioContextClass();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        gain.gain.value = 0;
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start();
        oscillator.stop(context.currentTime + 0.01);
        await context.resume();
        await context.close();
      }
      setAudioEnabled(true);
      await wakeLock.request();
    } catch {
      setCommandError("Браузер не разрешил звук. Проверьте настройки телефона.");
    }
  };

  const sendHostCommand = (
    event:
      | "game:begin"
      | "game:pause"
      | "game:resume"
      | "game:stop",
  ) => {
    if (!token) return;
    setBusy(true);
    setCommandError("");
    getSocket().emit(
      event,
      { actionId: createActionId(), roomCode, token },
      (result: Ack) => {
        setBusy(false);
        if (!result.ok) setCommandError(result.error.message);
      },
    );
  };

  const sendAction = (action: GameAction) => {
    if (!token) return;
    setBusy(true);
    setCommandError("");
    getSocket().emit(
      "game:action",
      { actionId: createActionId(), roomCode, token, action },
      (result: Ack) => {
        setBusy(false);
        if (!result.ok) setCommandError(result.error.message);
      },
    );
  };

  const configureAndDeal = () => {
    if (!token) return;
    const config: GameConfig = { speechSeconds, voteSeconds, playerOrder: order };
    setBusy(true);
    setCommandError("");
    getSocket().emit(
      "game:configure",
      { actionId: createActionId(), roomCode, token, config },
      (configured: Ack) => {
        if (!configured.ok) {
          setBusy(false);
          setCommandError(configured.error.message);
          return;
        }
        getSocket().emit(
          "game:deal",
          { actionId: createActionId(), roomCode, token },
          (dealt: Ack) => {
            setBusy(false);
            if (!dealt.ok) setCommandError(dealt.error.message);
          },
        );
      },
    );
  };

  const excludePlayer = (playerId: string) => {
    if (!token) return;
    setBusy(true);
    getSocket().emit(
      "game:exclude",
      { actionId: createActionId(), roomCode, token, playerId },
      (result: Ack) => {
        setBusy(false);
        if (!result.ok) setCommandError(result.error.message);
      },
    );
  };

  const movePlayer = (playerId: string, direction: -1 | 1) => {
    setOrder((current) => {
      const index = current.indexOf(playerId);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
  };

  if (status === "connecting" && !snapshot) return <LoadingStage />;
  if (status === "missing") {
    return (
      <main className="center-stage">
        <span className="moon-glyph">◐</span>
        <h1>Сессия хоста не найдена</h1>
        <Link className="button button--primary" href="/">Создать комнату</Link>
      </main>
    );
  }
  if (!snapshot) {
    return (
      <main className="center-stage">
        <ErrorNotice
          message={error?.message ?? "Не удалось подключиться"}
          onRetry={reconnect}
        />
      </main>
    );
  }

  const stage = snapshot.stage;
  const isLobby = stage.type === "lobby";
  const mafiaTotal =
    snapshot.players.length >= 6
      ? Math.floor((snapshot.players.length - 3) / 2)
      : 0;
  const citizenCount =
    snapshot.players.length >= 6
      ? snapshot.players.length - mafiaTotal - 1
      : 0;
  const disconnected = snapshot.players.filter(
    (player) => player.alive && !player.connected,
  );

  return (
    <RoomShell roomCode={roomCode} connected={status === "connected"}>
      {status === "disconnected" && (
        <div className="connection-banner">
          Связь потеряна. Игра безопасно остановлена.
        </div>
      )}
      <div className="host-layout">
        <section className="host-stage">
          <div className="phase-heading">
            <span className="eyebrow">Сейчас в игре</span>
            <h1>{stageLabels[stage.type]}</h1>
            <span className="revision">#{snapshot.revision}</span>
          </div>

          {isLobby ? (
            <div className="host-lobby">
              <div className="invite-block">
                <div className="invite-copy">
                  <p>Пригласите игроков по коду или QR</p>
                  <button
                    type="button"
                    className="giant-code"
                    onClick={() => {
                      void navigator.clipboard.writeText(roomCode);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    {roomCode}
                  </button>
                  <span className="copy-hint">
                    {copied ? "Код скопирован" : "Нажмите, чтобы скопировать"}
                  </span>
                </div>
                <div className="qr-frame">
                  {inviteUrl && (
                    <QRCodeSVG
                      value={inviteUrl}
                      size={136}
                      bgColor="#f1eadb"
                      fgColor="#171513"
                    />
                  )}
                </div>
              </div>
              <div className="game-settings">
                <label>
                  <span>Речь, секунд</span>
                  <input
                    type="number"
                    min={15}
                    max={300}
                    step={5}
                    value={speechSeconds}
                    onChange={(event) => setSpeechSeconds(Number(event.target.value))}
                  />
                </label>
                <label>
                  <span>Голосование, секунд</span>
                  <input
                    type="number"
                    min={10}
                    max={120}
                    step={5}
                    value={voteSeconds}
                    onChange={(event) => setVoteSeconds(Number(event.target.value))}
                  />
                </label>
              </div>
              {snapshot.players.length >= 6 && (
                <div className="role-composition">
                  <span>Мирные · {citizenCount}</span>
                  <span>Комиссар · 1</span>
                  <span>Мафия · {Math.max(0, mafiaTotal - 1)}</span>
                  <span>Дон · 1</span>
                </div>
              )}
              <div className="order-editor">
                <span className="eyebrow">Очередь речей</span>
                {order.map((id, index) => {
                  const player = snapshot.players.find((item) => item.id === id);
                  if (!player) return null;
                  return (
                    <div key={id}>
                      <span>{index + 1}</span>
                      <strong>{player.name}</strong>
                      <button
                        type="button"
                        onClick={() => movePlayer(id, -1)}
                        disabled={index === 0}
                        aria-label={`${player.name} выше`}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        onClick={() => movePlayer(id, 1)}
                        disabled={index === order.length - 1}
                        aria-label={`${player.name} ниже`}
                      >
                        ↓
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <GameExperience
              snapshot={snapshot}
              onAction={sendAction}
              busy={busy}
            />
          )}

          {(commandError || error) && (
            <ErrorNotice message={commandError || error?.message || "Ошибка"} />
          )}

          <div className="host-actions">
            {!audioEnabled && (
              <Button onClick={enableAudio}>
                Разрешить звук и не гасить экран
              </Button>
            )}
            {isLobby && (
              <Button
                onClick={configureAndDeal}
                disabled={
                  busy ||
                  !audioEnabled ||
                  snapshot.players.length < 6 ||
                  snapshot.players.some((player) => !player.connected)
                }
              >
                Раздать роли · {snapshot.players.length}
              </Button>
            )}
            {stage.type === "role_reveal" && (
              <Button onClick={() => sendHostCommand("game:begin")} disabled={busy}>
                Начать первый день · готовы {snapshot.readyCount}/
                {snapshot.players.length}
              </Button>
            )}
            {!["lobby", "role_reveal", "paused", "finished"].includes(stage.type) && (
              <Button
                variant="secondary"
                onClick={() => sendHostCommand("game:pause")}
                disabled={busy}
              >
                Пауза
              </Button>
            )}
            {stage.type === "paused" && stage.pausedReason !== "disconnect" && (
              <Button
                onClick={() => sendHostCommand("game:resume")}
                disabled={busy}
              >
                {stage.pausedReason === "audio"
                  ? "Продолжить без реплики"
                  : "Продолжить игру"}
              </Button>
            )}
            {!["lobby", "finished"].includes(stage.type) && (
              <Button
                variant="danger"
                onClick={() => sendHostCommand("game:stop")}
                disabled={busy}
              >
                Завершить игру
              </Button>
            )}
          </div>
        </section>

        <aside className="players-panel">
          <div className="players-panel__head">
            <div>
              <span className="eyebrow">За столом</span>
              <h2>{snapshot.players.filter((player) => player.alive).length} живых</h2>
            </div>
          </div>
          <PlayerList players={snapshot.players} />
          {stage.type === "paused" && disconnected.length > 0 && (
            <div className="disconnect-actions">
              <span className="eyebrow">Нет связи</span>
              {disconnected.map((player) => (
                <div key={player.id}>
                  <span>{player.name}</span>
                  {player.id !== snapshot.viewer.playerId && (
                    <button
                      type="button"
                      onClick={() => excludePlayer(player.id)}
                      disabled={busy}
                    >
                      Исключить
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="wake-status">
            <i className={wakeLock.active ? "is-active" : ""} />
            Экран {wakeLock.active ? "не погаснет" : "может погаснуть"}
          </div>
        </aside>
      </div>
    </RoomShell>
  );
}
