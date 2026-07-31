"use client";

export type StoredSession = {
  roomCode: string;
  token: string;
  kind: "host" | "player";
  updatedAt?: number;
};

function key(roomCode: string, kind: StoredSession["kind"]): string {
  return `mafia:session:${kind}:${roomCode.toUpperCase()}`;
}

export function saveSession(session: StoredSession): void {
  localStorage.setItem(
    key(session.roomCode, session.kind),
    JSON.stringify({ ...session, updatedAt: Date.now() }),
  );
}

export function loadLatestSession(): StoredSession | undefined {
  const sessions: StoredSession[] = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const storageKey = localStorage.key(index);
    if (!storageKey?.startsWith("mafia:session:")) continue;
    try {
      const value = JSON.parse(localStorage.getItem(storageKey) ?? "null") as StoredSession;
      if (
        value &&
        (value.kind === "host" || value.kind === "player") &&
        typeof value.roomCode === "string" &&
        typeof value.token === "string"
      ) {
        sessions.push(value);
      }
    } catch {
      // A malformed session is ignored and will be removed by loadSession.
    }
  }
  return sessions.sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))[0];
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
