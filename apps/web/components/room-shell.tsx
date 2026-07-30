import type { ReactNode } from "react";
import { Brand, StatusPill } from "./ui";

export function RoomShell({
  roomCode,
  connected,
  children,
}: {
  roomCode: string;
  connected: boolean;
  children: ReactNode;
}) {
  return (
    <main className="room-page">
      <header className="room-topbar">
        <Brand compact />
        <div className="room-topbar__meta">
          <span className="room-code-small">{roomCode}</span>
          <StatusPill connected={connected} />
        </div>
      </header>
      {children}
    </main>
  );
}
