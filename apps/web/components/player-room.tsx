"use client";

import type { Ack, GameAction, SessionData } from "@mafia/contracts";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useRoom } from "../hooks/use-room";
import { useRouter } from "next/navigation";
import { stageLabels } from "../lib/presentation";
import { createActionId } from "../lib/action-id";
import { connectSocket, getSocket } from "../lib/socket";
import { GameExperience, RoleRecall } from "./game-experience";
import { PlayerList } from "./player-list";
import { RoomShell } from "./room-shell";
import { Button, ErrorNotice, LoadingStage } from "./ui";
import { accountCredentials, loadAccount } from "../lib/account";
import { clearSession } from "../lib/session";

export function PlayerRoom({ roomCode }: { roomCode: string }) {
  const router = useRouter();
  const { snapshot, token, status, error, reconnect, adoptSession } = useRoom(
    roomCode,
    "player",
  );
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  useEffect(() => setName(loadAccount()?.nickname ?? ""), []);

  const join = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setActionError("");
    try {
      const socket = await connectSocket();
      socket.emit(
        "room:join",
        {
          actionId: createActionId(),
          roomCode,
          name: name.trim(),
          account: accountCredentials(loadAccount()!),
        },
        (result: Ack<SessionData>) => {
          setBusy(false);
          if (!result.ok) {
            setActionError(result.error.message);
            return;
          }
          adoptSession(result.data);
          navigator.vibrate?.(35);
        },
      );
    } catch (connectionError) {
      setBusy(false);
      setActionError(
        connectionError instanceof Error
          ? connectionError.message
          : "Не удалось подключиться",
      );
    }
  };

  const sendAction = (action: GameAction) => {
    if (!token) return;
    setBusy(true);
    setActionError("");
    getSocket().emit(
      "game:action",
      {
        actionId: createActionId(),
        roomCode,
        token,
        action,
      },
      (result: Ack) => {
        setBusy(false);
        if (!result.ok) setActionError(result.error.message);
        else navigator.vibrate?.(25);
      },
    );
  };

  const leaveRoom = () => {
    if (!token) return;
    setBusy(true);
    getSocket().emit(
      "room:leave",
      { actionId: createActionId(), roomCode, token },
      () => {
        clearSession(roomCode, "player");
        router.push("/");
      },
    );
  };

  if (status === "connecting" && !snapshot) return <LoadingStage />;

  if (status === "missing") {
    return (
      <main className="join-page">
        <div className="join-page__moon" aria-hidden="true">◐</div>
        <span className="eyebrow">Комната</span>
        <div className="join-code">{roomCode}</div>
        <h1>Как вас зовут?</h1>
        <p className="muted">Это имя увидят остальные игроки.</p>
        <form onSubmit={join} className="join-form">
          <label>
            <span>Игровое имя</span>
            <input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Например, Лена"
              maxLength={20}
              autoComplete="nickname"
              required
            />
          </label>
          {actionError && <ErrorNotice message={actionError} />}
          <Button type="submit" disabled={busy}>
            {busy ? "Занимаем место…" : "Сесть за стол"}
          </Button>
        </form>
        <Link className="text-link" href="/">Ввести другой код</Link>
      </main>
    );
  }

  if (!snapshot) {
    return (
      <main className="center-stage">
        <ErrorNotice
          message={error?.message ?? "Не удалось войти в комнату"}
          onRetry={reconnect}
        />
      </main>
    );
  }

  return (
    <RoomShell roomCode={roomCode} connected={status === "connected"}>
      {status === "disconnected" && (
        <div className="connection-banner">
          Связь потеряна. Ваше место сохранено, игра поставлена на паузу.
        </div>
      )}
      <div className="player-layout">
        <section className="player-focus">
          <span className="eyebrow">Сейчас в игре</span>
          <h1>{stageLabels[snapshot.stage.type]}</h1>
          {(actionError || error) && (
            <ErrorNotice message={actionError || error?.message || "Ошибка"} />
          )}
          <GameExperience
            snapshot={snapshot}
            onAction={sendAction}
            busy={busy}
          />
          <RoleRecall snapshot={snapshot} />
          {snapshot.stage.type === "lobby" && (
            <Link className="button button--secondary room-home-link" href="/">← На главную</Link>
          )}
          {snapshot.stage.type === "finished" && (
            <Button variant="secondary" onClick={leaveRoom} disabled={busy}>Покинуть лобби</Button>
          )}
        </section>
        <aside className="players-panel player-side-list">
          <div className="players-panel__head">
            <div>
              <span className="eyebrow">За столом</span>
              <h2>
                {snapshot.players.filter((player) => player.alive).length} живых
              </h2>
            </div>
          </div>
          <PlayerList players={snapshot.players} />
        </aside>
      </div>
    </RoomShell>
  );
}
