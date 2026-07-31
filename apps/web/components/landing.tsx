"use client";

import type { Ack, SessionData } from "@mafia/contracts";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { createActionId } from "../lib/action-id";
import { connectSocket } from "../lib/socket";
import { saveSession } from "../lib/session";
import { loadLatestSession, type StoredSession } from "../lib/session";
import { accountCredentials, loadAccount } from "../lib/account";
import { Brand, Button, ErrorNotice } from "./ui";

export function Landing() {
  const router = useRouter();
  const [roomCode, setRoomCode] = useState("");
  const [accountName, setAccountName] = useState("");
  const [latestSession, setLatestSession] = useState<StoredSession>();
  const [busy, setBusy] = useState<"host" | "player">();
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const account = loadAccount();
    if (account) {
      setAccountName(account.nickname);
    }
    setLatestSession(loadLatestSession());
    setReady(true);
  }, []);

  const createRoom = async () => {
    setBusy("host");
    setError("");
    let socket;
    try {
      socket = await connectSocket();
    } catch (connectionError) {
      setBusy(undefined);
      setError(
        connectionError instanceof Error
          ? connectionError.message
          : "Не удалось подключиться",
      );
      return;
    }
    socket.timeout(8_000).emit(
      "room:create",
      {
        actionId: createActionId(),
        hostName: loadAccount()!.nickname,
        account: accountCredentials(loadAccount()!),
      },
      (timeoutError: Error | null, result: Ack<SessionData>) => {
        setBusy(undefined);
        if (timeoutError) {
          setError("Игровой сервер не подтвердил создание комнаты");
          return;
        }
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        saveSession({
          roomCode: result.data.roomCode,
          token: result.data.token,
          kind: "host",
        });
        router.push(`/host/${result.data.roomCode}`);
      },
    );
  };

  const joinRoom = async (event: FormEvent) => {
    event.preventDefault();
    setBusy("player");
    setError("");
    const code = roomCode.trim().toUpperCase();
    let socket;
    try {
      socket = await connectSocket();
    } catch (connectionError) {
      setBusy(undefined);
      setError(
        connectionError instanceof Error
          ? connectionError.message
          : "Не удалось подключиться",
      );
      return;
    }
    socket.timeout(8_000).emit(
      "room:join",
      {
        actionId: createActionId(),
        roomCode: code,
        name: loadAccount()!.nickname,
        account: accountCredentials(loadAccount()!),
      },
      (timeoutError: Error | null, result: Ack<SessionData>) => {
        setBusy(undefined);
        if (timeoutError) {
          setError("Игровой сервер не подтвердил вход в комнату");
          return;
        }
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        saveSession({
          roomCode: result.data.roomCode,
          token: result.data.token,
          kind: "player",
        });
        router.push(`/room/${result.data.roomCode}`);
      },
    );
  };

  return (
    <main className="landing">
      <header className="landing__header">
        <Brand />
        <span className="eyebrow">Игра начинается здесь</span>
        <h1>
          Город уснёт.
          <br />
          <em>Телефон расскажет остальное.</em>
        </h1>
        <p className="landing__intro">
          Без ведущего за столом. Создайте комнату, позовите друзей — и
          доверьте ночной ритуал приложению.
        </p>
      </header>

      <section className="entry-panel" aria-label="Начать игру">
        {latestSession && (
          <Link
            className="current-room"
            href={`/${latestSession.kind === "host" ? "host" : "room"}/${latestSession.roomCode}`}
          >
            <span>
              <small>Текущее лобби · {latestSession.kind === "host" ? "хост" : "игрок"}</small>
              <strong>{latestSession.roomCode}</strong>
            </span>
            Вернуться <span aria-hidden="true">→</span>
          </Link>
        )}
        <div className="profile-name">
          <span className="eyebrow">Ваше игровое имя</span>
          <strong>{accountName}</strong>
          <Link href="/profile">Изменить в профиле</Link>
        </div>
        <div className="entry-panel__host">
          <span className="step-number">01</span>
          <div>
            <h2>Я собираю игру</h2>
            <p>Вы тоже играете — приложение возьмёт роль ведущего на себя.</p>
          </div>
          <Button
            onClick={createRoom}
            disabled={!ready || !accountName || Boolean(busy)}
          >
            {busy === "host" ? "Создаём…" : "Создать комнату"}
            <span aria-hidden="true">→</span>
          </Button>
        </div>

        <div className="entry-divider">
          <span>или</span>
        </div>

        <form className="entry-panel__join" onSubmit={joinRoom}>
          <span className="step-number">02</span>
          <div>
            <h2>Меня пригласили</h2>
            <p>Введите код с экрана ведущего. Мы используем имя из профиля.</p>
          </div>
          <label>
            <span>Код комнаты</span>
            <input
              value={roomCode}
              onChange={(event) =>
                setRoomCode(
                  event.target.value
                    .toUpperCase()
                    .replace(/[^A-HJ-NP-Z2-9]/g, "")
                    .slice(0, 6),
                )
              }
              placeholder="K7M2AX"
              autoCapitalize="characters"
              autoComplete="off"
              inputMode="text"
              minLength={6}
              maxLength={6}
              required
            />
          </label>
          <Button
            type="submit"
            variant="secondary"
            disabled={!ready || Boolean(busy)}
          >
            {busy === "player" ? "Входим…" : "Войти в комнату"}
          </Button>
        </form>

        {error && <ErrorNotice message={error} />}
      </section>

      <footer className="landing__footer">
        <span>Один город</span>
        <i />
        <span>Одна ночь</span>
        <i />
        <span>Никому не верьте</span>
      </footer>
    </main>
  );
}
