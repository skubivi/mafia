"use client";

import type {
  AvailableAction,
  GameAction,
  RoomSnapshot,
} from "@mafia/contracts";
import { useEffect, useMemo, useState } from "react";
import {
  roleLabels,
  stageLabels,
  winnerLabels,
} from "../lib/presentation";
import { Button } from "./ui";

export function RoleRecall({ snapshot }: { snapshot: RoomSnapshot }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);
  if (!snapshot.viewer.role || snapshot.stage.type === "role_reveal") return null;
  const name = (id: string) =>
    snapshot.players.find((player) => player.id === id)?.name ?? "Игрок";
  return (
    <>
      <Button className="role-recall-button" variant="quiet" onClick={() => setOpen(true)}>
        Посмотреть свою роль
      </Button>
      {open && (
        <div className="role-modal" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="role-modal-title">
            <button type="button" aria-label="Закрыть" onClick={() => setOpen(false)}>×</button>
            <span className="eyebrow">Ваша роль</span>
            <h2 id="role-modal-title">{roleLabels[snapshot.viewer.role]}</h2>
            {snapshot.viewer.mafiaTeam && (
              <div className="team-strip">
                <span>Ваша команда</span>
                {snapshot.viewer.mafiaTeam.map((member) => (
                  <strong key={member.playerId}>
                    {name(member.playerId)} · {roleLabels[member.role]}
                  </strong>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}

export function GameExperience({
  snapshot,
  onAction,
  busy,
}: {
  snapshot: RoomSnapshot;
  onAction: (action: GameAction) => void;
  busy: boolean;
}) {
  const [roleVisible, setRoleVisible] = useState(false);
  const [selectedTarget, setSelectedTarget] = useState("");
  const stage = snapshot.stage;
  const actions = snapshot.availableActions;
  const targetAction = actions.find((action) =>
    ["nominate", "vote", "mafia_kill", "don_check", "commissioner_check"].includes(
      action.type,
    ),
  );

  useEffect(() => {
    setSelectedTarget("");
  }, [snapshot.revision, stage.type]);

  const playerName = (id?: string) =>
    snapshot.players.find((player) => player.id === id)?.name ?? "Игрок";

  if (stage.type === "lobby") {
    return (
      <div className="waiting-orbit compact">
        <div className="orbit" aria-hidden="true">
          <i />
          <span>◐</span>
        </div>
        <h2>Собираем город</h2>
        <p>Роли появятся после того, как хост настроит очередь и раздачу.</p>
      </div>
    );
  }

  if (stage.type === "role_reveal") {
    const ready = snapshot.viewer.roleReady;
    return (
      <div className="role-reveal-stage">
        <button
          className={`role-card ${roleVisible ? "is-revealed" : ""}`}
          type="button"
          onClick={() => setRoleVisible((value) => !value)}
        >
          <span className="eyebrow">Ваша роль</span>
          <strong>
            {roleVisible && snapshot.viewer.role
              ? roleLabels[snapshot.viewer.role]
              : "Нажмите, чтобы увидеть"}
          </strong>
          <small>
            {roleVisible
              ? "Скройте карточку, прежде чем передать телефон"
              : "Убедитесь, что никто не смотрит"}
          </small>
        </button>
        {roleVisible && snapshot.viewer.mafiaTeam && (
          <div className="team-strip">
            <span>Ваша команда</span>
            {snapshot.viewer.mafiaTeam.map((member) => (
              <strong key={member.playerId}>
                {playerName(member.playerId)} · {roleLabels[member.role]}
              </strong>
            ))}
          </div>
        )}
        <Button
          onClick={() => onAction({ type: "role_ready" })}
          disabled={!roleVisible || ready || busy}
        >
          {ready ? "Готовность подтверждена" : "Я запомнил роль"}
        </Button>
      </div>
    );
  }

  if (stage.type === "paused") {
    return (
      <div className="state-message">
        <span className="state-message__symbol">Ⅱ</span>
        <h2>Игра остановлена</h2>
        <p>
          {stage.pausedReason === "disconnect"
            ? "Ждём возвращения игрока. Таймер и последовательность сохранены."
            : stage.pausedReason === "audio"
              ? "Телефон хоста не смог воспроизвести реплику."
              : "Хост поставил игру на паузу."}
        </p>
      </div>
    );
  }

  if (stage.type === "finished") {
    return (
      <div className="finished-stage">
        <span className="eyebrow">Город сделал выбор</span>
        <h2>{stage.winner ? winnerLabels[stage.winner] : "Игра завершена"}</h2>
        <div className="role-table">
          {snapshot.revealedRoles?.map((entry) => (
            <div key={entry.playerId}>
              <span>{playerName(entry.playerId)}</span>
              <strong>{roleLabels[entry.role]}</strong>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const isSpeech = ["day_speech", "defense_speech", "last_words"].includes(
    stage.type,
  );
  if (isSpeech) {
    const nomination = actions.find((action) => action.type === "nominate");
    const canFinish = actions.some((action) => action.type === "finish_speech");
    return (
      <div className="active-stage">
        <span className="stage-symbol" aria-hidden="true">◉</span>
        <span className="eyebrow">
          {stage.type === "day_speech"
            ? stage.day === 1
              ? "Первый день · без номинаций"
              : `День ${stage.day}`
            : stage.type === "defense_speech"
              ? "Оправдательная речь"
              : "Последнее слово"}
        </span>
        <h2>Говорит {playerName(stage.speakerId)}</h2>
        <Countdown deadlineAt={stage.deadlineAt} />
        {nomination && (
          <TargetConfirm
            action={nomination}
            snapshot={snapshot}
            selected={selectedTarget}
            setSelected={setSelectedTarget}
            label="Выставить на голосование"
            onConfirm={() =>
              onAction({ type: "nominate", targetId: selectedTarget })
            }
            busy={busy}
          />
        )}
        {canFinish && (
          <Button
            variant="secondary"
            onClick={() => onAction({ type: "finish_speech" })}
            disabled={busy}
          >
            Закончить речь
          </Button>
        )}
      </div>
    );
  }

  if (stage.type === "voting") {
    const vote = actions.find((action) => action.type === "vote");
    return (
      <div className="active-stage">
        <span className="eyebrow">
          {stage.voteRound === 2 ? "Переголосование" : "Голосование"}
        </span>
        <h2>Кого город исключит?</h2>
        <Countdown deadlineAt={stage.deadlineAt} />
        <p className="answer-progress">
          Ответили {stage.answeredCount ?? 0} из {stage.expectedCount ?? 0}
        </p>
        {vote ? (
          <TargetConfirm
            action={vote}
            snapshot={snapshot}
            selected={selectedTarget}
            setSelected={setSelectedTarget}
            label="Подтвердить голос"
            onConfirm={() =>
              onAction({ type: "vote", targetId: selectedTarget })
            }
            busy={busy}
          />
        ) : (
          <p className="muted">
            {stage.deadlineAt
              ? "Ваш голос принят. Дождитесь остальных."
              : "Голосование начнётся после реплики ведущего."}
          </p>
        )}
        {snapshot.voteResults && <VoteResults snapshot={snapshot} />}
      </div>
    );
  }

  if (targetAction) {
    const labels: Record<string, { title: string; button: string }> = {
      mafia_kill: { title: "Выберите цель мафии", button: "Подтвердить цель" },
      don_check: { title: "Кого проверить?", button: "Проверить на комиссара" },
      commissioner_check: { title: "Кого проверить?", button: "Проверить на мафию" },
      nominate: { title: "Выберите игрока", button: "Подтвердить" },
      vote: { title: "Выберите кандидата", button: "Подтвердить" },
    };
    const copy = labels[targetAction.type]!;
    return (
      <div className="active-stage night-action">
        <span className="stage-symbol" aria-hidden="true">☾</span>
        <span className="eyebrow">Ваше тайное действие</span>
        <h2>{copy.title}</h2>
        <TargetConfirm
          action={targetAction}
          snapshot={snapshot}
          selected={selectedTarget}
          setSelected={setSelectedTarget}
          label={copy.button}
          onConfirm={() =>
            onAction({
              type: targetAction.type as
                | "mafia_kill"
                | "don_check"
                | "commissioner_check",
              targetId: selectedTarget,
            })
          }
          busy={busy}
        />
        {targetAction.type === "mafia_kill" && snapshot.mafiaChoices && (
          <div className="team-choices">
            {snapshot.mafiaChoices.map((choice) => (
              <span key={choice.playerId}>
                {playerName(choice.playerId)} выбрал {playerName(choice.targetId)}
              </span>
            ))}
          </div>
        )}
        <InvestigationHistory snapshot={snapshot} />
      </div>
    );
  }

  if (actions.some((action) => action.type === "ack_result")) {
    const result = snapshot.viewer.investigations.at(-1);
    const resultLabel =
      result?.result === "mafia"
        ? "Это мафия"
        : result?.result === "citizen"
          ? "Это мирный игрок"
          : result?.result === "commissioner"
            ? "Это комиссар"
            : "Это не комиссар";
    return (
      <div className="investigation-result">
        <span className="eyebrow">Результат проверки</span>
        <h2>{resultLabel}</h2>
        <p>{playerName(result?.targetId)}</p>
        <Button
          onClick={() => onAction({ type: "ack_result" })}
          disabled={busy}
        >
          Результат понятен
        </Button>
      </div>
    );
  }

  return (
    <div className="state-message">
      <span className="state-message__symbol">
        {stage.type === "inter_role_delay" ? "· · ·" : "☾"}
      </span>
      <span className="eyebrow">{stageLabels[stage.type]}</span>
      <h2>
        {stage.type === "inter_role_delay"
          ? "Сохраняйте тишину"
          : "Следуйте голосу ведущего"}
      </h2>
      <p>
        Когда понадобится ваше действие, оно появится на этом экране.
      </p>
      <Countdown deadlineAt={stage.deadlineAt} />
      {snapshot.voteResults && <VoteResults snapshot={snapshot} />}
      <InvestigationHistory snapshot={snapshot} />
    </div>
  );
}

function TargetConfirm({
  action,
  snapshot,
  selected,
  setSelected,
  label,
  onConfirm,
  busy,
}: {
  action: AvailableAction;
  snapshot: RoomSnapshot;
  selected: string;
  setSelected: (value: string) => void;
  label: string;
  onConfirm: () => void;
  busy: boolean;
}) {
  const allowed = new Set(action.allowedTargetIds ?? []);
  return (
    <div className="target-confirm">
      <div className="target-grid">
        {snapshot.players
          .filter((player) => allowed.has(player.id))
          .map((player) => (
            <button
              key={player.id}
              type="button"
              className={selected === player.id ? "is-selected" : ""}
              onClick={() => setSelected(player.id)}
            >
              <span>{player.name.slice(0, 1).toUpperCase()}</span>
              {player.name}
            </button>
          ))}
      </div>
      <Button onClick={onConfirm} disabled={!selected || busy}>
        {label}
      </Button>
      {selected && <small>После подтверждения выбор изменить нельзя</small>}
    </div>
  );
}

function Countdown({ deadlineAt }: { deadlineAt: number | undefined }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!deadlineAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [deadlineAt]);
  const seconds = useMemo(
    () => (deadlineAt ? Math.max(0, Math.ceil((deadlineAt - now) / 1_000)) : 0),
    [deadlineAt, now],
  );
  if (!deadlineAt) return null;
  return (
    <div className="countdown" aria-label={`Осталось ${seconds} секунд`}>
      <strong>{String(Math.floor(seconds / 60)).padStart(2, "0")}</strong>
      <span>:</span>
      <strong>{String(seconds % 60).padStart(2, "0")}</strong>
    </div>
  );
}

function VoteResults({ snapshot }: { snapshot: RoomSnapshot }) {
  const name = (id: string) =>
    snapshot.players.find((player) => player.id === id)?.name ?? "Игрок";
  return (
    <div className="vote-results">
      <span className="eyebrow">Результаты голосования</span>
      {snapshot.voteResults?.map((result) => (
        <div key={result.voterId}>
          <span>{name(result.voterId)}</span>
          <i>→</i>
          <strong>{name(result.targetId)}</strong>
          {result.automatic && <small>автоматически</small>}
        </div>
      ))}
    </div>
  );
}

function InvestigationHistory({ snapshot }: { snapshot: RoomSnapshot }) {
  if (snapshot.viewer.investigations.length === 0) return null;
  const name = (id: string) =>
    snapshot.players.find((player) => player.id === id)?.name ?? "Игрок";
  const labels = {
    mafia: "мафия",
    citizen: "мирный",
    commissioner: "комиссар",
    not_commissioner: "не комиссар",
  } as const;
  return (
    <details className="investigation-history">
      <summary>История проверок · {snapshot.viewer.investigations.length}</summary>
      {snapshot.viewer.investigations.map((item, index) => (
        <div key={`${item.night}-${item.targetId}-${index}`}>
          <span>Ночь {item.night} · {name(item.targetId)}</span>
          <strong>{labels[item.result]}</strong>
        </div>
      ))}
    </details>
  );
}
