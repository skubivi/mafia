"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiBase, captureAddressWav, loadAccount, saveAccount, uploadAddress, type LocalAccount } from "../lib/account";
import { Brand, Button, ErrorNotice } from "./ui";

export function ProfileEditor() {
  const [account, setAccount] = useState<LocalAccount>();
  const [nickname, setNickname] = useState("");
  const [wav, setWav] = useState<Blob>();
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const value = loadAccount();
    setAccount(value);
    setNickname(value?.nickname ?? "");
  }, []);

  const record = async () => {
    setBusy(true);
    setError("");
    try {
      const next = await captureAddressWav();
      if (preview) URL.revokeObjectURL(preview);
      setWav(next);
      setPreview(URL.createObjectURL(next));
    } catch {
      setError("Не удалось получить доступ к микрофону");
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!account || !nickname.trim()) return;
    setBusy(true);
    try {
      const addressId = wav ? await uploadAddress(account, wav) : account.addressId;
      const next = { ...account, nickname: nickname.trim(), addressId };
      saveAccount(next);
      setAccount(next);
      setWav(undefined);
      if (preview) URL.revokeObjectURL(preview);
      setPreview("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить профиль");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="account-onboarding">
      <section className="account-card">
        <Brand />
        <span className="eyebrow">Локальный аккаунт</span>
        <h1>Ваш профиль</h1>
        <label><span>Никнейм</span><input value={nickname} maxLength={20} onChange={(event) => setNickname(event.target.value)} /></label>
        <div className="voice-recorder">
          <strong>Текущее обращение</strong>
          {account && (
            <audio
              controls
              preload="metadata"
              src={`${apiBase()}/api/addresses/${account.addressId}.wav`}
            />
          )}
          {preview && (
            <>
              <strong>Новое обращение · ещё не сохранено</strong>
              <audio controls src={preview} />
            </>
          )}
          <Button variant="secondary" onClick={() => void record()} disabled={busy}>Перезаписать обращение</Button>
        </div>
        {error && <ErrorNotice message={error} />}
        <Button onClick={() => void save()} disabled={busy || !nickname.trim()}>Сохранить изменения</Button>
        <Link className="button button--secondary profile-home-link" href="/">← Вернуться на главную</Link>
      </section>
    </main>
  );
}
