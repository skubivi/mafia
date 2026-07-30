import type { PublicPlayer } from "@mafia/contracts";

export function PlayerList({ players }: { players: PublicPlayer[] }) {
  return (
    <div className="player-list">
      {players.length === 0 ? (
        <div className="empty-players">
          <span aria-hidden="true">◎</span>
          <p>Здесь скоро появятся игроки</p>
        </div>
      ) : (
        players.map((player, index) => (
          <div
            className={`player-row ${player.alive ? "" : "is-eliminated"}`}
            key={player.id}
          >
            <span className="player-number">
              {String(index + 1).padStart(2, "0")}
            </span>
            <span className="player-avatar" aria-hidden="true">
              {player.name.slice(0, 1).toUpperCase()}
            </span>
            <strong>
              {player.name}
              {player.isHost && <small className="host-badge">хост</small>}
            </strong>
            <span
              className={`connection-dot ${player.connected ? "is-online" : ""}`}
              title={
                !player.alive
                  ? "Выбыл"
                  : player.connected
                    ? "На связи"
                    : "Отключён"
              }
            />
          </div>
        ))
      )}
    </div>
  );
}
