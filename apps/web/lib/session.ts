"use client";

export type StoredSession = {
  roomCode: string;
  token: string;
  kind: "host" | "player";
};

function key(roomCode: string, kind: StoredSession["kind"]): string {
  return `mafia:session:${kind}:${roomCode.toUpperCase()}`;
}

export function saveSession(session: StoredSession): void {
  localStorage.setItem(key(session.roomCode, session.kind), JSON.stringify(session));
}

export function loadSession(
  roomCode: string,
  kind: StoredSession["kind"],
): StoredSession | undefined {
  const raw = localStorage.getItem(key(roomCode, kind));
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as StoredSession;
  } catch {
    localStorage.removeItem(key(roomCode, kind));
    return undefined;
  }
}

export function clearSession(
  roomCode: string,
  kind: StoredSession["kind"],
): void {
  localStorage.removeItem(key(roomCode, kind));
}
