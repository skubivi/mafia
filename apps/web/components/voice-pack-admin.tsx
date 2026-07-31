"use client";

import { useEffect, useState } from "react";
import { apiBase } from "../lib/account";
import { Brand, Button, ErrorNotice } from "./ui";
import { loadAdminToken, saveAdminToken } from "../lib/admin";

const cues = [
  ["city_falls_asleep", "Город засыпает"],
  ["city_wakes_up", "Город просыпается"],
  ["mafia_wakes_up", "Мафия просыпается"],
  ["mafia_falls_asleep", "Мафия засыпает"],
  ["don_wakes_up", "Дон просыпается"],
  ["don_falls_asleep", "Дон засыпает"],
  ["commissioner_wakes_up", "Комиссар просыпается"],
  ["commissioner_falls_asleep", "Комиссар засыпает"],
  ["voting_started", "Начинается голосование"],
  ["day_speaker_intro", "Слово передаётся игроку с именем…"],
  ["defense_speaker_intro", "Оправдительная речь игрока с именем…"],
  ["last_words_speaker_intro", "Последнее слово игрока с именем…"],
  ["city_wins", "Победа мирных"],
  ["mafia_wins", "Победа мафии"],
] as const;

type Pack = { id: string; name: string };

export function VoicePackAdmin() {
  const [key, setKey] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [name, setName] = useState("");
  const [files, setFiles] = useState<Record<string, File>>({});
  const [packs, setPacks] = useState<Pack[]>([]);
  const [progress, setProgress] = useState("");
  const [backupStatus, setBackupStatus] = useState("");
  const [error, setError] = useState("");
  const [previewPack, setPreviewPack] = useState<Pack>();
  const [packsLoading, setPacksLoading] = useState(true);

  const authHeaders = () => ({ authorization: `Bearer ${key}` });
  const loadPacks = async () => {
    setPacksLoading(true);
    try {
      const response = await fetch(`${apiBase()}/api/voice-packs`);
      if (!response.ok) throw new Error("Не удалось загрузить голосовые паки");
      const result = await response.json() as { packs: Pack[] };
      setPacks(result.packs);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось загрузить голосовые паки");
    } finally {
      setPacksLoading(false);
    }
  };
  useEffect(() => {
    const saved = loadAdminToken();
    if (saved) {
      setKey(saved);
      void verify(saved);
    }
    void loadPacks();
  }, []);
  useEffect(() => {
    if (!previewPack) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreviewPack(undefined);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [previewPack]);

  const verify = async (value = key) => {
    const response = await fetch(`${apiBase()}/api/admin/verify`, {
      method: "POST",
      headers: { authorization: `Bearer ${value}` },
    });
    setAuthorized(response.ok);
    if (response.ok) saveAdminToken(value);
    else setError("Неверный ключ доступа");
  };

  const create = async () => {
    if (!name.trim() || cues.some(([id]) => !files[id])) return;
    setError("");
    setProgress("Создаём черновик…");
    try {
      const response = await fetch(`${apiBase()}/api/admin/voice-packs`, {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const created = await response.json() as { pack?: Pack; error?: string };
      if (!response.ok || !created.pack) throw new Error(created.error ?? "Не удалось создать пак");
      for (let index = 0; index < cues.length; index += 1) {
        const [cueId] = cues[index]!;
        const file = files[cueId];
        if (!file) throw new Error(`Выберите файл ${cueId}`);
        setProgress(`Обрабатываем ${index + 1} из ${cues.length}…`);
        const upload = await fetch(`${apiBase()}/api/admin/voice-packs/${created.pack.id}/cues/${cueId}`, {
          method: "PUT",
          headers: authHeaders(),
          body: file,
        });
        if (!upload.ok) {
          const result = await upload.json() as { error?: string };
          throw new Error(result.error ?? `Не удалось обработать ${cueId}`);
        }
      }
      const publish = await fetch(`${apiBase()}/api/admin/voice-packs/${created.pack.id}/publish`, {
        method: "POST",
        headers: authHeaders(),
      });
      if (!publish.ok) throw new Error("Не удалось опубликовать пак");
      setName("");
      setFiles({});
      setProgress("Пак опубликован");
      await loadPacks();
    } catch (reason) {
      setProgress("");
      setError(reason instanceof Error ? reason.message : "Ошибка загрузки");
    }
  };

  const remove = async (id: string) => {
    const response = await fetch(`${apiBase()}/api/admin/voice-packs/${id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    const result = await response.json() as { error?: string };
    if (!response.ok) setError(result.error ?? "Не удалось удалить пак");
    else await loadPacks();
  };

  const downloadBackup = async () => {
    setBackupStatus("Создаём архив…");
    setError("");
    try {
      const response = await fetch(`${apiBase()}/api/admin/backup`, { headers: authHeaders() });
      if (!response.ok) {
        const result = await response.json() as { error?: string };
        throw new Error(result.error ?? "Не удалось создать резервную копию");
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") ?? "";
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? "mafia-backup.tar.gz";
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
      setBackupStatus("Архив сохранён на устройство");
    } catch (reason) {
      setBackupStatus("");
      setError(reason instanceof Error ? reason.message : "Ошибка резервного копирования");
    }
  };

  const restoreBackup = async (file: File) => {
    if (!window.confirm("Текущее аудиохранилище будет заменено содержимым архива. Продолжить?")) return;
    setBackupStatus("Проверяем и восстанавливаем архив…");
    setError("");
    try {
      const response = await fetch(`${apiBase()}/api/admin/backup`, {
        method: "PUT",
        headers: authHeaders(),
        body: file,
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Не удалось восстановить архив");
      await loadPacks();
      setBackupStatus("Хранилище восстановлено");
    } catch (reason) {
      setBackupStatus("");
      setError(reason instanceof Error ? reason.message : "Ошибка восстановления");
    }
  };

  if (!authorized) {
    return (
      <main className="admin-shell admin-login">
        <Brand />
        <span className="eyebrow">Закрытая мастерская</span>
        <h1>Голос города начинается здесь</h1>
        <label><span>Ключ доступа</span><input type="password" value={key} onChange={(event) => setKey(event.target.value)} /></label>
        {error && <ErrorNotice message={error} />}
        <Button onClick={() => void verify()}>Открыть мастерскую</Button>
      </main>
    );
  }

  return (
    <main className="admin-shell">
      <header className="admin-head">
        <div><Brand /><span className="eyebrow">Мастерская голосов</span><h1>Новый голосовой пак</h1></div>
        <p>Загрузите полный набор. Формат не важен — сервер сам подготовит OGG и MP3.</p>
      </header>
      <section className="published-packs">
        <h2>Опубликованные паки</h2>
        {packsLoading ? <p className="muted">Загружаем паки…</p> : packs.length === 0 ? <p className="muted">Пока нет ни одного пака.</p> : packs.map((pack) => (
          <div key={pack.id}>
            <span>{pack.name}</span>
            <span className="published-packs__actions">
              <button type="button" onClick={() => setPreviewPack(pack)}>Прослушать</button>
              <button type="button" onClick={() => void remove(pack.id)}>Удалить</button>
            </span>
          </div>
        ))}
      </section>
      <section className="backup-vault">
        <div>
          <span className="eyebrow">Резервное хранилище</span>
          <h2>Забрать или вернуть весь архив</h2>
          <p>В архив входят обращения, индексы аккаунтов, голосовые паки и их MP3/OGG-файлы.</p>
        </div>
        <div className="backup-vault__actions">
          <Button variant="secondary" onClick={() => void downloadBackup()} disabled={Boolean(backupStatus)}>
            Скачать бекап
          </Button>
          <label className="button button--secondary">
            Загрузить бекап
            <input
              hidden
              type="file"
              accept=".tar.gz,.tgz,application/gzip"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void restoreBackup(file);
                event.target.value = "";
              }}
            />
          </label>
        </div>
        {backupStatus && <strong className="backup-vault__status">{backupStatus}</strong>}
      </section>
      <label className="pack-name"><span>Название пака</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} /></label>
      <section className="cue-grid">
        {cues.map(([id, example], index) => (
          <label className="cue-upload" key={id}>
            <span className="cue-upload__number">{String(index + 1).padStart(2, "0")}</span>
            <strong>{example}</strong>
            <small>{id}</small>
            <input type="file" accept="audio/*,.m4a,.aac,.flac" onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) setFiles((current) => ({ ...current, [id]: file }));
            }} />
            {files[id] && <audio controls src={URL.createObjectURL(files[id])} />}
          </label>
        ))}
      </section>
      {progress && <p className="upload-progress">{progress}</p>}
      {error && <ErrorNotice message={error} />}
      <Button onClick={() => void create()} disabled={!name.trim() || cues.some(([id]) => !files[id]) || Boolean(progress && progress !== "Пак опубликован")}>
        Добавить пак голосов
      </Button>
      {previewPack && (
        <div className="audio-modal" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setPreviewPack(undefined);
        }}>
          <section className="audio-modal__panel" role="dialog" aria-modal="true" aria-labelledby="pack-preview-title">
            <button className="audio-modal__close" type="button" onClick={() => setPreviewPack(undefined)} aria-label="Закрыть">×</button>
            <span className="eyebrow">Опубликованный голос</span>
            <h2 id="pack-preview-title">{previewPack.name}</h2>
            <div className="audio-modal__list">
              {cues.map(([id, label], index) => (
                <div key={id}>
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <strong>{label}</strong>
                  <audio controls preload="none" src={`${apiBase()}/api/voice-packs/${previewPack.id}/${id}.mp3`} />
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
